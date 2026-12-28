package com.rec877.peerline

import androidx.compose.material.icons.rounded.SystemUpdate
import android.content.Intent
import android.provider.Settings as SystemSettings
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.Logout
import androidx.compose.material.icons.rounded.AdminPanelSettings
import androidx.compose.material.icons.rounded.DarkMode
import androidx.compose.material.icons.rounded.Key
import androidx.compose.material.icons.rounded.Link
import androidx.compose.material.icons.rounded.Lock
import androidx.compose.material.icons.rounded.Notifications
import androidx.compose.material.icons.rounded.PersonAdd
import androidx.compose.material.icons.rounded.PhotoCamera
import androidx.compose.material.icons.rounded.Shield
import androidx.compose.material.icons.rounded.SwitchAccount
import androidx.compose.material3.Badge
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp

private val levels = mapOf("good" to "問題ありません", "limited" to "一部の機能が制限されています", "very_limited" to "多くの機能が制限されています", "at_risk" to "停止される恐れがあります", "suspended" to "停止されています")
private val themes = listOf("system" to "端末の設定に合わせる", "light" to "ライト", "dark" to "ダーク")

@Composable
fun SettingsTab() {
    val me = Store.me ?: return
    val context = LocalContext.current
    Column(Modifier.fillMaxSize()) { TabTitle("設定"); Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState())) {
        Box(Modifier.padding(top = 12.dp))
        Surface({ Nav.open(Screen.Settings("profile")) }, Modifier.fillMaxWidth().padding(horizontal = 16.dp), shape = RoundedCornerShape(22.dp), color = MaterialTheme.colorScheme.surfaceContainer) {
            Row(Modifier.padding(16.dp), verticalAlignment = Alignment.CenterVertically) {
                Hatted { UserAvatar(me.username, 60.dp) }
                Column(Modifier.padding(start = 16.dp)) {
                    NameText(me.username, me.name, MaterialTheme.typography.titleLarge, inList = true)
                    Text("ID: ${me.username}", color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
            }
        }
        Box(Modifier.padding(top = 10.dp))
        Line("通知とサウンド", icon = Icons.Rounded.Notifications, onClick = { Nav.open(Screen.Settings("notify")) })
        Line("テーマ", detail = themes.first { it.first == ThemeChoice.value }.second + (SeasonChoice.active?.let { "・${it.label}" } ?: ""), icon = Icons.Rounded.DarkMode, onClick = { Nav.open(Screen.Settings("theme")) })
        Line("プライバシーとブロック", icon = Icons.Rounded.Lock, onClick = { Nav.open(Screen.Settings("privacy")) })
        Line("パスワードと2段階認証", icon = Icons.Rounded.Key, onClick = { Nav.open(Screen.Settings("security")) })
        Line("アカウントのステータス", detail = levels[me.standing.level], icon = Icons.Rounded.Shield, onClick = { Nav.open(Screen.Settings("standing")) })
        Line("Eugenol連携", detail = if (me.eugenol) "連携済み" else "大きいファイルを送れるようになります", icon = Icons.Rounded.Link, onClick = { WebActivity.settings(context, "eugenol") })
        if (me.canInvite) Line("招待コード", detail = "新しく登録する人に渡すコードを発行します", icon = Icons.Rounded.PersonAdd, onClick = { WebActivity.settings(context, "invite") })
        if (me.admin) Line("管理者メニュー", detail = if (me.adminTodo > 0) "対応待ちが${me.adminTodo}件あります" else null, icon = Icons.Rounded.AdminPanelSettings, onClick = { WebActivity.settings(context, "admin") }) { if (me.adminTodo > 0) Badge { Text("${me.adminTodo}") } }
        Line("アプリの更新", detail = updateText(), icon = Icons.Rounded.SystemUpdate, onClick = { Nav.open(Screen.Settings("update")) }) { if (Updater.state is UpdateState.Ready) Badge() }
        Line("アカウントの切り替え", icon = Icons.Rounded.SwitchAccount, onClick = { Nav.open(Screen.Settings("accounts")) })
        Line("ログアウト", icon = Icons.AutoMirrored.Rounded.Logout, tint = MaterialTheme.colorScheme.error, titleColor = MaterialTheme.colorScheme.error, onClick = {
            Dialogs.ask("ログアウトしますか？", "この端末に通知が届かなくなります。トークはサーバーに残ります。", "ログアウト", true) { context.run { Store.logout() } }
        })
        Text("PeerLINE for Android ${BuildConfig.VERSION_NAME}" + if (Store.serverVersion.isNotEmpty()) "（サーバー ${Store.serverVersion}）" else "", Modifier.padding(20.dp), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
    } }
}

@Composable
private fun Body(title: String, content: @Composable ColumnScope.() -> Unit) = Page(title, { Nav.back() }) { pad ->
    Column(Modifier.padding(pad).fillMaxSize().imePadding().verticalScroll(rememberScrollState())) { content(); Box(Modifier.padding(bottom = 32.dp)) }
}

@Composable
private fun Note(text: String) = Text(text, Modifier.padding(horizontal = 20.dp, vertical = 8.dp), style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)

@Composable
fun SettingsPage(page: String) = when (page) {
    "profile" -> ProfilePage()
    "notify" -> NotifyPage()
    "theme" -> Body("テーマ") {
        themes.forEach { (value, label) ->
            val choose = { ThemeChoice.value = value; Store.prefs.edit().putString("theme", value).apply() }
            Line(label, onClick = choose) { RadioButton(ThemeChoice.value == value, choose) }
        }
        SectionTitle("季節のテーマ")
        val used = SeasonChoice.usable
        listOf("auto" to "自動（期間中のテーマ）", "off" to "なし").forEach { (value, label) ->
            Line(label, onClick = { SeasonChoice.choose(value) }) { RadioButton(used == value, { SeasonChoice.choose(value) }) }
        }
        Season.entries.forEach { s ->
            if (SeasonChoice.unlocked(s)) Line("${s.icon} ${s.label}", onClick = { SeasonChoice.choose(s.key) }) { RadioButton(used == s.key, { SeasonChoice.choose(s.key) }) }
            else Line("🔒 ${s.label}", detail = "${s.period}に開くと使えるようになります", titleColor = MaterialTheme.colorScheme.onSurfaceVariant)
        }
    }
    "privacy" -> PrivacyPage()
    "security" -> SecurityPage()
    "standing" -> StandingPage()
    "update" -> Body("アプリの更新") { UpdatePage() }
    else -> AccountsPage()
}

@Composable
private fun ProfilePage() = Body("プロフィール") {
    val me = Store.me ?: return@Body
    val context = LocalContext.current
    var name by remember { mutableStateOf(me.name) }
    var busy by remember { mutableStateOf(false) }
    val pick = rememberLauncherForActivityResult(ActivityResultContracts.PickVisualMedia()) { uri -> if (uri != null) { busy = true; context.run("アイコンを変更しました") { try { Store.setIcon(uri) } finally { busy = false } } } }
    Column(Modifier.fillMaxWidth().padding(24.dp), horizontalAlignment = Alignment.CenterHorizontally) {
        val change = { pick.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly)) }
        Box {
            UserAvatar(me.username, 112.dp, Modifier.clip(CircleShape).clickable(!busy, onClickLabel = "アイコンを変更", onClick = change))
            Box(Modifier.align(Alignment.BottomEnd).size(34.dp).clip(CircleShape).background(MaterialTheme.colorScheme.primary), Alignment.Center) {
                if (busy) CircularProgressIndicator(Modifier.size(20.dp), MaterialTheme.colorScheme.onPrimary, 2.dp) else Icon(Icons.Rounded.PhotoCamera, null, Modifier.size(20.dp), MaterialTheme.colorScheme.onPrimary)
            }
        }
        if (busy) Text("画像を確認しています…", Modifier.padding(top = 8.dp), color = MaterialTheme.colorScheme.onSurfaceVariant)
        if (me.avatar != null) TextButton({ context.run("初期アイコンに戻しました") { Store.setIcon(null) } }, enabled = !busy) { Text("初期アイコンに戻す") }
        OutlinedTextField(name, { name = it.take(20) }, Modifier.fillMaxWidth().padding(top = 16.dp), label = { Text("名前") }, singleLine = true, supportingText = { Text("空にすると、IDが名前になります") })
        Button({ context.run("名前を変更しました") { Store.rename(name); name = Store.me?.name.orEmpty() } }, Modifier.fillMaxWidth().padding(top = 8.dp), enabled = name != me.name) { Text("保存") }
        Line("ID", Modifier.padding(top = 16.dp), detail = "${me.username}（友だちに教えると、追加してもらえます）", onClick = { context.copy(me.username) }) { Text("コピー", color = MaterialTheme.colorScheme.primary) }
        if (me.xmasBadge) Line("クリスマス限定バッジ2026を非表示", detail = "オフにすると、友だちリストやプロフィールで名前の横に表示されます（トーク画面には出ません）", onClick = { context.run { Store.setXmasBadgeHidden(!me.xmasBadgeHidden) } }) { Switch(me.xmasBadgeHidden, { context.run { Store.setXmasBadgeHidden(it) } }) }
        if (me.admin) Line("認証マークを自分にだけ表示", onClick = { context.run { Store.setBadgePrivate(!me.badgePrivate) } }) { Switch(me.badgePrivate, { context.run { Store.setBadgePrivate(it) } }) }
    }
}

