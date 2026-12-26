package com.rec877.peerline

import android.Manifest
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutHorizontally
import androidx.compose.animation.slideOutVertically
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveableStateHolder
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.core.content.IntentCompat
import kotlinx.coroutines.delay

sealed class Screen(val key: String) {
    data object Home : Screen("home")
    data class Chat(val roomId: String) : Screen("chat:$roomId")
    data class RoomInfo(val roomId: String) : Screen("info:$roomId")
    /** members があれば、そのグループへの追加 */
    data class PickMembers(val roomId: String?) : Screen("pick:$roomId")
    data class Forward(val msg: Msg) : Screen("forward:${msg.id}")
    data class Settings(val page: String) : Screen("settings:$page")
    data object Share : Screen("share")
}

/** 画面の移動。戻るときは、来た順にたどる */
object Nav {
    val stack = mutableStateListOf<Screen>(Screen.Home)
    var forward = true
        private set
    /** 共有で受け取ったもの。送り先を選ぶまで持っておく */
    var sharedText: String? = null
    var sharedFiles: List<Attachment> = emptyList()
    /** 開いたトークの入力欄に入れる添付 */
    var attachTo: Pair<String, List<Attachment>>? = null
    var viewer by mutableStateOf<ViewerRequest?>(null)

    fun open(s: Screen) { if (stack.last() != s) { forward = true; stack += s } }
    fun back() { if (stack.size > 1) { forward = false; stack.removeAt(stack.lastIndex) } }
    fun home() { forward = false; while (stack.size > 1) stack.removeAt(stack.lastIndex) }
    /** トークを開く。戻ると一覧に戻る */
    fun chat(roomId: String) {
        val s = Screen.Chat(roomId)
        if (stack.last() == s) return
        forward = true
        stack += s
        while (stack.size > 2) stack.removeAt(1)
    }
}

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        ThemeChoice.value = Store.prefs.getString("theme", "system") ?: "system"
        SeasonChoice.load()
        if (savedInstanceState == null) handle(intent)
        setContent {
            val dark = ThemeChoice.dark()
            val black = Nav.viewer != null || Store.incoming != null // 黒い全画面の上では、時計などを白くする
            val head = SeasonChoice.active != null && Store.session == Session.ACTIVE && Nav.stack.last() == Screen.Home // 季節のテーマの見出しは、いつも濃い色
            LaunchedEffect(dark, black, head) {
                val bars = SystemBarStyle.auto(android.graphics.Color.TRANSPARENT, android.graphics.Color.TRANSPARENT) { dark || black || head }
                enableEdgeToEdge(bars, bars)
            }
            LaunchedEffect(Unit) { SeasonChoice.watch() }
            PeerTheme { Surface(Modifier.fillMaxSize(), color = MaterialTheme.colorScheme.surface) { Root() } }
        }
    }

    override fun onNewIntent(intent: Intent) { super.onNewIntent(intent); setIntent(intent); handle(intent) }

    private fun handle(intent: Intent) {
        intent.getStringExtra("room")?.let { id -> pendingRoom = id; return }
        if (intent.action != Intent.ACTION_SEND && intent.action != Intent.ACTION_SEND_MULTIPLE) return
        val uris = if (intent.action == Intent.ACTION_SEND) listOfNotNull(IntentCompat.getParcelableExtra(intent, Intent.EXTRA_STREAM, Uri::class.java))
        else IntentCompat.getParcelableArrayListExtra(intent, Intent.EXTRA_STREAM, Uri::class.java).orEmpty()
        // ほかのアプリの指示で、このアプリ自身の保存領域(ログイン情報など)を送ってしまわないようにする
        val safe = uris.filter { it.scheme == "content" && it.authority?.startsWith(packageName) != true }
        Nav.sharedFiles = safe.take(20).mapNotNull { Media.attachment(this, it) }
        Nav.sharedText = intent.getStringExtra(Intent.EXTRA_TEXT)?.take(4000)
        if (Nav.sharedFiles.isEmpty() && Nav.sharedText.isNullOrBlank()) return
        Nav.home()
        Nav.open(Screen.Share)
    }

    companion object { var pendingRoom by mutableStateOf<String?>(null) }
}

