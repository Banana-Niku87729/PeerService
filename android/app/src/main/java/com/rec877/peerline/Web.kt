package com.rec877.peerline

import android.Manifest
import android.annotation.SuppressLint
import android.app.ActivityManager
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.graphics.Bitmap
import android.media.RingtoneManager
import android.net.Uri
import android.os.Bundle
import android.os.IBinder
import android.webkit.CookieManager
import android.webkit.PermissionRequest
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.activity.SystemBarStyle
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.systemBarsPadding
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Call
import androidx.compose.material.icons.rounded.CallEnd
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.json.JSONObject
import java.io.File

object CallState { var busy = false }

fun startCall(context: Context, room: Room) {
    if (Store.callsBlockedNow()) return context.toast(Store.callText())
    Audio.pause()
    WebActivity.call(context, room.id, answer = false)
}

/**
 * Web版の画面をアプリの中で開く。通話(音声の自動チェックを含む)と、管理者メニューなどの詳しい設定に使う。
 * ログインは、アプリのものをそのまま渡す。openRoom・startCall・acceptCall・openSettings・call は public/app.js の名前
 */
class WebActivity : ComponentActivity() {
    private lateinit var web: WebView
    private var files: ValueCallback<Array<Uri>>? = null
    private var micRequest: PermissionRequest? = null
    private var inCall = false
    private val callRoom get() = intent.getStringExtra("call")

