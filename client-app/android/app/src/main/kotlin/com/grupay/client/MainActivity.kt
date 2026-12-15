package com.grupay.client

import android.content.Intent
import android.provider.Settings
import androidx.core.content.ContextCompat
import io.flutter.embedding.android.FlutterActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.MethodChannel

class MainActivity : FlutterActivity() {
    private val channelName = "com.grupay.client/device"

    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)
        SessionBridge(this, flutterEngine)
        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, channelName)
            .setMethodCallHandler { call, result ->
                when (call.method) {
                    "getDeviceId" -> {
                        val id = Settings.Secure.getString(
                            contentResolver,
                            Settings.Secure.ANDROID_ID
                        )
                        if (id.isNullOrEmpty()) {
                            result.error("UNAVAILABLE", "设备标识不可用", null)
                        } else {
                            result.success(id)
                        }
                    }

                    "setForegroundService" -> {
                        val active = call.argument<Boolean>("active") ?: false
                        val intent = Intent(this, DeviceService::class.java)
                        try {
                            if (active) {
                                ContextCompat.startForegroundService(this, intent)
                            } else {
                                stopService(intent)
                            }
                            result.success(null)
                        } catch (e: RuntimeException) {
                            result.error("FOREGROUND_FAILED", "系统未允许启动设备前台服务", null)
                        }
                    }

                    else -> result.notImplemented()
                }
            }
    }
}
