package com.grupay.client

import android.app.Activity
import android.app.Service
import android.content.*
import android.os.*
import android.os.Process
import android.webkit.CookieManager
import com.pichillilorenzo.flutter_inappwebview_android.GrupaySessions
import io.flutter.embedding.android.FlutterActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.embedding.engine.dart.DartExecutor
import io.flutter.plugin.common.MethodChannel
import java.io.File

private const val CHANNEL = "com.grupay.client/web_worker"
private const val READY = 1
private const val DONE = 2
private const val EVENT = 3
private const val ABORT = 4
private const val HEADLESS = 5
private const val STARTUP_TIMEOUT_MS = 60_000L
private const val JOB_TIMEOUT_MS = 240_000L
private fun message(code: Int, json: String? = null) = Message.obtain().apply {
    what = code
    data = Bundle().apply { putString("json", json) }
}

// Only the private worker touches a legacy WebView. Each suffix is set before
// Flutter plugin registration. Wait for binder death before reusing a slot.
class SessionBridge(private val activity: Activity, engine: FlutterEngine) {
    private val channel = MethodChannel(engine.dartExecutor.binaryMessenger, CHANNEL)
    private val active = mutableMapOf<Boolean, Job>()
    private val main = Handler(Looper.getMainLooper())

    init {
        channel.setMethodCallHandler { call, result ->
            val id = call.argument<String>("id")
            if (Build.VERSION.SDK_INT < 28 || id == null || !Regex("[a-f0-9-]{36}").matches(id)) {
                result.error("unsupported", "独立会话需要 Android 9 或更高版本", null)
                return@setMethodCallHandler
            }
            when (call.method) {
                "run" -> {
                    val ui = call.argument<Boolean>("ui") == true
                    val browser = active[true]
                    if (!ui && browser != null && browser.id == id) {
                        browser.headless(call.argument<String>("job")!!, result)
                    } else if (active.containsKey(ui) || active.values.any { it.id == id }) {
                        result.error("busy", "独立浏览器正在使用", null)
                    } else {
                        Job(id, ui, result).start(call.argument<String>("job")!!)
                    }
                }
                "close" -> {
                    active[true]?.takeIf { it.id == id }?.stop()
                    result.success(null)
                }
                "delete" -> {
                    if (active.values.any { it.id == id }) {
                        result.success(false)
                    } else {
                        val paths = listOf(File(activity.dataDir, "app_webview_$id"),
                            File(activity.cacheDir, "WebView/$id"), File(activity.cacheDir, "WebView_$id"))
                        Thread {
                            val ok = paths.all { !it.exists() || it.deleteRecursively() }
                            main.post { result.success(ok) }
                        }.start()
                    }
                }
                else -> result.notImplemented()
            }
        }
    }

    private inner class Job(val id: String, val ui: Boolean, val result: MethodChannel.Result) : ServiceConnection {
        private var worker: Messenger? = null
        private var response: String? = null
        private var running: MethodChannel.Result? = null
        private var ready = false
        private val headlessTimeout = Runnable { stop() }

        fun headless(json: String, reply: MethodChannel.Result) {
            if (!ready || running != null || response != null) {
                reply.error("busy", "浏览器会话尚未就绪", null)
                return
            }
            running = reply
            main.postDelayed(headlessTimeout, JOB_TIMEOUT_MS)
            send(message(HEADLESS, json))
        }

        private val timeout = Runnable { stop() }
        private val receiver = Messenger(Handler(Looper.getMainLooper()) { msg ->
            if (active[ui] !== this) return@Handler true
            val json = msg.data.getString("json")
            when (msg.what) {
                HEADLESS -> {
                    main.removeCallbacks(headlessTimeout)
                    val reply = running
                    running = null
                    if (json != null) reply?.success(json)
                    else reply?.error("failed", "无头任务失败", null)
                }
                READY -> {
                    ready = true
                    // 进程已就绪：看门狗改为单任务硬上限，避免建单途中被杀导致丢单。
                    main.removeCallbacks(timeout)
                    if (ui) {
                        activity.startActivity(Intent(activity, WebActivity::class.java))
                    } else {
                        main.postDelayed(timeout, JOB_TIMEOUT_MS)
                    }
                }
                EVENT -> channel.invokeMethod("event", json, object : MethodChannel.Result {
                    override fun success(value: Any?) = send(message(EVENT, value as? String))
                    override fun error(code: String, text: String?, details: Any?) = send(message(EVENT, "false"))
                    override fun notImplemented() = send(message(EVENT, "false"))
                })
                DONE -> response = json
            }
            true
        })

        fun start(job: String) {
            val intent = Intent(activity, if (ui) BrowserWorker::class.java else OrderWorker::class.java)
                .putExtra("id", id).putExtra("job", job).putExtra("reply", receiver)
            active[ui] = this
            if (activity.bindService(intent, this, Context.BIND_AUTO_CREATE)) {
                main.postDelayed(timeout, STARTUP_TIMEOUT_MS)
            } else finish()
        }

        override fun onServiceConnected(name: ComponentName, binder: IBinder) {
            worker = Messenger(binder)
            try {
                binder.linkToDeath({ main.post { finish() } }, 0)
            } catch (_: RemoteException) { finish() }
        }

        private fun send(msg: Message) {
            try { worker?.send(msg) } catch (_: RemoteException) { finish() }
        }

        fun stop() {
            send(message(ABORT))
            main.postDelayed({ finish() }, 2000)
        }

        override fun onServiceDisconnected(name: ComponentName) = finish()
        override fun onBindingDied(name: ComponentName) = finish()
        override fun onNullBinding(name: ComponentName) = finish()

        private fun finish() {
            if (active[ui] !== this) return
            active.remove(ui)
            main.removeCallbacks(headlessTimeout)
            running?.error("closed", "浏览器进程已关闭", null)
            running = null
            main.removeCallbacks(timeout)
            runCatching { activity.unbindService(this) }
            if (response != null) result.success(response)
            else result.error("closed", "浏览器进程已关闭", null)
        }
    }
}

