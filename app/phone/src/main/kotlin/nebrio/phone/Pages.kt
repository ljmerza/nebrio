package nebrio.phone

import android.annotation.SuppressLint
import android.app.AlertDialog
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.net.http.SslError
import android.os.Bundle
import android.os.Message
import android.view.ViewGroup
import android.webkit.ClientCertRequest
import android.webkit.CookieManager
import android.webkit.GeolocationPermissions
import android.webkit.PermissionRequest
import android.webkit.SslErrorHandler
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.activity.compose.BackHandler
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.viewinterop.AndroidView
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import nebrio.home.WordsHomeFrame
import nebrio.manage.Navigation
import nebrio.manage.WebPageScreen
import nebrio.manage.WebRules
import nebrio.manage.WordsFiles
import nebrio.manage.WordsManageFrame
import nebrio.screens.PageEnd
import nebrio.screens.apps.PageGuard
import java.security.PrivateKey

/**
 * A server's page drawn by the system's WebView, under [PageGuard]'s rules (CS-37): files and content off, location
 * off, mixed content never, no windows of its own, no third-party cookies. Links elsewhere are asked about with
 * the whole address shown (VS-28), and leave for the browser only when the person says; so are the few addresses of
 * other apps (a place, a mail, a message, a number: LISTS §17), and only when the person tapped them.
 */
@SuppressLint("SetJavaScriptEnabled", "ViewConstructor")
class ServerPageView(context: Context, val guard: PageGuard, private val phone: Phone, private val onEnd: (PageEnd) -> Unit) : WebView(context) {
    init {
        settings.apply {
            javaScriptEnabled = WebRules.javascript
            allowFileAccess = WebRules.fileAccess
            allowContentAccess = WebRules.fileAccess
            setGeolocationEnabled(WebRules.geolocation)
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            setSupportMultipleWindows(WebRules.multipleWindows)
            javaScriptCanOpenWindowsAutomatically = false
            // Web SQL and saved form data need no switch: off by default, and both settings are gone from Android 8 and 15.
            domStorageEnabled = true
            cacheMode = WebSettings.LOAD_NO_CACHE
            safeBrowsingEnabled = true
        }
        CookieManager.getInstance().setAcceptThirdPartyCookies(this, false)
        webViewClient = Client()
        webChromeClient = Chrome()
        layoutParams = ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
    }

    fun open() { if (guard.mayLoad(guard.page)) loadUrl(guard.page) }

    /** What a navigation does here: loads, asks, or is refused (said in a passing note). True: the WebView must not load it. */
    fun decide(url: String, byTap: Boolean, newWindow: Boolean = false): Boolean {
        val n = guard.navigate(url, byTap, newWindow)
        when {
            n == Navigation.Allow -> return false
            n is Navigation.OnceAgreed -> ask(url, n.address.site, listOfNotNull(n.address.whole, n.words, n.address.warning))
            n is Navigation.Refuse -> phone.app.home.notes.say(n.words)
        }
        return true
    }

    /** The question before anything leaves the page, with the whole address in it. */
    private var asking: AlertDialog? = null
    private fun ask(url: String, title: String, says: List<String>) {
        // One at a time: a page can't bury the question the person is reading under another.
        if (asking?.isShowing == true) return
        asking = AlertDialog.Builder(context)
            .setTitle(title)
            .setMessage(says.joinToString("\n\n"))
            .setNegativeButton(WordsManageFrame.keepHere, null)
            .setPositiveButton(WordsHomeFrame.iconExternal) { _, _ ->
                if (!phone.parts.outside.openFromPage(url)) phone.app.home.notes.say(WordsFiles.nothingOpens(desktop = false))
            }
            .show()
    }

    /** Told whether the page has somewhere to go back to. */
    var onBackChanged: (Boolean) -> Unit = {}

    private inner class Client : WebViewClient() {
        override fun doUpdateVisitedHistory(view: WebView, url: String?, isReload: Boolean) = onBackChanged(view.canGoBack())

        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean =
            if (!request.isForMainFrame) !guard.mayLoad(request.url.toString()) else decide(request.url.toString(), request.hasGesture())

        override fun onPageStarted(view: WebView, url: String, favicon: Bitmap?) {
            // A page that got somewhere it shouldn't (a redirect not seen above) is stopped.
            if (WebPageScreen.judge(guard.page, url) != Navigation.Allow) { view.stopLoading(); onEnd(PageEnd.WentElsewhere) }
        }

        /** The page itself didn't load; a part of it that doesn't leaves the rest as it is. */
        override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
            if (request.isForMainFrame) onEnd(PageEnd.NotLoaded)
        }