    private val pickFile = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { r ->
        files?.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(r.resultCode, r.data))
        files = null
    }
    private val askMic = registerForActivityResult(ActivityResultContracts.RequestPermission()) { ok ->
        val r = micRequest
        micRequest = null
        if (ok) allowMic(r) else { r?.deny(); toast("通話するには、マイクを許可してください") }
    }

    private fun allowMic(r: PermissionRequest?) {
        r?.grant(arrayOf(PermissionRequest.RESOURCE_AUDIO_CAPTURE))
        // 画面を消したり、ほかのアプリを使ったりしても、通話を続ける
        ContextCompat.startForegroundService(this, Intent(this, CallService::class.java))
    }

    private fun belongs(uri: Uri): Boolean {
        val base = Uri.parse(Api.BASE)
        return uri.scheme == base.scheme && uri.authority == base.authority && uri.path.orEmpty().startsWith("/peerline") || uri.scheme == "https" && uri.host == "eugenol.rec877.com"
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        if (callRoom != null) SystemBarStyle.dark(0).let { enableEdgeToEdge(it, it) } else enableEdgeToEdge()
        val session = Api.jar.value("session") ?: return finish()
        val secure = if (Api.BASE.startsWith("https")) "; Secure" else ""
        CookieManager.getInstance().apply {
            setAcceptCookie(true)
            setCookie(Api.BASE, "session=$session; Path=/; HttpOnly; SameSite=Strict$secure")
            flush()
        }
        web = WebView(this).apply {
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.mediaPlaybackRequiresUserGesture = false
            settings.allowFileAccess = false
            settings.allowContentAccess = false
            webViewClient = object : WebViewClient() {
                override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                    if (!request.isForMainFrame || belongs(request.url)) return false
                    if (request.url.scheme in setOf("http", "https")) openLink(this@WebActivity, request.url.toString())
                    return true
                }
                override fun onPageFinished(view: WebView, url: String) { if (belongs(Uri.parse(url))) begin() }
            }
            webChromeClient = object : WebChromeClient() {
                override fun onPermissionRequest(request: PermissionRequest) = runOnUiThread {
                    val ours = request.origin.toString().trimEnd('/') == Api.BASE
                    if (!ours || PermissionRequest.RESOURCE_AUDIO_CAPTURE !in request.resources) return@runOnUiThread request.deny()
                    if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) allowMic(request)
                    else { micRequest = request; askMic.launch(Manifest.permission.RECORD_AUDIO) }
                }
                override fun onShowFileChooser(view: WebView, callback: ValueCallback<Array<Uri>>, params: FileChooserParams): Boolean {
                    files?.onReceiveValue(null)
                    files = callback
                    return try { pickFile.launch(params.createIntent()); true } catch (e: Exception) { files = null; false }
                }
            }
        }
        if (callRoom != null) web.setBackgroundColor(0xFF10261A.toInt())
        setContentView(FrameLayout(this).apply {
            if (callRoom != null) setBackgroundColor(0xFF10261A.toInt())
            addView(web)
            ViewCompat.setOnApplyWindowInsetsListener(this) { v, insets ->
                val i = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.ime() or WindowInsetsCompat.Type.displayCutout())
                v.setPadding(i.left, i.top, i.right, i.bottom)
                WindowInsetsCompat.CONSUMED
            }
        })
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() { if (inCall) moveTaskToBack(true) else finish() }
        })
        if (callRoom != null) CallState.busy = true
        web.loadUrl("${Api.BASE}/peerline/")
    }

    private var begun = false
    /** 画面の準備(ログインの確認)が終わってから、目的の操作をする */
    private fun begin() {
        if (begun) return
        begun = true
        val panel = intent.getStringExtra("settings")
        val room = callRoom?.let { JSONObject.quote(it) }
        val answer = intent.getBooleanExtra("answer", false)
        val action = when {
            panel != null -> "openSettings(${JSONObject.quote(panel)})"
            answer -> "openRoom($room), (call.phase === 'incoming' ? acceptCall() : 0)"
            else -> "openRoom($room), startCall()"
        }
        // 着信は、つないだ直後にサーバーから届き直すのを待つ
        val ready = if (answer) "state.me && call.phase === 'incoming'" else "state.me"
        if (callRoom != null) web.evaluateJavascript("(() => { const s = new CSSStyleSheet(); s.replaceSync(${JSONObject.quote(CALL_CSS)}); document.adoptedStyleSheets = [...document.adoptedStyleSheets, s] })()", null)
        web.evaluateJavascript("(() => { let n = 0; const t = setInterval(() => { if (typeof state !== 'undefined' && $ready) { clearInterval(t); document.querySelectorAll('.modal-overlay').forEach((x) => x.classList.add('hidden')); $action; } else if (++n > 60) clearInterval(t); }, 200); })()", null)
        lifecycleScope { watch(panel) }
    }

    /** 通話が終わった、または設定を閉じたら、アプリの画面に戻る */
    private suspend fun watch(panel: String?) {
        var started = false
        var waited = 0
        var idle = 0
        while (true) {
            delay(700)
            waited++
            val script = if (panel != null) "typeof state === 'undefined' || !state.me || document.querySelector('.modal-overlay:not(.hidden)') ? 'on' : 'idle'" // Eugenolの画面に移っている間は待つ
            else "typeof call !== 'undefined' && call.phase !== 'idle' ? call.phase : document.querySelector('.modal-overlay:not(.hidden)') ? 'ask' : 'idle'"
            val value = eval(script)
            if (value == "idle") idle++ else { started = true; idle = 0 }
            inCall = panel == null && value !in setOf("idle", "ask")
            if (started && idle >= 2 || panel == null && !started && waited > 22) {
                if (!started) toast("通話を始められませんでした")
                return finish()
            }
        }
    }

    private suspend fun eval(script: String): String = kotlinx.coroutines.suspendCancellableCoroutine { c ->
        web.evaluateJavascript(script) { v -> if (c.isActive) c.resumeWith(Result.success(v.trim('"'))) }
    }

    private fun lifecycleScope(block: suspend () -> Unit) {
        val job = Store.scope.launch { block() }
        lifecycle.addObserver(object : androidx.lifecycle.DefaultLifecycleObserver { override fun onDestroy(owner: androidx.lifecycle.LifecycleOwner) = job.cancel() })
    }

    override fun onDestroy() {
        if (this::web.isInitialized) {
            web.evaluateJavascript("typeof call !== 'undefined' && call.phase !== 'idle' && endCall('hangup')", null)
            web.postDelayed({ web.destroy() }, 600)
        }
        if (callRoom != null) CallState.busy = false
        stopService(Intent(this, CallService::class.java))
        // ログイン情報を、WebViewに残さない
        CookieManager.getInstance().apply { removeAllCookies(null); flush() }
        Store.reload()
        super.onDestroy()
    }

    companion object {
        /** 通話では、後ろのトークを隠して、通話の画面だけを全面に出す */
        private const val CALL_CSS = """
            html, body { background: #10261a !important; }
            body > :not(.modal-overlay) { visibility: hidden !important; }
            #call-modal, #call-modal.in-call { inset: 0 !important; height: auto !important; padding: 0 !important; background: transparent !important; border: 0 !important; box-shadow: none !important; align-items: center !important; justify-content: center !important; }
            #call-modal .call-box, #call-modal.in-call .call-box { flex-direction: column !important; justify-content: center !important; gap: 28px !important; width: 100% !important; max-width: 100% !important; height: 100% !important; max-height: none !important; padding: 24px !important; border: 0 !important; border-radius: 0 !important; background: transparent !important; box-shadow: none !important; color: #fff !important; }
            #call-modal .call-info { flex: 0 0 auto !important; width: 100% !important; text-align: center !important; }
            #call-modal #call-avatar { width: 128px !important; height: 128px !important; font-size: 52px !important; }
            #call-modal #call-name { margin: 0 0 6px !important; font-size: 26px !important; color: #fff !important; }
            #call-modal .call-status, #call-modal .call-safety { font-size: 14px !important; color: #cfe0d5 !important; }
            #call-modal .call-btn { height: 64px !important; min-width: 64px !important; border-radius: 32px !important; }
        """

        fun settings(context: Context, panel: String) = context.startActivity(Intent(context, WebActivity::class.java).putExtra("settings", panel))
        fun call(context: Context, roomId: String, answer: Boolean) = context.startActivity(Intent(context, WebActivity::class.java).putExtra("call", roomId).putExtra("answer", answer))
    }
}

