package com.grupay.client

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Intent
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat

class DeviceService : Service() {
    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val channel = "active-device"
        if (Build.VERSION.SDK_INT >= 26) {
            getSystemService(NotificationManager::class.java).createNotificationChannel(
                NotificationChannel(channel, "设备服务", NotificationManager.IMPORTANCE_LOW)
            )
        }
        val open = PendingIntent.getActivity(this, 0, Intent(this, MainActivity::class.java),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        startForeground(1, NotificationCompat.Builder(this, channel)
            .setSmallIcon(android.R.drawable.ic_popup_sync)
            .setContentTitle("GruPay 设备服务已开启")
            .setContentText("点按返回客户端，可随时暂停服务")
            .setContentIntent(open).setOngoing(true).build())
        return START_NOT_STICKY
    }
    override fun onBind(intent: Intent?): IBinder? = null
}