@Composable
private fun Root() {
    val session = Store.session
    AnimatedContent(session, transitionSpec = { fadeIn(tween(200)) togetherWith fadeOut(tween(120)) }, label = "session") { s ->
        when (s) {
            Session.LOADING -> Box(Modifier.fillMaxSize(), Alignment.Center) {
                CircularProgressIndicator()
                if (!Store.connected) {
                    var slow by remember { mutableStateOf(false) }
                    LaunchedEffect(Unit) { delay(5000); slow = true }
                    if (slow) Text("接続しています…", Modifier.padding(top = 90.dp), color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
            }
            Session.LOGGED_OUT -> { LaunchedEffect(Unit) { Nav.home(); Nav.viewer = null }; LoginScreen() }
            Session.ACTIVE -> Active()
        }
    }
    ConfirmHost()
}

@Composable
private fun Active() {
    val holder = rememberSaveableStateHolder()
    val askNotify = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) {}
    LaunchedEffect(Unit) { if (Build.VERSION.SDK_INT >= 33) askNotify.launch(Manifest.permission.POST_NOTIFICATIONS) }

    val wanted = MainActivity.pendingRoom
    val known = wanted != null && Store.rooms.containsKey(wanted)
    LaunchedEffect(wanted, known) { if (known) { Nav.viewer = null; Nav.chat(wanted!!); MainActivity.pendingRoom = null } }

    BackHandler(Nav.stack.size > 1) { Nav.back() }
    Box(Modifier.fillMaxSize()) {
        AnimatedContent(Nav.stack.last(), contentKey = { it.key }, label = "screen", transitionSpec = {
            val dir = if (Nav.forward) 1 else -1
            (slideInHorizontally(tween(260)) { it * dir / if (dir > 0) 1 else 4 } + fadeIn(tween(200))) togetherWith (slideOutHorizontally(tween(260)) { -it * dir / if (dir > 0) 4 else 1 } + fadeOut(tween(200)))
        }) { screen ->
            Surface(Modifier.fillMaxSize()) {
                holder.SaveableStateProvider(screen.key) {
                    when (screen) {
                        Screen.Home -> HomeScreen()
                        is Screen.Chat -> ChatScreen(screen.roomId)
                        is Screen.RoomInfo -> RoomInfoScreen(screen.roomId)
                        is Screen.PickMembers -> PickMembersScreen(screen.roomId)
                        is Screen.Forward -> ForwardScreen(screen.msg)
                        is Screen.Settings -> SettingsPage(screen.page)
                        Screen.Share -> ShareScreen()
                    }
                }
            }
        }
        ViewerHost()
        BannerHost(Modifier.align(Alignment.TopCenter))
        NewYearOverlay()
        IncomingCallHost()
    }
    Notices()
}

/** アプリを使っている間に、ほかのトークへ届いた新着 */
@Composable
private fun BannerHost(modifier: Modifier) {
    val current = Store.banner
    var last by remember { mutableStateOf(current) }
    if (current != null) last = current
    LaunchedEffect(current) { if (current != null) { delay(4500); if (Store.banner === current) Store.banner = null } }
    AnimatedVisibility(current != null, modifier, enter = slideInVertically { -it } + fadeIn(), exit = slideOutVertically { -it } + fadeOut()) {
        val b = last ?: return@AnimatedVisibility
        Surface(Modifier.statusBarsPadding().padding(10.dp).fillMaxWidth(), RoundedCornerShape(18.dp), color = MaterialTheme.colorScheme.surfaceContainerHigh, shadowElevation = 6.dp) {
            Row(Modifier.clickable { Store.banner = null; Nav.viewer = null; Nav.chat(b.roomId) }.padding(12.dp), verticalAlignment = Alignment.CenterVertically) {
                UserAvatar(b.sender, 40.dp)
                Column(Modifier.padding(start = 12.dp)) {
                    Text(b.title, fontWeight = FontWeight.Medium, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    Text(b.body, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
            }
        }
    }
}

/** 本人に必ず伝えるお知らせ(Web版と同じもの) */
@Composable
private fun Notices() {
    val me = Store.me ?: return
    val context = LocalContext.current
    val key = "privacy-notice-v2:${me.username}"
    var seen by remember(key) { mutableStateOf(Store.prefs.getBoolean(key, false)) }
    when {
        me.recoveryApproved -> AlertDialog({}, title = { Text("アカウントの再設定") },
            text = { Text("あなたのアカウントについて、IDまたはパスワードの再設定が申請され、管理者が承認しました。\n\n心当たりがなければ、すぐに取り消してください。そのままにすると、申請した人がログインできるようになります。") },
            confirmButton = { TextButton({ context.run("取り消しました") { Store.cancelRecovery() } }) { Text("取り消す") } },
            dismissButton = { TextButton({ Store.dismissRecovery() }) { Text("自分で申請した") } })
        me.standing.unseen > 0 -> AlertDialog({}, title = { Text("アカウントへの措置") },
            text = { Text(me.standing.active.take(3).joinToString("\n\n") { "${penaltyText(it)}\n理由: ${it.reason}" }) },
            confirmButton = { TextButton({ context.run { Store.seenPenalties() } }) { Text("確認しました") } })
        !seen && !me.denyView -> {
            val close = { Store.prefs.edit().putBoolean(key, true).apply(); seen = true }
            AlertDialog({ close() }, title = { Text("お知らせ") }, text = { Text("管理者は、トークの内容を閲覧できます。設定の「プライバシー」で拒否できます。") },
                confirmButton = { TextButton({ close() }) { Text("OK") } },
                dismissButton = { TextButton({ close(); Nav.open(Screen.Settings("privacy")) }) { Text("設定を開く") } })
        }
    }
}

fun penaltyText(p: Penalty) = (if (p.kind == "suspend") "アカウント停止" else "警告 ${p.points}ポイント") + (p.expiresAt?.let { "（${fullTime(it)}まで）" } ?: "（無期限）")
