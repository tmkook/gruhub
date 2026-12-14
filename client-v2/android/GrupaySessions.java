package com.pichillilorenzo.flutter_inappwebview_android;

import android.os.Build;
import android.webkit.CookieManager;
import android.webkit.WebView;
import androidx.webkit.Profile;
import androidx.webkit.ProfileStore;
import androidx.webkit.WebStorageCompat;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;
import io.flutter.plugin.common.BinaryMessenger;
import io.flutter.plugin.common.MethodChannel;
import java.util.Arrays;
import java.util.Collections;

public final class GrupaySessions {
  private static final String CHANNEL = "com.grupay.client/web_sessions";
  private static String workerId;

  public static void initWorker(String id) {
    if (Build.VERSION.SDK_INT < 28 || workerId != null) throw new IllegalStateException("Invalid worker");
    WebView.setDataDirectorySuffix(id);
    workerId = id;
  }

  private static boolean profiles() {
    return workerId == null && WebViewFeature.isFeatureSupported(WebViewFeature.MULTI_PROFILE)
        && WebViewFeature.isFeatureSupported(WebViewFeature.DELETE_BROWSING_DATA);
  }

  public static void attach(WebView view, String id) {
    if (id == null || !id.matches("[a-f0-9-]{36}")) throw new IllegalArgumentException("Invalid profile");
    if (id.equals(workerId)) return;
    if (!profiles()) throw new IllegalStateException("WebView requires an isolated process");
    WebViewCompat.setProfile(view, id);
  }

  static void register(BinaryMessenger messenger) {
    new MethodChannel(messenger, CHANNEL).setMethodCallHandler((call, result) -> {
      if (call.method.equals("legacy")) {
        result.success(workerId == null && !profiles());
        return;
      }
      String id = call.argument("id");
      if (id == null || !id.matches("[a-f0-9-]{36}") || (!id.equals(workerId) && !profiles())) {
        result.error("session", "会话与浏览器进程不匹配", null);
        return;
      }
      Profile profile = workerId == null ? ProfileStore.getInstance().getOrCreateProfile(id) : null;
      CookieManager cookies = profile == null ? CookieManager.getInstance() : profile.getCookieManager();
      String url = call.argument("url");
      switch (call.method) {
        case "prepare":
          result.success(true);
          break;
        case "delete":
          if (profile == null) {
            result.error("busy", "浏览器仍在使用", null);
            return;
          }
          WebStorageCompat.deleteBrowsingData(profile.getWebStorage(), () -> {
            profile.getGeolocationPermissions().clearAll();
            result.success(true);
          });
          break;
        case "cookies":
          String header = cookies.getCookie(url);
          result.success(header == null ? Collections.emptyList() : Arrays.asList(header.split("; *")));
          break;
        case "setCookie":
          String raw = call.argument("name") + "=" + call.argument("value")
              + "; Domain=" + call.argument("domain") + "; Path=/; Secure";
          cookies.setCookie(url, raw, result::success);
          break;
        default:
          result.notImplemented();
      }
    });
  }
}
