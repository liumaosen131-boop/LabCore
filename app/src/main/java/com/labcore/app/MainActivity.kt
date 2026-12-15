package com.labcore.app

import android.annotation.SuppressLint
import android.app.Activity
import android.app.DownloadManager
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.ApplicationInfo
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.view.View
import android.provider.Settings
import android.webkit.JavascriptInterface
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Toast

class MainActivity : Activity() {

    private lateinit var web: WebView
    private var filePathCallback: ValueCallback<Array<Uri>>? = null
    private var pendingName: String = "sen-calculator.txt"
    private var pendingText: String = ""
    private var lastBackAt: Long = 0L
    private var downloadId: Long = -1L
    private var pendingInstallUrl: String? = null
    private var dlReceiver: BroadcastReceiver? = null

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        web = WebView(this)
        web.setBackgroundColor(Color.parseColor("#F3F6FA"))
        web.overScrollMode = View.OVER_SCROLL_NEVER

        with(web.settings) {
            javaScriptEnabled = true
            domStorageEnabled = true
            cacheMode = WebSettings.LOAD_CACHE_ELSE_NETWORK
            allowFileAccess = true
            allowContentAccess = true

            // 页面本身是从 assets 里用 file:// 加载的，Android WebView 默认不允许
            // file:// 页面发起跨域请求（fetch 会被直接拦掉，表现为“连不上服务器”）。
            // 云同步要访问 https 的服务器，必须显式放开这两个开关。
            // App 不加载任何外部网页，只有本地这个是可信内容，风险可控。
            @Suppress("DEPRECATION")
            allowFileAccessFromFileURLs = true
            @Suppress("DEPRECATION")
            allowUniversalAccessFromFileURLs = true

            setSupportZoom(false)
            builtInZoomControls = false
        }

        // 仅调试包开启 WebView 远程调试，正式包关闭
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.KITKAT) {
            val debuggable = (applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE) != 0
            WebView.setWebContentsDebuggingEnabled(debuggable)
        }

        web.addJavascriptInterface(Bridge(), "LabCoreBridge")
        web.webViewClient = WebViewClient()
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

        // 全面屏（Android 15 强制 edge-to-edge）安全区，避免状态栏压住页面顶部
        web.setOnApplyWindowInsetsListener { view, insets ->
            view.setPadding(0, insets.systemWindowInsetTop, 0, insets.systemWindowInsetBottom)
            insets
        }

        setContentView(web)

        if (savedInstanceState == null) {
            web.loadUrl("file:///android_asset/index.html")
        } else {
            web.restoreState(savedInstanceState)
        }
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        web.saveState(outState)
    }

    override fun onResume() {
        super.onResume()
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
        // 数字键盘弹着时，按返回先收键盘
        try {
            web.evaluateJavascript(
                "(function(){try{var k=document.getElementById('lcKbd');" +
                    "if(k&&k.style.display==='block'&&typeof kbdHide==='function')kbdHide(true);}catch(e){}})()",
                null
            )
        } catch (e: Exception) {
        }
        if (web.canGoBack()) {
            web.goBack()
            return
        }
        val now = System.currentTimeMillis()
        if (now - lastBackAt < 2000L) {
            super.onBackPressed()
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
            Toast.makeText(this, "开始下载，完成后会自动弹出安装", Toast.LENGTH_SHORT).show()
            registerDownloadReceiver()
        } catch (e: Exception) {
            Toast.makeText(this, "下载失败：" + e.message, Toast.LENGTH_LONG).show()
            try { startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url))) } catch (e2: Exception) {}
        }
    }

    private fun registerDownloadReceiver() {
        if (dlReceiver != null) return
        val r = object : BroadcastReceiver() {
            override fun onReceive(ctx: Context?, intent: Intent?) {
                if (intent?.action != DownloadManager.ACTION_DOWNLOAD_COMPLETE) return
                val id = intent.getLongExtra(DownloadManager.EXTRA_DOWNLOAD_ID, -1L)
                if (id != downloadId) return
                installDownloaded(id)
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

    private fun installDownloaded(id: Long) {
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
            Toast.makeText(this, "安装失败：" + e.message, Toast.LENGTH_LONG).show()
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

        @JavascriptInterface
        fun toast(message: String?) {
            runOnUiThread { Toast.makeText(this@MainActivity, message ?: "", Toast.LENGTH_SHORT).show() }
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

        /** App 内更新：交给系统下载器，下完自动弹安装 */
        @JavascriptInterface
        fun installApk(url: String?) {
            if (url.isNullOrBlank()) return
            runOnUiThread { startDownload(url) }
        }
    }

    companion object {
        private const val REQ_SAVE = 1001
        private const val REQ_FILE = 1002
    }
}