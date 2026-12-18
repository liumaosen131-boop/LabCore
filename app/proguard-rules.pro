# 保留 WebView 的 JS 桥接方法，避免被 R8 裁掉
-keepattributes JavascriptInterface
-keepclassmembers class com.labcore.app.MainActivity$Bridge {
    @android.webkit.JavascriptInterface <methods>;
}

# 三维弹珠（Space Cadet Pinball 原版移植）：原生库通过 JNI 按类名/方法名回调 Java，整包保留不做混淆
-keep class com.fexed.spacecadetpinball.** { *; }
-keep class org.libsdl.app.** { *; }