        override fun onReceivedSslError(view: WebView, handler: SslErrorHandler, error: SslError) {
            // SslCertificate.getX509Certificate is Android 10 (API 29)+: always here.
            val der = try { error.certificate.x509Certificate?.encoded } catch (_: Exception) { null }
            if (error.primaryError == SslError.SSL_UNTRUSTED || error.primaryError == SslError.SSL_IDMISMATCH) {
                if (guard.trust(error.url, der)) { handler.proceed(); return }
            }
            handler.cancel()
            onEnd(PageEnd.WrongCertificate)
        }

        override fun onReceivedClientCertRequest(view: WebView, request: ClientCertRequest) {
            val cert = guard.certificate()
            if (cert == null || !guard.showCertificateTo(request.host, request.port)) { request.ignore(); return }
            phone.app.scope.launch {
                val key: PrivateKey? = try { phone.parts.keys.existing(phone.parts.platform.identity.keyAlias)?.privateKey } catch (_: Exception) { null }
                withContext(Dispatchers.Main) { if (key == null) request.ignore() else request.proceed(key, arrayOf(cert)) }
            }
        }
    }

    private inner class Chrome : WebChromeClient() {
        override fun onCreateWindow(view: WebView, isDialog: Boolean, isUserGesture: Boolean, resultMsg: Message): Boolean {
            phone.app.home.notes.say(WordsFiles.windowRefused())
            return false
        }
        override fun onGeolocationPermissionsShowPrompt(origin: String, callback: GeolocationPermissions.Callback) = callback.invoke(origin, false, false)
        override fun onPermissionRequest(request: PermissionRequest) = request.deny()
        override fun onShowFileChooser(view: WebView, callback: ValueCallback<Array<android.net.Uri>>, params: FileChooserParams): Boolean {
            callback.onReceiveValue(null)
            return true
        }
    }
}

/** A server's page in the screens (Surroundings.page): the system's WebView, ended when the screen leaves it. Back goes back in the page first. */
@Composable
fun WebPage(url: String, modifier: Modifier, onEnd: (PageEnd) -> Unit, phone: Phone) {
    val shown = remember(url) { arrayOfNulls<ServerPageView>(1) }
    var goesBack by remember(url) { mutableStateOf(false) }
    BackHandler(goesBack) { shown[0]?.goBack() }
    AndroidView(
        factory = { c -> ServerPageView(c, PageGuard(url, { phone.app.connections.views.value.map { it.record } }), phone, onEnd).also { v -> shown[0] = v; v.onBackChanged = { goesBack = it }; v.open() } },
        modifier = modifier,
        onRelease = { v -> v.stopLoading(); v.destroy() },
    )
}

/** A server's page opened by the core outside the screens (Outside.openInApp): the same view, alone on its screen. */
class PageActivity : ComponentActivity() {
    private var view: ServerPageView? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val url = intent.getStringExtra(ExtraUrl)
        if (url == null || PhoneOutside.webAddress(url)?.scheme != "https") { finish(); return }
        val phone = Phone.of(this).start()
        val v = ServerPageView(this, PageGuard(url, { phone.app.connections.views.value.map { it.record } }), phone) { end ->
            when (end) {
                PageEnd.WentElsewhere -> { }
                PageEnd.NotLoaded -> phone.app.home.notes.say(WordsFiles.pageCantShow)
                PageEnd.WrongCertificate -> phone.app.home.notes.say(WordsFiles.pageCertificate)
            }
            finish()
        }
        view = v
        setContentView(v)
        v.open()
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() { if (v.canGoBack()) v.goBack() else finish() }
        })
    }

    override fun onDestroy() {
        view?.destroy(); view = null
        super.onDestroy()
    }

    companion object {
        const val ExtraUrl = "url"
        fun open(context: Context, bridge: ActivityBridge, url: String) {
            val i = Intent(context, PageActivity::class.java).putExtra(ExtraUrl, url)
            if (!bridge.start(i)) try { context.startActivity(i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) } catch (_: Exception) { }
        }
    }
}