/** 通話中であることを通知に出し、裏に回ってもマイクを使えるようにする */
class CallService : Service() {
    override fun onBind(intent: Intent?): IBinder? = null
    override fun onCreate() { super.onCreate(); running = true }
    override fun onDestroy() { running = false; super.onDestroy() }
    companion object { var running = false; private set }
    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val open = android.app.PendingIntent.getActivity(this, 2, Intent(this, WebActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP), android.app.PendingIntent.FLAG_IMMUTABLE)
        val n = NotificationCompat.Builder(this, Notify.CALLS).setSmallIcon(R.drawable.ic_mark).setContentTitle("通話中").setContentText("タップすると、通話の画面に戻ります").setOngoing(true).setContentIntent(open).build()
        try { ServiceCompat.startForeground(this, 77, n, if (android.os.Build.VERSION.SDK_INT >= 30) ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE else 0) } catch (e: Exception) { stopSelf() }
        return START_NOT_STICKY
    }
}

/** 着信。アプリを開いている間だけ受けられる(サーバーが、オンラインの相手にだけ発信できるようにしているため) */
@Composable
fun IncomingCallHost() {
    val c = Store.incoming ?: return
    val context = LocalContext.current
    val room = Store.rooms[c.roomId]
    LaunchedEffect(c.id) { delay(60_000); if (Store.incoming?.id == c.id) Store.incoming = null }
    DisposableEffect(c.id) {
        val ring = RingtoneManager.getRingtone(context, RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE))
        runCatching { ring?.apply { isLooping = true; play() } }
        onDispose { runCatching { ring?.stop() } }
    }
    androidx.activity.compose.BackHandler { }
    Column(Modifier.fillMaxSize().background(Color(0xFF10261A)).systemBarsPadding().padding(32.dp), horizontalAlignment = Alignment.CenterHorizontally) {
        Spacer(Modifier.weight(1f))
        if (c.group && room != null) RoomAvatar(room, 128.dp) else UserAvatar(c.from, 128.dp)
        Text(if (c.group) room?.name.orEmpty() else Store.name(c.from), Modifier.padding(top = 24.dp), color = Color.White, style = MaterialTheme.typography.headlineMedium)
        Text(if (c.group) "${Store.name(c.from)}さんが通話を始めました" else "音声通話の着信", Modifier.padding(top = 6.dp), color = Color.White.copy(alpha = 0.8f))
        Spacer(Modifier.weight(2f))
        Row(Modifier.fillMaxWidth().padding(bottom = 40.dp), Arrangement.SpaceEvenly) {
            CallButton(if (c.group) "閉じる" else "拒否", Icons.Rounded.CallEnd, Color(0xFFD93A30)) { context.run { Store.declineCall(c) } }
            CallButton(if (c.group) "参加" else "応答", Icons.Rounded.Call, Color(0xFF12A150)) { Store.incoming = null; Audio.pause(); WebActivity.call(context, c.roomId, answer = !c.group) }
        }
    }
}

@Composable
private fun CallButton(label: String, icon: ImageVector, color: Color, onClick: () -> Unit) {
    Column(Modifier.clip(RoundedCornerShape(24.dp)).clickable(role = Role.Button, onClick = onClick).padding(16.dp), horizontalAlignment = Alignment.CenterHorizontally) {
        Icon(icon, null, Modifier.size(76.dp).clip(CircleShape).background(color).padding(21.dp), Color.White)
        Text(label, Modifier.padding(top = 10.dp), color = Color.White)
    }
}