class WebActivity : FlutterActivity() {
    override fun provideFlutterEngine(context: Context): FlutterEngine? = SessionWorker.engine
    override fun shouldDestroyEngineWithHost() = false
    override fun onDestroy() {
        super.onDestroy()
        if (isFinishing) SessionWorker.terminate()
    }
}

class BrowserWorker : SessionWorker()
class OrderWorker : SessionWorker()

abstract class SessionWorker : Service() {
    companion object {
        var engine: FlutterEngine? = null
        fun terminate() {
            Handler(Looper.getMainLooper()).postDelayed({ Process.killProcess(Process.myPid()) }, 100)
        }
    }

    private var pending: MethodChannel.Result? = null
    private lateinit var channel: MethodChannel
    private lateinit var parent: Messenger
    private val inbox = Messenger(Handler(Looper.getMainLooper()) { msg ->
        if (msg.what == HEADLESS) {
            channel.invokeMethod("headless", msg.data.getString("json"), object : MethodChannel.Result {
                override fun success(value: Any?) = parent.send(message(HEADLESS, value as? String))
                override fun error(code: String, text: String?, details: Any?) = parent.send(message(HEADLESS))
                override fun notImplemented() = parent.send(message(HEADLESS))
            })
        } else if (msg.what == EVENT) {
            val callback = pending
            pending = null
            callback?.success(msg.data.getString("json"))
        } else if (msg.what == ABORT) terminate()
        true
    })

    override fun onBind(intent: Intent): IBinder {
        check(android.app.Application.getProcessName().substringAfterLast(':') in setOf("web_ui", "web_orders"))
        val id = intent.getStringExtra("id")!!
        GrupaySessions.initWorker(id)
        @Suppress("DEPRECATION")
        parent = intent.getParcelableExtra<Messenger>("reply")!!
        val flutter = FlutterEngine(this)
        engine = flutter
        channel = MethodChannel(flutter.dartExecutor.binaryMessenger, CHANNEL)
        channel.setMethodCallHandler { call, result ->
            when (call.method) {
                "request" -> {
                    result.success(intent.getStringExtra("job"))
                    parent.send(message(READY))
                }
                "event" -> {
                    check(pending == null)
                    pending = result
                    parent.send(message(EVENT, call.arguments as String))
                }
                "done" -> {
                    CookieManager.getInstance().flush()
                    parent.send(message(DONE, call.arguments as String))
                    result.success(null)
                    terminate()
                }
                else -> result.notImplemented()
            }
        }
        flutter.dartExecutor.executeDartEntrypoint(DartExecutor.DartEntrypoint(
            io.flutter.FlutterInjector.instance().flutterLoader().findAppBundlePath(), "webSessionWorker"))
        return inbox.binder
    }

    override fun onUnbind(intent: Intent): Boolean {
        terminate()
        return false
    }
}
