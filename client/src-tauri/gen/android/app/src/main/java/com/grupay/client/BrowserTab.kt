package com.grupay.client

import android.app.Activity
import android.net.Uri
import android.view.View
import android.webkit.*
import android.widget.FrameLayout
import app.tauri.plugin.JSObject
import org.json.JSONArray
import org.json.JSONObject
import kotlin.math.roundToInt

class BrowserTab(private val activity: Activity) {
    private val container get() = activity.findViewById<FrameLayout>(android.R.id.content)
    private var page: WebView? = null
    private val records = ArrayDeque<JSONObject>()
    private fun allowed(uri: Uri) = uri.scheme == "https" && !uri.host.isNullOrEmpty() && uri.userInfo == null

    private fun create(): WebView = WebView(activity).apply {
        visibility = View.GONE
        val savedUa = activity.getSharedPreferences("browser", 0).getString("ua", "")
        if (!savedUa.isNullOrEmpty()) settings.userAgentString = savedUa
        settings.javaScriptEnabled = true
        settings.domStorageEnabled = true
        settings.allowFileAccess = false
        settings.allowContentAccess = false
        settings.mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
        webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest) = !allowed(request.url)
            override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? {
                val uri = request.url
                if (uri.scheme == "https" || uri.scheme == "http") {
                    val entry = JSONObject().put("time", System.currentTimeMillis()).put("method", request.method)
                        .put("address", uri.buildUpon().encodedAuthority(uri.encodedAuthority?.substringAfterLast('@'))
                            .clearQuery().fragment(null).build().toString())
                        .put("kind", if (request.isForMainFrame) "主文档" else "子请求")
                    synchronized(records) {
                        if (records.size >= 300) records.removeFirst()
                        records.addLast(entry)
                    }
                }
                return null
            }
        }
        container.addView(this)
        page = this
    }
    fun open(uri: Uri) {
        require(allowed(uri)) { "请输入 HTTPS 网址" }
        (page ?: create()).loadUrl(uri.toString())
    }
    fun command(args: JSONObject): JSObject {
        val result = JSObject()
        when (args.getString("action")) {
            "layout" -> {
                val web = page ?: create()
                val density = activity.resources.displayMetrics.density
                fun pixels(key: String) = (args.getDouble(key) * density).roundToInt()
                val params = FrameLayout.LayoutParams(pixels("width"), pixels("height"))
                params.leftMargin = pixels("left")
                params.topMargin = pixels("top")
                web.layoutParams = params
                web.visibility = View.VISIBLE
            }
            "hide" -> page?.visibility = View.GONE
            "back" -> if (page?.canGoBack() == true) page?.goBack()
            "forward" -> if (page?.canGoForward() == true) page?.goForward()
            "reload" -> page?.reload()
            "ua" -> {
                val prefs = activity.getSharedPreferences("browser", 0)
                if (args.has("value")) {
                    val ua = args.getString("value").trim()
                    require(ua.length <= 512 && ua.all { it.code in 32..126 }) { "UA 仅支持可打印英文字符" }
                    prefs.edit().putString("ua", ua).apply()
                    page?.settings?.userAgentString = ua.ifEmpty { WebSettings.getDefaultUserAgent(activity) }
                    page?.reload()
                }
                result.put("value", prefs.getString("ua", ""))
            }
            "cookies" -> {
                val uri = page?.url?.let { Uri.parse(it) }?.takeIf { allowed(it) }
                result.put("host", uri?.host ?: "")
                val names = uri?.let { CookieManager.getInstance().getCookie(it.toString()) }
                    .orEmpty().split(';').filter { it.contains('=') }.map { it.substringBefore('=').trim() }
                    .filter { it.isNotEmpty() }.distinct().sorted()
                result.put("names", JSONArray(names))
            }
            "state" -> {
                result.put("url", page?.url ?: "")
                result.put("back", page?.canGoBack() == true)
                result.put("forward", page?.canGoForward() == true)
                if (args.optBoolean("logs")) synchronized(records) { result.put("records", JSONArray(records.toList())) }
            }
            "clear" -> synchronized(records) { records.clear() }
            "close" -> {
                page?.let { container.removeView(it); it.stopLoading(); it.webViewClient = WebViewClient(); it.destroy() }
                page = null
                synchronized(records) { records.clear() }
            }
        }
        return result
    }
}