@Composable
private fun NotifyPage() = Body("通知とサウンド") {
    val context = LocalContext.current
    Line("通知の設定を開く", detail = "音・振動・ポップアップを、端末の設定で変えられます", onClick = { context.startActivity(Intent(SystemSettings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(SystemSettings.EXTRA_APP_PACKAGE, context.packageName)) })
    SectionTitle("アプリを開いているとき")
    listOf("sound-receive" to "受信音", "sound-send" to "送信音").forEach { (key, label) ->
        var on by remember { mutableStateOf(Store.prefs.getBoolean(key, true)) }
        val set = { v: Boolean -> on = v; Store.prefs.edit().putBoolean(key, v).apply() }
        Line(label, onClick = { set(!on) }) { Switch(on, set) }
    }
    Note("トークごとに通知を止めるには、トーク一覧で長押しして「通知をオフにする」を選びます。")
}

@Composable
private fun PrivacyPage() = Body("プライバシーとブロック") {
    val me = Store.me ?: return@Body
    val context = LocalContext.current
    Line("参加者以外によるチャットの閲覧を拒否する", detail = "オフの間は、管理者があなたのトークの内容を閲覧できます。オンにすると、個人トークの全体と、グループでのあなたの発言が、過去の分も含めて見られなくなります", onClick = { context.run { Store.setDenyView(!me.denyView) } }) { Switch(me.denyView, { context.run { Store.setDenyView(it) } }) }
    Note("通話中の音声は、この設定にかかわらず、安全のため一定間隔で自動チェックされます（外部サービスGroqに送信）。問題がないと判断された音声は、すぐに破棄されます。問題があると判断された場合に限り、音声が運営チームに送信されます。")
    SectionTitle("ブロック中のユーザー")
    if (Store.blocks.isEmpty()) Note("ブロックしている人はいません。")
    Store.blocks.forEach { u -> UserLine(u, detail = "ID: $u") { TextButton({ askBlock(context, u, false) }) { Text("解除") } } }
}

@Composable
private fun SecurityPage() = Body("パスワードと2段階認証") {
    val context = LocalContext.current
    var current by remember { mutableStateOf("") }
    var next by remember { mutableStateOf("") }
    Line("2段階認証", detail = "認証アプリの登録や、バックアップコードの発行", onClick = { WebActivity.settings(context, "security") })
    SectionTitle("パスワードの変更")
    Column(Modifier.padding(horizontal = 20.dp)) {
        val keys = KeyboardOptions(keyboardType = KeyboardType.Password)
        OutlinedTextField(current, { current = it }, Modifier.fillMaxWidth(), label = { Text("今のパスワード") }, singleLine = true, visualTransformation = PasswordVisualTransformation(), keyboardOptions = keys)
        OutlinedTextField(next, { next = it }, Modifier.fillMaxWidth().padding(top = 8.dp), label = { Text("新しいパスワード（8文字以上）") }, singleLine = true, visualTransformation = PasswordVisualTransformation(), keyboardOptions = keys)
        Button({ context.run("変更しました。ほかの端末はログアウトされます") { Store.changePassword(current, next); current = ""; next = "" } }, Modifier.fillMaxWidth().padding(top = 14.dp), enabled = current.isNotEmpty() && next.length >= 8) { Text("変更する") }
    }
}

@Composable
private fun StandingPage() = Body("アカウントのステータス") {
    val s = Store.me?.standing ?: return@Body
    val context = LocalContext.current
    Text(levels[s.level].orEmpty(), Modifier.padding(horizontal = 20.dp, vertical = 12.dp), style = MaterialTheme.typography.headlineSmall, color = if (s.level == "good") MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.error)
    val names = mapOf("stickerRegister" to "スタンプの登録", "attach" to "ファイル・画像の送信", "createRoom" to "友だち追加・グループ作成・メンバー追加", "sticker" to "スタンプの送信")
    if (s.restrictions.isNotEmpty()) Note("使えない機能: " + s.restrictions.joinToString("、") { names[it] ?: it })
    SectionTitle("有効な措置")
    if (s.active.isEmpty()) Note("現在有効な措置はありません。")
    s.active.forEach { Line(penaltyText(it), detail = it.reason) }
    OutlinedButton({ WebActivity.settings(context, "standing") }, Modifier.padding(20.dp)) { Text("過去の措置も見る") }
}

@Composable
private fun AccountsPage() = Body("アカウントの切り替え") {
    val context = LocalContext.current
    var list by remember { mutableStateOf<List<Account>?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    var adding by remember { mutableStateOf(false) }
    LaunchedEffect(Unit) { try { list = Store.accounts() } catch (e: Exception) { if (e is kotlinx.coroutines.CancellationException) throw e; error = e.userText() } }
    error?.let { Note(it) }
    list?.forEach { a ->
        Row(Modifier.fillMaxWidth().clickable(!a.current) { context.run("${a.name}に切り替えました") { Store.switchAccount(a.username); Nav.home() } }.padding(horizontal = 16.dp, vertical = 10.dp), verticalAlignment = Alignment.CenterVertically) {
            Avatar(a.avatar, a.name, 46.dp, seed = a.username)
            Column(Modifier.weight(1f).padding(horizontal = 14.dp)) { Text(a.name, style = MaterialTheme.typography.bodyLarge); Text("ID: ${a.username}", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant) }
            if (a.current) Text("使用中", color = MaterialTheme.colorScheme.primary)
        }
    }
    Note("通知は、使用中のアカウントの分だけ届きます。")
    if (adding) Box(Modifier.padding(20.dp)) { LoginForm(false) { Nav.home() } } else OutlinedButton({ adding = true }, Modifier.padding(horizontal = 20.dp)) { Text("別のアカウントを追加") }
}
