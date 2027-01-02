package android.webkit

/** Nothing listens where the page should be: made up, for a test. It lies in Android's package because the constructor can be called from nowhere else. */
class MadeUpLoadFailure : WebResourceError() {
    override fun getErrorCode() = WebViewClient.ERROR_CONNECT
    override fun getDescription() = "net::ERR_CONNECTION_REFUSED"
}
