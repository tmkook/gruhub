package com.grupay.client

import android.app.Activity
import android.content.Intent
import android.provider.Settings
import androidx.core.content.ContextCompat
import app.tauri.annotation.Command
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin

@TauriPlugin
class DevicePlugin(private val activity: Activity) : Plugin(activity) {
    @Command
    fun identity(invoke: Invoke) {
        val id = Settings.Secure.getString(activity.contentResolver, Settings.Secure.ANDROID_ID)
        if (id.isNullOrEmpty()) invoke.reject("设备标识不可用")
        else invoke.resolve(JSObject().apply { put("id", id) })
    }

    @Command
    fun openAuthorization(invoke: Invoke) {
        val url = android.net.Uri.parse(invoke.getArgs().getString("url"))
        if (url.scheme != "https" || url.host.isNullOrEmpty()) {
            invoke.reject("授权地址无效")
            return
        }
        activity.runOnUiThread {
            try { browser.open(url); invoke.resolve() }
            catch (e: RuntimeException) { invoke.reject("无法打开浏览器") }
        }
    }

    private val browser by lazy { BrowserTab(activity) }
    @Command
    fun browserTab(invoke: Invoke) {
        activity.runOnUiThread {
            try { invoke.resolve(browser.command(invoke.getArgs())) }
            catch (e: RuntimeException) { invoke.reject(e.message ?: "浏览器操作失败") }
        }
    }

    @Command
    fun foreground(invoke: Invoke) {
        val intent = Intent(activity, DeviceService::class.java)
        try {
            if (invoke.getArgs().getBoolean("active")) ContextCompat.startForegroundService(activity, intent)
            else activity.stopService(intent)
            invoke.resolve()
        } catch (e: RuntimeException) {
            invoke.reject("系统未允许启动设备前台服务")
        }
    }
}
