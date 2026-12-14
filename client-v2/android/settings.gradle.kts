pluginManagement {
    val flutterSdkPath =
        run {
            val properties = java.util.Properties()
            file("local.properties").inputStream().use { properties.load(it) }
            val flutterSdkPath = properties.getProperty("flutter.sdk")
            require(flutterSdkPath != null) { "flutter.sdk not set in local.properties" }
            flutterSdkPath
        }

    includeBuild("$flutterSdkPath/packages/flutter_tools/gradle")

    repositories {
        google()
        mavenCentral()
        gradlePluginPortal()
    }
}

plugins {
    id("dev.flutter.flutter-plugin-loader") version "1.0.0"
    id("com.android.application") version "9.1.1" apply false
    id("org.jetbrains.kotlin.android") version "2.4.0" apply false
}

include(":app")

// Build a project-local variant. Never modify the shared pub cache.
val webPlugin = project(":flutter_inappwebview_android")
val original = webPlugin.projectDir
val local = file("../.dart_tool/android_web_sessions")
val javaRoot = "src/main/java/com/pichillilorenzo/flutter_inappwebview_android"
fun adapt(path: String, anchor: String, replacement: String) {
    val source = original.resolve(path).readText()
    check(source.split(anchor).size == 2) { "Check WebView isolation adapter: $path" }
    local.resolve(path).writeText(source.replace(anchor, replacement))
}
original.resolve("src").copyRecursively(local.resolve("src"), overwrite = true)
original.resolve("proguard-rules.pro").copyTo(local.resolve("proguard-rules.pro"), overwrite = true)
local.resolve("build.gradle").writeText(
    original.resolve("build.gradle").readText()
        .replace("webkit:1.12.0", "webkit:1.14.0")
        .replace("proguard-android.txt", "proguard-android-optimize.txt")
        .replace("compileSdk 34", "compileSdk 36")
)
adapt("$javaRoot/InAppWebViewFlutterPlugin.java", "this.messenger = messenger;",
    "this.messenger = messenger; GrupaySessions.register(messenger);")
adapt("$javaRoot/webview/in_app_webview/FlutterWebView.java", "displayListenerProxy.onPostWebViewInitialization(displayManager);",
    """com.pichillilorenzo.flutter_inappwebview_android.GrupaySessions.attach(webView, (String) initialSettings.get("grupaySession"));
    displayListenerProxy.onPostWebViewInitialization(displayManager);""")
file("GrupaySessions.java").copyTo(local.resolve("$javaRoot/GrupaySessions.java"), overwrite = true)
webPlugin.projectDir = local
