# 保留 WebView 的 JS 桥接方法，避免被 R8 裁掉
-keepattributes JavascriptInterface
-keepclassmembers class com.labcore.app.MainActivity$Bridge {
    @android.webkit.JavascriptInterface <methods>;
}
