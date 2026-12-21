package com.supernote.github

import android.annotation.SuppressLint
import android.content.Intent
import android.graphics.Bitmap
import android.net.http.SslError
import android.net.Uri
import android.os.Bundle
import android.view.KeyEvent
import android.view.View
import android.webkit.CookieManager
import android.webkit.SslErrorHandler
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceError
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.ProgressBar
import android.widget.TextView
import android.widget.Toast
import androidx.appcompat.app.AppCompatActivity
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature

class MainActivity : AppCompatActivity() {

    private lateinit var webView: WebView
    private lateinit var progressBar: ProgressBar
    private lateinit var pageStatus: TextView
    private var pageFailed = false

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_main)

        webView = findViewById(R.id.webView)
        progressBar = findViewById(R.id.progressBar)
        pageStatus = findViewById(R.id.pageStatus)

        configureWebView()
        val menuButton = findViewById<Button>(R.id.menuButton)
        fun setMenuVisible(visible: Boolean) {
            findViewById<View>(R.id.navigationRail).visibility = if (visible) View.VISIBLE else View.GONE
            findViewById<View>(R.id.navigationDivider).visibility = if (visible) View.VISIBLE else View.GONE
            menuButton.setText(if (visible) R.string.hide_menu else R.string.show_menu)
        }
        setMenuVisible(savedInstanceState?.getBoolean(MENU_VISIBLE_KEY) ?: false)
        menuButton.setOnClickListener {
            setMenuVisible(findViewById<View>(R.id.navigationRail).visibility != View.VISIBLE)
        }
        findViewById<View>(R.id.githubButton).setOnClickListener { webView.loadUrl(GITHUB_URL) }
        findViewById<View>(R.id.chatButton).setOnClickListener { openChat() }
        findViewById<View>(R.id.signInButton).setOnClickListener { webView.loadUrl(SIGN_IN_URL) }
        findViewById<View>(R.id.planButton).setOnClickListener { webView.loadUrl(PLAN_URL) }
        findViewById<View>(R.id.reloadButton).setOnClickListener { webView.reload() }
        findViewById<View>(R.id.backButton).setOnClickListener {
            if (webView.canGoBack()) webView.goBack() else showNoHistory()
        }
        findViewById<View>(R.id.forwardButton).setOnClickListener {
            if (webView.canGoForward()) webView.goForward() else showNoHistory()
        }
        findViewById<View>(R.id.smallerTextButton).setOnClickListener { adjustTextSize(-10) }
        findViewById<View>(R.id.largerTextButton).setOnClickListener { adjustTextSize(10) }
        findViewById<View>(R.id.feedbackButton).setOnClickListener {
            startActivity(Intent(this, FeedbackActivity::class.java))
        }

        if (savedInstanceState != null) {
            if (webView.restoreState(savedInstanceState) == null) openChat()
        } else {
            openChat()
        }
    }

    private fun openChat() {
        val cookies = CookieManager.getInstance().getCookie(GITHUB_URL).orEmpty()
        val signedInHint = cookies.split(';').any { it.trim() == "logged_in=yes" }
        webView.loadUrl(if (signedInHint) COPILOT_URL else SIGN_IN_URL)
    }

    private fun showNoHistory() {
        Toast.makeText(this, R.string.no_history, Toast.LENGTH_SHORT).show()
    }

    private fun adjustTextSize(change: Int) {
        val size = (webView.settings.textZoom + change).coerceIn(80, 160)
        webView.settings.textZoom = size
        getPreferences(MODE_PRIVATE).edit().putInt(TEXT_ZOOM_KEY, size).apply()
        Toast.makeText(this, getString(R.string.text_size_value, size), Toast.LENGTH_SHORT).show()
    }

    private fun updateWorkspace(url: String) {
        val uri = Uri.parse(url)
        val github = uri.host.equals("github.com", ignoreCase = true)
        val chat = github &&
            (uri.path == "/copilot" || uri.path?.startsWith("/copilot/") == true)
        val signIn = github && uri.path == "/login"
        val plan = github && (uri.path == "/settings/copilot" ||
            uri.path?.startsWith("/settings/copilot/") == true)
        findViewById<View>(R.id.chatButton).isSelected = chat
        findViewById<View>(R.id.githubButton).isSelected = !chat && !signIn && !plan
        findViewById<View>(R.id.signInButton).isSelected = signIn
        findViewById<View>(R.id.planButton).isSelected = plan
        pageStatus.setText(when {
            chat -> R.string.page_chat
            signIn -> R.string.page_sign_in
            plan -> R.string.page_plan
            else -> R.string.page_github
        })
    }

    private fun applyGitHubLightTheme(view: WebView, url: String) {
        val uri = Uri.parse(url)
        if (uri.scheme == "https" && uri.host.equals("github.com", ignoreCase = true)) {
            view.evaluateJavascript(LIGHT_THEME_SCRIPT, null)
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun configureWebView() {
        val settings: WebSettings = webView.settings

        // JavaScript required for GitHub SPA navigation, Copilot, and notifications
        settings.javaScriptEnabled = true

        // DOM storage for session data (required by GitHub's frontend)
        settings.domStorageEnabled = true

        if (WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) {
            val script = assets.open("github-compat.js").bufferedReader(Charsets.UTF_8).use { it.readText() }
            WebViewCompat.addDocumentStartJavaScript(webView, script, setOf("https://github.com"))
        } else {
            Toast.makeText(this, R.string.webview_update_required, Toast.LENGTH_LONG).show()
        }

        // Persistent cookies so the user stays logged in between sessions
        CookieManager.getInstance().apply {
            setAcceptCookie(true)
            setAcceptThirdPartyCookies(webView, true)
        }

        // Zoom: useful on e-ink for adjusting text size
        settings.builtInZoomControls = true
        settings.displayZoomControls = false
        settings.setSupportZoom(true)

        // Default cache behaviour — use network when available, cache otherwise
        settings.cacheMode = WebSettings.LOAD_DEFAULT

        // Images on — needed to read issues, PRs, and Copilot responses
        settings.loadsImagesAutomatically = true

        settings.textZoom = getPreferences(MODE_PRIVATE).getInt(TEXT_ZOOM_KEY, 100).coerceIn(80, 160)

        webView.scrollBarStyle = WebView.SCROLLBARS_INSIDE_OVERLAY

        webView.webViewClient = object : WebViewClient() {
            // API 21–23 fallback
            @Suppress("DEPRECATION")
            override fun shouldOverrideUrlLoading(view: WebView, url: String): Boolean =
                handleUrl(url)

            // API 24+ preferred path
            override fun shouldOverrideUrlLoading(
                view: WebView,
                request: WebResourceRequest
            ): Boolean = handleUrl(request.url.toString())

            private fun handleUrl(url: String): Boolean {
                return try {
                    val host = android.net.Uri.parse(url).host ?: return false
                    // Stay inside WebView for all github.com domains
                    if (host.endsWith("github.com") ||
                        host.endsWith("githubusercontent.com") ||
                        host.endsWith("githubassets.com")
                    ) {
                        false
                    } else {
                        // Open external URLs in the system browser
                        startActivity(
                            android.content.Intent(
                                android.content.Intent.ACTION_VIEW,
                                android.net.Uri.parse(url)
                            )
                        )
                        true
                    }
                } catch (e: android.content.ActivityNotFoundException) {
                    // No app installed to handle this URL — stay in WebView
                    false
                } catch (e: java.net.URISyntaxException) {
                    // Malformed URL — ignore
                    false
                }
            }

            override fun onPageStarted(view: WebView, url: String, favicon: Bitmap?) {
                pageFailed = false
                updateWorkspace(url)
                progressBar.visibility = View.VISIBLE
            }

            override fun onPageFinished(view: WebView, url: String) {
                progressBar.visibility = View.GONE
                if (!pageFailed) {
                    updateWorkspace(url)
                    applyGitHubLightTheme(view, url)
                }
                // Flush cookies on every page load so login state is durable
                CookieManager.getInstance().flush()
            }

            override fun doUpdateVisitedHistory(view: WebView, url: String, isReload: Boolean) {
                if (!pageFailed) {
                    updateWorkspace(url)
                    applyGitHubLightTheme(view, url)
                }
            }

            override fun onReceivedError(
                view: WebView,
                request: WebResourceRequest,
                error: WebResourceError
            ) {
                if (request.isForMainFrame) {
                    pageFailed = true
                    pageStatus.setText(R.string.page_failed)
                }
            }

            @Suppress("DEPRECATION")
            override fun onReceivedError(
                view: WebView, errorCode: Int, description: String, failingUrl: String
            ) {
                if (android.os.Build.VERSION.SDK_INT < 23) {
                    pageFailed = true
                    pageStatus.setText(R.string.page_failed)
                }
            }

            @SuppressLint("WebViewClientOnReceivedSslError")
            override fun onReceivedSslError(
                view: WebView,
                handler: SslErrorHandler,
                error: SslError
            ) {
                // Cancel on SSL errors — never bypass for security
                handler.cancel()
                pageFailed = true
                pageStatus.setText(R.string.page_failed)
            }
        }

        webView.webChromeClient = object : WebChromeClient() {
            override fun onProgressChanged(view: WebView, newProgress: Int) {
                if (newProgress < 100) {
                    progressBar.visibility = View.VISIBLE
                    progressBar.progress = newProgress
                } else {
                    progressBar.visibility = View.GONE
                }
            }

            override fun onReceivedTitle(view: WebView, title: String) {
                supportActionBar?.title = title
            }
        }
    }

    override fun onKeyDown(keyCode: Int, event: KeyEvent?): Boolean {
        if (keyCode == KeyEvent.KEYCODE_BACK && webView.canGoBack()) {
            webView.goBack()
            return true
        }
        return super.onKeyDown(keyCode, event)
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        outState.putBoolean(MENU_VISIBLE_KEY, findViewById<View>(R.id.navigationRail).visibility == View.VISIBLE)
        webView.saveState(outState)
    }

    override fun onResume() {
        super.onResume()
        webView.onResume()
    }

    override fun onPause() {
        super.onPause()
        webView.onPause()
        CookieManager.getInstance().flush()
    }

    override fun onDestroy() {
        webView.stopLoading()
        webView.destroy()
        super.onDestroy()
    }

    companion object {
        // GitHub home — includes notifications, issues, PRs, and Copilot
        private const val GITHUB_URL = "https://github.com"
        private const val COPILOT_URL = "https://github.com/copilot"
        private const val SIGN_IN_URL = "https://github.com/login?return_to=%2Fcopilot"
        private const val PLAN_URL = "https://github.com/settings/copilot"
        private const val TEXT_ZOOM_KEY = "web_text_zoom"
        private const val MENU_VISIBLE_KEY = "menu_visible"

        private const val LIGHT_THEME_SCRIPT = """
            (function() {
                if (location.protocol !== 'https:' || location.hostname !== 'github.com') return;
                var root = document.documentElement;
                function useLightTheme() {
                    if (root.getAttribute('data-color-mode') !== 'light')
                        root.setAttribute('data-color-mode', 'light');
                    if (root.getAttribute('data-light-theme') !== 'light')
                        root.setAttribute('data-light-theme', 'light');
                    if (root.getAttribute('data-dark-theme') !== 'light')
                        root.setAttribute('data-dark-theme', 'light');
                    if (root.style.colorScheme !== 'light') root.style.colorScheme = 'light';
                }
                useLightTheme();
                if (!root.__nomadLightThemeObserver) {
                    root.__nomadLightThemeObserver = new MutationObserver(useLightTheme);
                    root.__nomadLightThemeObserver.observe(root, {
                        attributes: true,
                        attributeFilter: ['data-color-mode', 'data-light-theme', 'data-dark-theme', 'style']
                    });
                }
            })();
        """
    }
}
