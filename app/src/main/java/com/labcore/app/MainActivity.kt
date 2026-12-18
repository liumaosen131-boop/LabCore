package com.labcore.app

import android.annotation.SuppressLint
import android.app.Activity
import android.app.DownloadManager
import android.content.BroadcastReceiver
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.ApplicationInfo
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.os.ParcelFileDescriptor
import android.view.View
import android.view.WindowInsets
import android.provider.Settings
import android.webkit.JavascriptInterface
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Toast
import android.window.OnBackInvokedDispatcher
import java.io.ByteArrayInputStream
import java.io.File
import java.io.FileInputStream
import java.io.InputStream
import java.security.MessageDigest
import java.util.Locale

class MainActivity : Activity() {

    private lateinit var web: WebView
    private var filePathCallback: ValueCallback<Array<Uri>>? = null
    private var pendingName: String = "sen-calculator.txt"
    private var pendingText: String = ""
    private var lastBackAt: Long = 0L
    private var downloadId: Long = -1L
    private var pendingInstallUrl: String? = null
    private var pendingSha: String = ""
    private var dlReceiver: BroadcastReceiver? = null
    private var safeBottomPx: Int = -1
    private var safeTopPx: Int = -1

    @SuppressLint("SetJavaScriptEnabled")
    @Suppress("DEPRECATION")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        web = WebView(this)
        web.setBackgroundColor(Color.parseColor("#F3F6FA"))
        web.overScrollMode = View.OVER_SCROLL_NEVER
        // 屏蔽系统长按菜单/长按拖拽（小游戏里长按按钮会弹出“复制/拖拽副本”的幽灵效果并打断操作）
        web.isLongClickable = false
        web.setOnLongClickListener { true }

        with(web.settings) {
            javaScriptEnabled = true
            domStorageEnabled = true
            cacheMode = WebSettings.LOAD_CACHE_ELSE_NETWORK
            // 页面只从 assets 读取，不需要读手机里的其它文件：
            // 关掉本地文件系统访问，就算页面被注入脚本也读不到手机里的文件。
            allowFileAccess = false
            allowContentAccess = true

            // 页面本身是从 assets 里用 file:// 加载的，Android WebView 默认不允许
            // file:// 页面发起跨域请求（fetch 会被直接拦掉，表现为“连不上服务器”）。
            // 云同步要访问 https 的服务器；小游戏迁到 Cocos Creator 后运行在 assets/cocos 的 iframe 里，
            // 引擎启动时要用 XHR 读取同目录的 settings.json / bundle 脚本，所以这两项都要放开。
            @Suppress("DEPRECATION")
            allowFileAccessFromFileURLs = true
            @Suppress("DEPRECATION")
            allowUniversalAccessFromFileURLs = true

            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            try { safeBrowsingEnabled = true } catch (e: Exception) { }

            setSupportZoom(false)
            builtInZoomControls = false

            // 小游戏已迁到 Cocos Creator（运行在 #gLayaHost 的 iframe 里），WebAudio 音效/背景音乐
            // 需要允许在无用户手势时也能播放，避免切后台回来或页面自动开局时没声音。
            @Suppress("DEPRECATION")
            mediaPlaybackRequiresUserGesture = false
        }

