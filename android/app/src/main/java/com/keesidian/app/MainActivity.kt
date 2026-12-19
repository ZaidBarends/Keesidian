package com.keesidian.app

import android.annotation.SuppressLint
import android.app.Activity
import android.app.AlertDialog
import android.content.ActivityNotFoundException
import android.content.Intent
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Message
import android.provider.MediaStore
import android.view.View
import android.view.ViewGroup
import android.webkit.ConsoleMessage
import android.webkit.JavascriptInterface
import android.webkit.JsPromptResult
import android.webkit.JsResult
import android.webkit.ServiceWorkerClient
import android.webkit.ServiceWorkerController
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.EditText
import android.widget.FrameLayout
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.FileProvider
import androidx.core.graphics.Insets
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.webkit.WebViewAssetLoader
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import java.io.File
import java.io.FileNotFoundException

/**
 * Full-screen WebView shell hosting the bundled Keesidian web app at
 * https://appassets.androidplatform.net/ (served from assets/www via WebViewAssetLoader).
 */
class MainActivity : AppCompatActivity() {

    private lateinit var root: FrameLayout
    private lateinit var webView: WebView
    private lateinit var assetLoader: WebViewAssetLoader
    private lateinit var insetsController: WindowInsetsControllerCompat

    private var filePathCallback: ValueCallback<Array<Uri>>? = null
    private var cameraUri: Uri? = null

