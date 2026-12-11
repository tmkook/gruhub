# Flutter & plugins keep rules for R8
-keep class io.flutter.app.** { *; }
-keep class io.flutter.plugin.** { *; }
-keep class io.flutter.util.** { *; }
-keep class io.flutter.view.** { *; }
-keep class io.flutter.** { *; }
-keep class io.flutter.plugins.** { *; }

# Keep native/JNI plugin entrypoints
-keep class com.pichillilorenzo.flutter_inappwebview_android.** { *; }
-keep class com.it_nomads.fluttersecurestorage.** { *; }
-keep class dev.fluttercommunity.plus.device_info.** { *; }
-keep class com.github.dart_lang.jni.** { *; }

-dontwarn io.flutter.embedding.**