        // 仅调试包开启 WebView 远程调试，正式包关闭
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.KITKAT) {
            val debuggable = (applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE) != 0
            WebView.setWebContentsDebuggingEnabled(debuggable)
        }

        web.addJavascriptInterface(Bridge(), "LabCoreBridge")
        // 主页面仍从 file:///android_asset 加载（保留老用户的 localStorage/登录态/存档不变）。
        web.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean {
                val u = request?.url?.toString() ?: ""
                return !(u.startsWith("file:///android_asset/") || u.startsWith("https://$cocosHost/"))
            }

            @Deprecated("Deprecated in Java")
            override fun shouldOverrideUrlLoading(view: WebView?, url: String?): Boolean {
                val u = url ?: ""
                return !(u.startsWith("file:///android_asset/") || u.startsWith("https://$cocosHost/"))
            }

            /**
             * Cocos 小游戏 iframe 走虚拟 https 域名（https://lc-cocos.local/cocos/...），
             * 由这里直接从 assets 读文件返回，相当于一个本地静态服务器。
             * 为什么不用 file://：Android WebView 里 file:// 页面 fetch() 本地文件会被 CORS 拦掉
             * （origin 是 null），Cocos 的 SystemJS 拉 import-map.json 就会失败，页面一直卡在“正在进入竹林…”。
             */
            override fun shouldInterceptRequest(view: WebView?, request: WebResourceRequest?): WebResourceResponse? {
                val uri = request?.url ?: return null
                if (uri.scheme == "https" && cocosHost.equals(uri.host, ignoreCase = true)) {
                    return serveCocosAsset(uri.path ?: "/")
                }
                return null
            }

            // 页面每次加载完都把底部安全区高度重新发一遍，避免页面重载后失效
            override fun onPageFinished(view: WebView?, url: String?) {
                super.onPageFinished(view, url)
                pushSafeArea(safeTopPx, safeBottomPx, true)
            }
        }
        web.webChromeClient = object : WebChromeClient() {
            override fun onShowFileChooser(
                view: WebView?,
                callback: ValueCallback<Array<Uri>>?,
                params: FileChooserParams?
            ): Boolean {
                filePathCallback?.onReceiveValue(null)
                filePathCallback = callback ?: return false
                val intent = params?.createIntent() ?: Intent(Intent.ACTION_GET_CONTENT).apply {
                    addCategory(Intent.CATEGORY_OPENABLE)
                    type = "*/*"
                }
                return try {
                    startActivityForResult(intent, REQ_FILE)
                    true
                } catch (e: Exception) {
                    filePathCallback = null
                    Toast.makeText(this@MainActivity, "无法打开文件选择器", Toast.LENGTH_SHORT).show()
                    false
                }
            }
        }

        // 全面屏（Android 15 强制 edge-to-edge）安全区：
        // 顶部用 padding 避开状态栏；底部导航栏（尤其是三键导航）的高度换算成 CSS 变量 --sab
        // 发给页面，让固定在底部的导航栏、数字键盘自己抬上去。
        // 不能只靠给 WebView 加 padding：position:fixed 的元素不跟着 padding 走，三键导航就会压住按钮。
        web.setOnApplyWindowInsetsListener { view, insets ->
            val topPx: Int
            val navBottomPx: Int
            val imePx: Int
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                val bars = insets.getInsets(WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout())
                topPx = bars.top
                navBottomPx = bars.bottom
                imePx = insets.getInsets(WindowInsets.Type.ime()).bottom
            } else {
                @Suppress("DEPRECATION")
                val b = insets.systemWindowInsetBottom
                @Suppress("DEPRECATION")
                topPx = insets.systemWindowInsetTop
                navBottomPx = b
                imePx = 0
            }
            // 顶部安全区统一交给页面 CSS 的 --sat（状态栏背景仍由页面顶栏延伸填充）；
            // 键盘弹出时用 padding 把内容顶上去，此时底部安全区归零；键盘收起后底部交给页面自己留
            view.setPadding(0, 0, 0, imePx)
            pushSafeArea(topPx, if (imePx > 0) 0 else navBottomPx)
            insets
        }

        setContentView(web)

        // Android 13 及以上的全面屏返回手势走 OnBackInvokedCallback，和老设备一样统一处理
        if (Build.VERSION.SDK_INT >= 33) {
            onBackInvokedDispatcher.registerOnBackInvokedCallback(
                OnBackInvokedDispatcher.PRIORITY_DEFAULT
            ) { handleBack() }
        }

        if (savedInstanceState == null) {
            web.loadUrl("file:///android_asset/index.html")
        } else {
            web.restoreState(savedInstanceState)
        }
    }

    /** Cocos 小游戏 iframe 的虚拟域名：由 shouldInterceptRequest 直接从 assets/cocos 返回资源 */
    private val cocosHost = "lc-cocos.local"

    private fun guessMime(path: String): String {
        val p = path.lowercase(Locale.US)
        return when {
            p.endsWith(".html") || p.endsWith(".htm") -> "text/html"
            p.endsWith(".js") || p.endsWith(".mjs") -> "application/javascript"
            p.endsWith(".json") || p.endsWith(".webmanifest") -> "application/json"
            p.endsWith(".css") -> "text/css"
            p.endsWith(".wasm") -> "application/wasm"
            p.endsWith(".png") -> "image/png"
            p.endsWith(".jpg") || p.endsWith(".jpeg") -> "image/jpeg"
            p.endsWith(".svg") -> "image/svg+xml"
            p.endsWith(".wav") -> "audio/wav"
            p.endsWith(".mp3") -> "audio/mpeg"
            p.endsWith(".txt") -> "text/plain"
            else -> "application/octet-stream"
        }
    }

    private fun serveCocosAsset(rawPath: String): WebResourceResponse {
        val headers = HashMap<String, String>()
        headers["Access-Control-Allow-Origin"] = "*"
        headers["Cache-Control"] = "no-cache"
        val path = rawPath.trimStart('/')
        if (!path.startsWith("cocos/") || path.contains("..")) {
            return WebResourceResponse("text/plain", "utf-8", 404, "Not Found", headers, ByteArrayInputStream(ByteArray(0)))
        }
        return try {
            val bytes = assets.open(path).use { it.readBytes() }
            val mime = guessMime(path)
            val isText = mime.startsWith("text/") || mime == "application/javascript" || mime == "application/json" || mime == "image/svg+xml"
            WebResourceResponse(mime, if (isText) "utf-8" else null, 200, "OK", headers, ByteArrayInputStream(bytes))
        } catch (e: Exception) {
            WebResourceResponse("text/plain", "utf-8", 404, "Not Found", headers, ByteArrayInputStream(ByteArray(0)))
        }
    }

    /** 把顶部状态栏、底部导航栏/手势条高度按 CSS 像素写进页面的 --sat / --sab 变量 */
    private fun pushSafeArea(topPx: Int, bottomPx: Int, force: Boolean = false) {
        val top = if (topPx < 0) 0 else topPx
        val bottom = if (bottomPx < 0) 0 else bottomPx
        if (!force && top == safeTopPx && bottom == safeBottomPx) return
        safeTopPx = top
        safeBottomPx = bottom
        val density = resources.displayMetrics.density
        val topDp = String.format(Locale.US, "%.2f", top / density)
        val bottomDp = String.format(Locale.US, "%.2f", bottom / density)
        val js = "(function(){try{var s=document.documentElement.style;s.setProperty('--sat','" + topDp + "px');s.setProperty('--sab','" + bottomDp + "px');}catch(e){}})()"
        try { web.evaluateJavascript(js, null) } catch (e: Exception) { }
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        web.saveState(outState)
    }

    override fun onPause() {
        super.onPause()
        // 切后台/锁屏：通知 Web 内小游戏自动暂停（密室出逃等 Cocos 游戏监听 lcapphide）
        try {
            web.evaluateJavascript("(function(){try{window.dispatchEvent(new Event('lcapphide'));}catch(e){}})()", null)
        } catch (e: Exception) {
        }
    }

    override fun onResume() {
        super.onResume()
        // 回前台通知（游戏不会自动恢复，需要玩家点「继续游戏」）
        try {
            web.evaluateJavascript("(function(){try{window.dispatchEvent(new Event('lcappshow'));}catch(e){}})()", null)
        } catch (e: Exception) {
        }
        // 从「允许安装应用」页面回来：授权成功就直接续上下载
        val pending = pendingInstallUrl
        if (pending != null) {
            // 只尝试一次，避免用户没授权时反复弹回设置页
            pendingInstallUrl = null
            if (!needInstallPermission()) {
                startDownload(pending)
            } else {
                Toast.makeText(this, "还没允许安装应用，到设置里打开后再点更新", Toast.LENGTH_LONG).show()
            }
        }
    }

    override fun onDestroy() {
        try {
            dlReceiver?.let { unregisterReceiver(it) }
        } catch (e: Exception) {
        }
        dlReceiver = null
        web.removeJavascriptInterface("LabCoreBridge")
        web.destroy()
        super.onDestroy()
    }

    @Deprecated("Deprecated in Java")
    @Suppress("DEPRECATION")
    override fun onBackPressed() {
        handleBack()
    }

    /**
     * 返回键 / 全面屏侧滑返回统一入口：
     * 1) 先让页面处理：收起数字键盘、关闭弹窗、退出规程详情；
     * 2) 再按页面历史返回上一页（页面切换会写入 history，WebView 的 goBack 会触发 popstate 切页）；
     * 3) 只有已经退到主页最底层时，才提示「再按一次返回键退出」。
     */
    private fun handleBack() {
        val js = "(function(){try{return String(window.LC_back?window.LC_back():0);}catch(e){return '0';}})()"
        try {
            web.evaluateJavascript(js) { result ->
                val handled = result == "1" || result == "\"1\""
                if (handled) return@evaluateJavascript
                if (web.canGoBack()) {
                    web.goBack()
                } else {
                    confirmExit()
                }
            }
        } catch (e: Exception) {
            if (web.canGoBack()) web.goBack() else confirmExit()
        }
    }

    private fun confirmExit() {
        val now = System.currentTimeMillis()
        if (now - lastBackAt < 2000L) {
            finish()
            return
        }
        lastBackAt = now
        Toast.makeText(this, "再按一次返回键退出", Toast.LENGTH_SHORT).show()
    }

    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)

        if (requestCode == REQ_SAVE) {
            val uri = data?.data
            if (resultCode == RESULT_OK && uri != null) {
                try {
                    contentResolver.openOutputStream(uri)?.use {
                        it.write(pendingText.toByteArray(Charsets.UTF_8))
                        it.flush()
                    }
                    Toast.makeText(this, "已保存：$pendingName", Toast.LENGTH_SHORT).show()
                } catch (e: Exception) {
                    Toast.makeText(this, "保存失败：${e.message}", Toast.LENGTH_LONG).show()
                }
            } else {
                Toast.makeText(this, "已取消保存", Toast.LENGTH_SHORT).show()
            }
            return
        }

        if (requestCode == REQ_FILE) {
            val callback = filePathCallback
            filePathCallback = null
            callback?.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(resultCode, data))
        }
    }

    /** Android 8 起安装外部来源应用要用户单独授权 */
    private fun needInstallPermission(): Boolean {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            !packageManager.canRequestPackageInstalls()
        } else false
    }

    /** 只认自家服务器的 https 安装包地址（路径必须是 /api/apk） */
    private fun isAllowedUpdateUrl(url: String): Boolean {
        return try {
            val u = Uri.parse(url)
            val scheme = (u.scheme ?: "").lowercase()
            val path = u.path ?: ""
            scheme == "https" && path.endsWith("/api/apk")
        } catch (e: Exception) {
            false
        }
    }

    private fun isSha256(s: String): Boolean = s.matches(Regex("^[a-f0-9]{64}$"))

    private fun sha256Hex(input: InputStream): String {
        val md = MessageDigest.getInstance("SHA-256")
        val buf = ByteArray(8192)
        while (true) {
            val n = input.read(buf)
            if (n < 0) break
            md.update(buf, 0, n)
        }
        val out = md.digest()
        val sb = StringBuilder(out.size * 2)
        for (b in out) sb.append(String.format("%02x", b.toInt() and 0xff))
        return sb.toString()
    }

    private fun startDownload(url: String) {
        if (needInstallPermission()) {
            // 记住这次要下载的地址，用户授权完回来自动接着下载，不用再点一次
            pendingInstallUrl = url
            Toast.makeText(this, "请打开「允许安装应用」，返回后自动开始下载", Toast.LENGTH_LONG).show()
            try {
                startActivity(
                    Intent(
                        Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                        Uri.parse("package:$packageName")
                    )
                )
            } catch (e: Exception) {
                Toast.makeText(this, "请到系统设置里允许安装应用", Toast.LENGTH_LONG).show()
            }
            return
        }
        try {
            val dm = getSystemService(Context.DOWNLOAD_SERVICE) as DownloadManager
            if (downloadId > 0) {
                try { dm.remove(downloadId) } catch (e: Exception) {}
            }
            val req = DownloadManager.Request(Uri.parse(url))
                .setTitle("森的计算器 更新")
                .setDescription("正在下载新版本")
                .setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
                .setDestinationInExternalFilesDir(this, Environment.DIRECTORY_DOWNLOADS, "SenCalculator-update.apk")
                .setMimeType("application/vnd.android.package-archive")
            downloadId = dm.enqueue(req)
            Toast.makeText(this, "开始下载，完成后会自动校验并弹出安装", Toast.LENGTH_SHORT).show()
            registerDownloadReceiver()
        } catch (e: Exception) {
            Toast.makeText(this, "下载失败，请稍后在设置里重试", Toast.LENGTH_LONG).show()
        }
    }

    private fun registerDownloadReceiver() {
        if (dlReceiver != null) return
        val r = object : BroadcastReceiver() {
            override fun onReceive(ctx: Context?, intent: Intent?) {
                if (intent?.action != DownloadManager.ACTION_DOWNLOAD_COMPLETE) return
                val id = intent.getLongExtra(DownloadManager.EXTRA_DOWNLOAD_ID, -1L)
                if (id != downloadId) return
                verifyAndInstall(id)
            }
        }
        dlReceiver = r
        val filter = IntentFilter(DownloadManager.ACTION_DOWNLOAD_COMPLETE)
        if (Build.VERSION.SDK_INT >= 33) {
            registerReceiver(r, filter, Context.RECEIVER_EXPORTED)
        } else {
            @Suppress("UnspecifiedRegisterReceiverFlag")
            registerReceiver(r, filter)
        }
    }

    /**
     * 下载完成后先算 SHA-256，和服务器 version.json 里公布的校验值一致才弹安装。
     * 就算下载链路被劫持、安装包被换掉，这里也过不去。
     */
    private fun verifyAndInstall(id: Long) {
        val expected = pendingSha.lowercase()
        if (!isSha256(expected)) {
            Toast.makeText(this, "更新校验信息缺失，已取消安装，请稍后再试", Toast.LENGTH_LONG).show()
            return
        }
        val dm = getSystemService(Context.DOWNLOAD_SERVICE) as DownloadManager
        try {
            val c = dm.query(DownloadManager.Query().setFilterById(id))
            var status = -1
            if (c != null) {
                if (c.moveToFirst()) {
                    val idx = c.getColumnIndex(DownloadManager.COLUMN_STATUS)
                    if (idx >= 0) status = c.getInt(idx)
                }
                c.close()
            }
            if (status != DownloadManager.STATUS_SUCCESSFUL) {
                Toast.makeText(this, "下载没成功，请稍后在设置里重新检查更新", Toast.LENGTH_LONG).show()
                return
            }
        } catch (e: Exception) { /* 查不到状态就继续走校验，校验不过不会安装 */ }

        Toast.makeText(this, "正在校验安装包…", Toast.LENGTH_SHORT).show()
        Thread {
            var ok = false
            try {
                val pfd: ParcelFileDescriptor = dm.openDownloadedFile(id)
                ParcelFileDescriptor.AutoCloseInputStream(pfd).use { input ->
                    ok = sha256Hex(input) == expected
                }
            } catch (e: Exception) {
                try {
                    val f = File(getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS), "SenCalculator-update.apk")
                    if (f.exists()) {
                        FileInputStream(f).use { input -> ok = sha256Hex(input) == expected }
                    }
                } catch (e2: Exception) { ok = false }
            }
            runOnUiThread {
                if (ok) {
                    doInstall(id)
                } else {
                    try { dm.remove(id) } catch (e: Exception) {}
                    downloadId = -1L
                    Toast.makeText(this, "安装包校验没通过，已取消。请稍后再试", Toast.LENGTH_LONG).show()
                }
            }
        }.start()
    }

    private fun doInstall(id: Long) {
        try {
            val dm = getSystemService(Context.DOWNLOAD_SERVICE) as DownloadManager
            val uri = dm.getUriForDownloadedFile(id)
            if (uri == null) {
                Toast.makeText(this, "下载的文件找不到，请在设置里重新点更新", Toast.LENGTH_LONG).show()
                return
            }
            val i = Intent(Intent.ACTION_VIEW).apply {
                setDataAndType(uri, "application/vnd.android.package-archive")
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            startActivity(i)
        } catch (e: Exception) {
            Toast.makeText(this, "安装失败，请稍后在设置里重试", Toast.LENGTH_LONG).show()
        }
    }

    private fun startSave(name: String, mime: String, text: String) {
        pendingName = name
        pendingText = text
        val intent = Intent(Intent.ACTION_CREATE_DOCUMENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            type = mime
            putExtra(Intent.EXTRA_TITLE, name)
        }
        try {
            startActivityForResult(intent, REQ_SAVE)
        } catch (e: Exception) {
            Toast.makeText(this, "无法打开保存窗口：${e.message}", Toast.LENGTH_LONG).show()
        }
    }

    /** 给网页调用的桥：把 CSV / JSON 文本落到系统「另存为」 */
    inner class Bridge {
        @JavascriptInterface
        fun saveFile(name: String?, mime: String?, text: String?) {
            runOnUiThread { startSave(name ?: "sen-calculator.txt", mime ?: "text/plain", text ?: "") }
        }

        /** 分享下载链接：拉起系统分享面板（微信、QQ、短信等由用户自己选） */
        @JavascriptInterface
        fun shareText(text: String?) {
            val t = (text ?: "").trim()
            if (t.isEmpty()) return
            runOnUiThread {
                try {
                    val i = Intent(Intent.ACTION_SEND).apply {
                        type = "text/plain"
                        putExtra(Intent.EXTRA_TEXT, t)
                    }
                    startActivity(Intent.createChooser(i, "分享下载链接给同事"))
                } catch (e: Exception) {
                    Toast.makeText(this@MainActivity, "没有可用的分享应用", Toast.LENGTH_SHORT).show()
                }
            }
        }

        /** 复制下载链接到剪贴板 */
        @JavascriptInterface
        fun copyText(text: String?) {
            val t = text ?: ""
            runOnUiThread {
                try {
                    val cm = getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
                    cm.setPrimaryClip(ClipData.newPlainText("森的计算器", t))
                    if (Build.VERSION.SDK_INT < 33) {
                        Toast.makeText(this@MainActivity, "下载链接已复制", Toast.LENGTH_SHORT).show()
                    }
                } catch (e: Exception) {
                    Toast.makeText(this@MainActivity, "复制失败，请长按链接手动复制", Toast.LENGTH_SHORT).show()
                }
            }
        }

        @JavascriptInterface
        fun toast(message: String?) {
            runOnUiThread { Toast.makeText(this@MainActivity, message ?: "", Toast.LENGTH_SHORT).show() }
        }

        /** 打开原版「三维弹珠·太空军校生」（Space Cadet Pinball 原版移植，SDK 原生 SDL 界面） */
        @JavascriptInterface
        fun openPinball() {
            runOnUiThread {
                try {
                    // 用显式类名构造 Intent：原版弹珠类是 Java 源码，这里不依赖编译期可见性（R8 已 keep 该类）
                    val it = Intent().setClassName(this@MainActivity, "com.fexed.spacecadetpinball.MainActivity")
                    startActivity(it)
                } catch (e: Exception) {
                    Toast.makeText(this@MainActivity, "弹珠启动失败：${e.message}", Toast.LENGTH_LONG).show()
                }
            }
        }

        @JavascriptInterface
        fun versionCode(): Int = BuildConfig.VERSION_CODE

        /** 给管理员后台看的机型信息：厂商 + 型号 + 系统 + App 版本 */
        @JavascriptInterface
        fun deviceInfo(): String {
            val brand = (Build.MANUFACTURER ?: "").trim()
            val model = (Build.MODEL ?: "").trim()
            val name = if (model.startsWith(brand, true)) model else "$brand $model"
            return "$name · Android ${Build.VERSION.RELEASE} · v${BuildConfig.VERSION_NAME}"
        }

        @JavascriptInterface
        fun versionName(): String = BuildConfig.VERSION_NAME

        /** App 内更新：只接受自家服务器的 https 安装包地址，并带上 SHA-256 校验值 */
        @JavascriptInterface
        fun installApk(url: String?, sha256: String?) {
            if (url.isNullOrBlank()) return
            if (!isAllowedUpdateUrl(url)) {
                runOnUiThread { Toast.makeText(this@MainActivity, "更新地址不合法，已拦截", Toast.LENGTH_LONG).show() }
                return
            }
            val sha = (sha256 ?: "").trim().lowercase()
            if (!isSha256(sha)) {
                runOnUiThread { Toast.makeText(this@MainActivity, "更新校验信息缺失，请稍后再试", Toast.LENGTH_LONG).show() }
                return
            }
            pendingSha = sha
            runOnUiThread { startDownload(url) }
        }
    }

    companion object {
        private const val REQ_SAVE = 1001
        private const val REQ_FILE = 1002
    }
}