    private val fileChooserLauncher =
        registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
            val cb = filePathCallback
            filePathCallback = null
            if (cb == null) return@registerForActivityResult
            var uris: Array<Uri>? = null
            if (result.resultCode == Activity.RESULT_OK) {
                val data = result.data
                val clip = data?.clipData
                uris = when {
                    clip != null && clip.itemCount > 0 ->
                        Array(clip.itemCount) { clip.getItemAt(it).uri }
                    data?.data != null -> arrayOf(data.data!!)
                    cameraUri != null -> arrayOf(cameraUri!!) // camera capture result
                    else -> null
                }
            }
            cameraUri = null
            cb.onReceiveValue(uris)
        }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        setTheme(R.style.Theme_Keesidian) // leave the splash theme
        super.onCreate(savedInstanceState)

        WindowCompat.setDecorFitsSystemWindows(window, false)
        insetsController = WindowCompat.getInsetsController(window, window.decorView)

        assetLoader = WebViewAssetLoader.Builder()
            .setDomain(APP_HOST)
            .addPathHandler("/", WwwPathHandler())
            .build()

        root = FrameLayout(this).apply { setBackgroundColor(BG_DEFAULT) }
        webView = WebView(this).apply {
            layoutParams = FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT
            )
            setBackgroundColor(BG_DEFAULT)
            overScrollMode = View.OVER_SCROLL_NEVER
        }
        root.addView(webView)
        setContentView(root)

        // Edge-to-edge: system bars are transparent; we pad the container by bars + cutout + IME so
        // web content is always laid out inside the safe area (and the keyboard resizes the page).
        ViewCompat.setOnApplyWindowInsetsListener(root) { v, windowInsets ->
            val bars = windowInsets.getInsets(
                WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout()
            )
            val ime = windowInsets.getInsets(WindowInsetsCompat.Type.ime())
            val merged = Insets.max(bars, Insets.of(0, 0, 0, ime.bottom))
            v.setPadding(merged.left, merged.top, merged.right, merged.bottom)
            WindowInsetsCompat.CONSUMED
        }

        configureWebView()

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() = handleBack()
        })

        if (savedInstanceState != null) {
            webView.restoreState(savedInstanceState)
        }
        if (webView.url == null) webView.loadUrl(APP_URL)
        handleIntent(intent)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        handleIntent(intent)
    }

    private fun handleIntent(intent: Intent?) {
        // Nothing app-specific yet; reserved for future share-target / deep link handling.
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        webView.saveState(outState)
    }

    override fun onResume() { super.onResume(); webView.onResume() }
    override fun onPause() { webView.onPause(); super.onPause() }

    override fun onDestroy() {
        filePathCallback?.onReceiveValue(null)
        filePathCallback = null
        (webView.parent as? ViewGroup)?.removeView(webView)
        webView.destroy()
        super.onDestroy()
    }

    // ---------------------------------------------------------------- back navigation

    /**
     * Back button: first ask the web app (window.KeesidianNative.onBackPressed() -> true if it
     * consumed the press, e.g. closed a drawer/modal or navigated its own history); otherwise
     * fall back to WebView history, and finally move the task to the background.
     */
    private fun handleBack() {
        val js = "(function(){try{var n=window.KeesidianNative;" +
            "if(n&&typeof n.onBackPressed==='function'){return !!n.onBackPressed();}" +
            "if(window.history.length>1){window.history.back();return true;}" +
            "}catch(e){}return false;})()"
        webView.evaluateJavascript(js) { res ->
            if (res != "true") {
                if (webView.canGoBack()) webView.goBack() else moveTaskToBack(true)
            }
        }
    }

    // ---------------------------------------------------------------- WebView setup

    @SuppressLint("SetJavaScriptEnabled")
    private fun configureWebView() {
        with(webView.settings) {
            javaScriptEnabled = true
            domStorageEnabled = true
            databaseEnabled = true
            mediaPlaybackRequiresUserGesture = false
            mixedContentMode = WebSettings.MIXED_CONTENT_ALWAYS_ALLOW
            allowFileAccess = false
            allowContentAccess = true
            javaScriptCanOpenWindowsAutomatically = true
            setSupportMultipleWindows(true)
            useWideViewPort = true
            loadWithOverviewMode = false
            builtInZoomControls = false
            displayZoomControls = false
            setSupportZoom(false)
            textZoom = 100
            cacheMode = WebSettings.LOAD_DEFAULT
            userAgentString = "$userAgentString KeesidianApp/${BuildConfig.VERSION_NAME}"
        }
        webView.isVerticalScrollBarEnabled = false

        // Bridge + document-start shim defining window.KeesidianNative
        webView.addJavascriptInterface(NativeBridge(), BRIDGE_NAME)
        if (WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) {
            WebViewCompat.addDocumentStartJavaScript(webView, SHIM_JS, setOf("https://appassets.androidplatform.net"))
        }

        // Let the asset loader also serve the service worker's requests.
        if (WebViewFeature.isFeatureSupported(WebViewFeature.SERVICE_WORKER_BASIC_USAGE)) {
            ServiceWorkerController.getInstance().setServiceWorkerClient(object : ServiceWorkerClient() {
                override fun shouldInterceptRequest(request: WebResourceRequest): WebResourceResponse? =
                    assetLoader.shouldInterceptRequest(request.url)
            })
        }

        webView.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(
                view: WebView, request: WebResourceRequest
            ): WebResourceResponse? = assetLoader.shouldInterceptRequest(request.url)

            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                val uri = request.url
                if (uri.host == APP_HOST) return false
                openExternal(uri.toString())
                return true
            }

            override fun onPageStarted(view: WebView, url: String?, favicon: android.graphics.Bitmap?) {
                // Fallback for WebViews without DOCUMENT_START_SCRIPT support.
                if (!WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) {
                    view.evaluateJavascript(SHIM_JS, null)
                }
            }

            override fun onPageFinished(view: WebView, url: String?) {
                view.evaluateJavascript(SHIM_JS, null) // idempotent safety net
            }
        }

        webView.webChromeClient = object : WebChromeClient() {
            override fun onShowFileChooser(
                view: WebView,
                callback: ValueCallback<Array<Uri>>,
                params: FileChooserParams
            ): Boolean {
                filePathCallback?.onReceiveValue(null)
                filePathCallback = callback
                return launchFileChooser(params)
            }

            override fun onCreateWindow(
                view: WebView, isDialog: Boolean, isUserGesture: Boolean, resultMsg: Message
            ): Boolean {
                // target=_blank / window.open: capture the URL in a throwaway WebView and open externally.
                val temp = WebView(this@MainActivity)
                temp.webViewClient = object : WebViewClient() {
                    override fun shouldOverrideUrlLoading(v: WebView, r: WebResourceRequest): Boolean {
                        openExternal(r.url.toString()); v.destroy(); return true
                    }
                    override fun onPageStarted(v: WebView, url: String?, f: android.graphics.Bitmap?) {
                        if (url != null && url != "about:blank") { openExternal(url); v.stopLoading(); v.destroy() }
                    }
                }
                (resultMsg.obj as WebView.WebViewTransport).webView = temp
                resultMsg.sendToTarget()
                return true
            }

            override fun onJsAlert(view: WebView, url: String?, message: String?, result: JsResult): Boolean {
                AlertDialog.Builder(this@MainActivity).setMessage(message)
                    .setPositiveButton(android.R.string.ok) { _, _ -> result.confirm() }
                    .setOnCancelListener { result.cancel() }.show()
                return true
            }

            override fun onJsConfirm(view: WebView, url: String?, message: String?, result: JsResult): Boolean {
                AlertDialog.Builder(this@MainActivity).setMessage(message)
                    .setPositiveButton(android.R.string.ok) { _, _ -> result.confirm() }
                    .setNegativeButton(android.R.string.cancel) { _, _ -> result.cancel() }
                    .setOnCancelListener { result.cancel() }.show()
                return true
            }

            override fun onJsPrompt(
                view: WebView, url: String?, message: String?, defaultValue: String?, result: JsPromptResult
            ): Boolean {
                val input = EditText(this@MainActivity).apply { setText(defaultValue ?: "") }
                AlertDialog.Builder(this@MainActivity).setMessage(message).setView(input)
                    .setPositiveButton(android.R.string.ok) { _, _ -> result.confirm(input.text.toString()) }
                    .setNegativeButton(android.R.string.cancel) { _, _ -> result.cancel() }
                    .setOnCancelListener { result.cancel() }.show()
                return true
            }

            override fun onConsoleMessage(m: ConsoleMessage): Boolean {
                if (BuildConfig.DEBUG) android.util.Log.d("KeesidianWeb", "${m.message()} (${m.sourceId()}:${m.lineNumber()})")
                return true
            }

            // Camera / mic requests from pages are not needed; capture goes through file chooser intents.
            override fun onPermissionRequest(request: android.webkit.PermissionRequest) = request.deny()
        }

        webView.setDownloadListener { url, _, _, _, _ ->
            if (url.startsWith("http")) openExternal(url)
        }
    }

    // ---------------------------------------------------------------- file chooser

    private fun launchFileChooser(params: WebChromeClient.FileChooserParams): Boolean {
        val accept = params.acceptTypes.filter { it.isNotBlank() }
        val wantsImage = accept.isEmpty() || accept.any { it.startsWith("image") || it == "*/*" }

        val content = Intent(Intent.ACTION_GET_CONTENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            type = "*/*"
            if (accept.isNotEmpty() && accept.none { it == "*/*" }) {
                // Accept values may be extensions (.pdf) — map to mime types where possible.
                val mimes = accept.map { a ->
                    if (a.startsWith(".")) android.webkit.MimeTypeMap.getSingleton()
                        .getMimeTypeFromExtension(a.substring(1).lowercase()) ?: "*/*" else a
                }.distinct()
                if (mimes.size == 1) type = mimes[0] else putExtra(Intent.EXTRA_MIME_TYPES, mimes.toTypedArray())
            }
            putExtra(Intent.EXTRA_ALLOW_MULTIPLE, params.mode == WebChromeClient.FileChooserParams.MODE_OPEN_MULTIPLE)
        }

        val extra = mutableListOf<Intent>()
        if (wantsImage) {
            try {
                val dir = File(cacheDir, "camera").apply { mkdirs() }
                val file = File.createTempFile("photo_", ".jpg", dir)
                cameraUri = FileProvider.getUriForFile(this, "$packageName.fileprovider", file)
                val capture = Intent(MediaStore.ACTION_IMAGE_CAPTURE)
                    .putExtra(MediaStore.EXTRA_OUTPUT, cameraUri)
                    .addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION or Intent.FLAG_GRANT_READ_URI_PERMISSION)
                if (capture.resolveActivity(packageManager) != null) extra.add(capture) else cameraUri = null
            } catch (_: Exception) {
                cameraUri = null
            }
        }

        val chooser = Intent(Intent.ACTION_CHOOSER).apply {
            putExtra(Intent.EXTRA_INTENT, content)
            putExtra(Intent.EXTRA_TITLE, params.title?.takeIf { it.isNotBlank() } ?: "Select file")
            if (extra.isNotEmpty()) putExtra(Intent.EXTRA_INITIAL_INTENTS, extra.toTypedArray())
        }
        return try {
            fileChooserLauncher.launch(chooser)
            true
        } catch (e: ActivityNotFoundException) {
            filePathCallback?.onReceiveValue(null)
            filePathCallback = null
            false
        }
    }

    // ---------------------------------------------------------------- helpers

    private fun openExternal(url: String) {
        try {
            val uri = Uri.parse(url)
            val scheme = uri.scheme?.lowercase()
            if (scheme != "http" && scheme != "https" && scheme != "mailto" && scheme != "tel") return
            startActivity(Intent(Intent.ACTION_VIEW, uri).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        } catch (_: ActivityNotFoundException) {
        }
    }

    /** Methods callable from JS as window.KeesidianNativeBridge; wrapped by the window.KeesidianNative shim. */
    inner class NativeBridge {
        @JavascriptInterface fun appVersion(): String = BuildConfig.VERSION_NAME

        @JavascriptInterface fun openExternal(url: String) {
            runOnUiThread { this@MainActivity.openExternal(url) }
        }

        @JavascriptInterface fun setStatusBarColor(hex: String, isLight: Boolean) {
            val color = try { Color.parseColor(hex) } catch (_: IllegalArgumentException) { return }
            runOnUiThread {
                root.setBackgroundColor(color)
                webView.setBackgroundColor(color)
                window.statusBarColor = Color.TRANSPARENT
                window.navigationBarColor = Color.TRANSPARENT
                // isLight = background is light -> dark icons
                insetsController.isAppearanceLightStatusBars = isLight
                insetsController.isAppearanceLightNavigationBars = isLight
            }
        }

        @JavascriptInterface fun share(text: String) {
            runOnUiThread {
                val send = Intent(Intent.ACTION_SEND).apply {
                    type = "text/plain"
                    putExtra(Intent.EXTRA_TEXT, text)
                }
                startActivity(Intent.createChooser(send, null).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            }
        }
    }

    /** Serves everything under assets/www with correct MIME types and SPA fallback to index.html. */
    private inner class WwwPathHandler : WebViewAssetLoader.PathHandler {
        override fun handle(path: String): WebResourceResponse? {
            var p = path.substringBefore('?').substringBefore('#')
            if (p.isEmpty() || p.endsWith("/")) p += "index.html"
            if (p.contains("..")) return null
            val resp = open(p) ?: if (!p.substringAfterLast('/').contains('.')) open("index.html") else null
            return resp
        }

        private fun open(rel: String): WebResourceResponse? = try {
            val stream = assets.open("www/$rel")
            val ext = rel.substringAfterLast('.', "").lowercase()
            val mime = MIME[ext] ?: android.webkit.MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext)
                ?: "application/octet-stream"
            val enc = if (mime.startsWith("text/") || mime.contains("javascript") || mime.contains("json") ||
                mime.contains("xml") || mime.contains("svg")) "utf-8" else null
            WebResourceResponse(mime, enc, stream).apply {
                responseHeaders = mapOf("Cache-Control" to "no-cache", "Access-Control-Allow-Origin" to "*")
            }
        } catch (_: FileNotFoundException) {
            null
        } catch (_: java.io.IOException) {
            null
        }
    }

    companion object {
        const val APP_HOST = "appassets.androidplatform.net"
        const val APP_URL = "https://$APP_HOST/index.html"
        const val BRIDGE_NAME = "KeesidianNativeBridge"
        private val BG_DEFAULT = Color.parseColor("#1E1E1E")

        private val MIME = mapOf(
            "html" to "text/html", "htm" to "text/html",
            "js" to "text/javascript", "mjs" to "text/javascript",
            "css" to "text/css", "json" to "application/json",
            "webmanifest" to "application/manifest+json",
            "svg" to "image/svg+xml", "wasm" to "application/wasm",
            "woff2" to "font/woff2", "woff" to "font/woff", "ttf" to "font/ttf", "otf" to "font/otf",
            "png" to "image/png", "jpg" to "image/jpeg", "jpeg" to "image/jpeg",
            "gif" to "image/gif", "webp" to "image/webp", "ico" to "image/x-icon",
            "map" to "application/json", "txt" to "text/plain", "pdf" to "application/pdf",
        )

        /** Defines window.KeesidianNative once; the web app may attach onBackPressed to it. */
        private const val SHIM_JS = """(function(){
  if (window.KeesidianNative) return;
  var b = window.$BRIDGE_NAME;
  if (!b) return;
  window.KeesidianNative = {
    isNative: true,
    platform: 'android',
    appVersion: b.appVersion(),
    openExternal: function(u){ b.openExternal(String(u)); },
    setStatusBarColor: function(hex, isLight){ b.setStatusBarColor(String(hex), !!isLight); },
    share: function(t){ b.share(String(t)); },
    onBackPressed: null
  };
})();"""
    }
}