/**
 * トークに送られたHTMLを開く。別のプロセスで、ログイン情報を持たないWebViewを使う。
 * アプリの一覧に別の画面として残るので、トークに戻っても、続きから使える。
 */
class PageActivity : ComponentActivity() {
    private lateinit var web: WebView

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        val id = intent.getStringExtra("id").orEmpty().filter { it.isLetterOrDigit() || it == '-' || it == '_' }
        val name = intent.getStringExtra("name").orEmpty()
        val file = File(cacheDir, "shared/$id").listFiles()?.firstOrNull { it.name != "download.tmp" }
        if (id.isEmpty() || file == null) { Toast.makeText(this, "ファイルを開き直してください", Toast.LENGTH_SHORT).show(); return finishAndRemoveTask() }
        describe(name, null)
        // ファイルごとに別のサイトとして扱う(実在しない名前なので、外には出ていかない)
        val host = id.lowercase().map { if (it.isLetterOrDigit()) it else '0' }.joinToString("").take(50) + ".page.invalid"
        val home = "https://$host/"
        web = WebView(this).apply {
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.allowFileAccess = false
            settings.allowContentAccess = false
            settings.setSupportZoom(true)
            settings.builtInZoomControls = true
            settings.displayZoomControls = false
            settings.useWideViewPort = true
            settings.loadWithOverviewMode = true
            CookieManager.getInstance().setAcceptThirdPartyCookies(this, false)
            webViewClient = object : WebViewClient() {
                override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? {
                    if (request.url.host != host) return null
                    // 文字コードは、HTMLの中の指定に従う
                    return if (request.url.path == "/") WebResourceResponse("text/html", null, file.inputStream()) else WebResourceResponse("text/plain", "utf-8", 404, "Not Found", emptyMap(), ByteArray(0).inputStream())
                }
                override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                    if (!request.isForMainFrame || request.url.host == host) return false
                    // 押したリンクだけを、ブラウザで開く。勝手な移動はさせない
                    if (request.hasGesture() && request.url.scheme in setOf("http", "https")) runCatching { startActivity(Intent(Intent.ACTION_VIEW, request.url).addCategory(Intent.CATEGORY_BROWSABLE)) }
                    return true
                }
            }
            webChromeClient = object : WebChromeClient() {
                override fun onReceivedTitle(view: WebView, title: String?) { if (!title.isNullOrBlank() && !title.startsWith(host)) describe(title, null) }
                override fun onReceivedIcon(view: WebView, icon: Bitmap?) { describe(view.title?.takeIf { it.isNotBlank() } ?: name, icon) }
                override fun onPermissionRequest(request: PermissionRequest) = request.deny()
            }
        }
        setContentView(FrameLayout(this).apply {
            setBackgroundColor(android.graphics.Color.WHITE)
            addView(web)
            ViewCompat.setOnApplyWindowInsetsListener(this) { v, insets ->
                val i = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.ime() or WindowInsetsCompat.Type.displayCutout())
                v.setPadding(i.left, i.top, i.right, i.bottom)
                WindowInsetsCompat.CONSUMED
            }
        })
        androidx.core.view.WindowCompat.getInsetsController(window, web).isAppearanceLightStatusBars = true
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            // 戻ると、閉じずにトークへ戻る
            override fun handleOnBackPressed() { if (web.canGoBack()) web.goBack() else moveTaskToBack(true) }
        })
        web.loadUrl(home)
    }

    /** アプリの一覧に出る名前とアイコン */
    @Suppress("DEPRECATION")
    private fun describe(title: String, icon: Bitmap?) = setTaskDescription(ActivityManager.TaskDescription(title.take(60), icon))

    override fun onDestroy() {
        if (this::web.isInitialized) web.destroy()
        super.onDestroy()
    }

    companion object {
        suspend fun open(context: Context, f: FileInfo) {
            Media.fetch(context, f)
            context.startActivity(Intent(context, PageActivity::class.java).setData(Uri.parse("peerline-page:${f.id}")).putExtra("id", f.id).putExtra("name", f.name).addFlags(Intent.FLAG_ACTIVITY_NEW_DOCUMENT))
        }
    }
}
