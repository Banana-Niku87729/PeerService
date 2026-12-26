package com.rec877.peerline

import androidx.compose.foundation.layout.height
import android.content.Context
import android.widget.Toast
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.ArrowBack
import androidx.compose.material.icons.rounded.Group
import androidx.compose.material.icons.rounded.Verified
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil3.compose.AsyncImage
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.ZonedDateTime
import java.time.format.DateTimeFormatter
import java.time.temporal.ChronoUnit
import java.util.Locale

// ===== 色 =====
@Immutable
data class ChatColors(val background: Color, val mine: Color, val onMine: Color, val theirs: Color, val onTheirs: Color, val link: Color, val subtle: Color, val chip: Color, val online: Color)

private val LightChat = ChatColors(Color(0xFFEFF3F0), Color(0xFFB4F0C5), Color(0xFF08210F), Color.White, Color(0xFF191C1A), Color(0xFF0B57D0), Color(0xFF5C655F), Color(0xFFDDE5DF), Color(0xFF12B457))
private val DarkChat = ChatColors(Color(0xFF0C0F0D), Color(0xFF0E5C30), Color(0xFFE9F8EE), Color(0xFF242A26), Color(0xFFE2E6E3), Color(0xFF9CC4FF), Color(0xFF9BA59F), Color(0xFF1E2420), Color(0xFF3CD47E))

private val Light = lightColorScheme(
    primary = Color(0xFF067A3B), onPrimary = Color.White, primaryContainer = Color(0xFFB4F0C5), onPrimaryContainer = Color(0xFF08210F),
    secondary = Color(0xFF4F6355), secondaryContainer = Color(0xFFD5EADB), onSecondaryContainer = Color(0xFF0D1F14),
    background = Color.White, surface = Color.White, onSurface = Color(0xFF191C1A), onSurfaceVariant = Color(0xFF5C655F), surfaceVariant = Color(0xFFEEF2EF),
    surfaceContainerLowest = Color.White, surfaceContainerLow = Color(0xFFF7F9F7), surfaceContainer = Color(0xFFF3F6F4), surfaceContainerHigh = Color(0xFFEDF1EE), surfaceContainerHighest = Color(0xFFE7ECE8),
    outline = Color(0xFF8A948D), outlineVariant = Color(0xFFDCE2DE), error = Color(0xFFC0281F),
)
private val Dark = darkColorScheme(
    primary = Color(0xFF55D88C), onPrimary = Color(0xFF00391A), primaryContainer = Color(0xFF0E5C30), onPrimaryContainer = Color(0xFFD9F9E3),
    secondary = Color(0xFFB4CCBB), secondaryContainer = Color(0xFF2B3A30), onSecondaryContainer = Color(0xFFD5EADB),
    background = Color(0xFF111412), surface = Color(0xFF111412), onSurface = Color(0xFFE2E6E3), onSurfaceVariant = Color(0xFF9BA59F), surfaceVariant = Color(0xFF242A26),
    surfaceContainerLowest = Color(0xFF0C0F0D), surfaceContainerLow = Color(0xFF171B18), surfaceContainer = Color(0xFF1A1F1C), surfaceContainerHigh = Color(0xFF242A26), surfaceContainerHighest = Color(0xFF2E3531),
    outline = Color(0xFF7D8780), outlineVariant = Color(0xFF2E3531), error = Color(0xFFFFB4AB),
)
val LocalChat = staticCompositionLocalOf { LightChat }

object ThemeChoice {
    var value by mutableStateOf("system")
    @Composable fun dark() = when (value) { "dark" -> true; "light" -> false; else -> isSystemInDarkTheme() }
}

@Composable
fun PeerTheme(content: @Composable () -> Unit) {
    val dark = ThemeChoice.dark()
    CompositionLocalProvider(LocalChat provides if (dark) DarkChat else LightChat) {
        MaterialTheme(colorScheme = if (dark) Dark else Light, content = content)
    }
}

// ===== 時刻 =====
private val zone: ZoneId get() = ZoneId.systemDefault()
private fun fmt(pattern: String) = DateTimeFormatter.ofPattern(pattern, Locale.JAPAN)
private val clock = fmt("H:mm")
private val monthDay = fmt("M月d日")
private val monthDayWeek = fmt("M月d日(E)")
private val yearDay = fmt("yyyy年M月d日")
fun at(ts: Long): ZonedDateTime = Instant.ofEpochMilli(ts).atZone(zone)
fun timeText(ts: Long): String = at(ts).format(clock)
fun dayText(ts: Long): String {
    val d = at(ts).toLocalDate()
    val today = LocalDate.now()
    return when {
        d == today -> "今日"
        d == today.minusDays(1) -> "昨日"
        d.year == today.year -> d.format(monthDayWeek)
        else -> d.format(yearDay)
    }
}
/** トーク一覧に出す、短い日時 */
fun listTime(ts: Long): String {
    val d = at(ts).toLocalDate()
    val today = LocalDate.now()
    return when {
        d == today -> timeText(ts)
        d == today.minusDays(1) -> "昨日"
        d.year == today.year -> "${d.monthValue}/${d.dayOfMonth}"
        else -> "${d.year}/${d.monthValue}/${d.dayOfMonth}"
    }
}
fun fullTime(ts: Long): String = at(ts).let { it.format(if (it.year == LocalDate.now().year) monthDay else yearDay) + " " + it.format(clock) }
fun presenceText(user: String): String {
    if (user == Store.bot) return "公式アカウント"
    val p = Store.presence[user]
    if (p?.online == true) return "オンライン"
    val ts = p?.lastSeen ?: return "オフライン"
    val min = ChronoUnit.MINUTES.between(at(ts), ZonedDateTime.now())
    return "最終オンライン: " + when {
        min < 1 -> "たった今"
        min < 60 -> "${min}分前"
        at(ts).toLocalDate() == LocalDate.now() -> timeText(ts)
        else -> fullTime(ts)
    }
}

// ===== 部品 =====
private val avatarColors = listOf(0xFF3F7DD9, 0xFFB45309, 0xFF7C4DDB, 0xFFC2416B, 0xFF0E7C86, 0xFF5B7A1F, 0xFFA14FB5, 0xFF4E6A8F).map { Color(it) }

@Composable
fun Avatar(url: String?, label: String, size: Dp, modifier: Modifier = Modifier, group: Boolean = false, online: Boolean? = null, seed: String = label) {
    Box(modifier.size(size)) {
        Box(Modifier.fillMaxSize().clip(CircleShape).background(avatarColors[(seed.hashCode() and 0x7fffffff) % avatarColors.size]), Alignment.Center) {
            if (group) Icon(Icons.Rounded.Group, null, Modifier.size(size * 0.55f), Color.White)
            else Text(label.ifEmpty { "?" }.let { it.substring(0, it.offsetByCodePoints(0, 1)) }.uppercase(), color = Color.White, fontSize = (size.value * 0.42f).sp, fontWeight = FontWeight.Medium)
            if (url != null) AsyncImage(if (url.startsWith("/")) Api.BASE + url else url, null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
        }
        if (online == true) Box(Modifier.align(Alignment.BottomEnd).size(size * 0.3f).clip(CircleShape).background(MaterialTheme.colorScheme.surface).padding(2.dp).clip(CircleShape).background(LocalChat.current.online))
    }
}

@Composable
fun UserAvatar(user: String, size: Dp, modifier: Modifier = Modifier, dot: Boolean = false) =
    Avatar(Store.avatars[user], Store.name(user), size, modifier, online = if (dot) Store.isOnline(user) else null, seed = user)

@Composable
fun RoomAvatar(room: Room, size: Dp, modifier: Modifier = Modifier) =
    if (room.isGroup) Avatar(room.icon, room.name.orEmpty(), size, modifier, group = true, seed = room.id) else UserAvatar(Store.peer(room), size, modifier, dot = true)

/** 名前と、その人のバッジ。inList: 友だちリストやプロフィールなど、トーク画面の外(記念のバッジも付ける) */
@Composable
fun NameText(user: String?, text: String, style: TextStyle, modifier: Modifier = Modifier, color: Color = Color.Unspecified, inList: Boolean = false) {
    Row(modifier, verticalAlignment = Alignment.CenterVertically) {
        Text(text, Modifier.weight(1f, fill = false), style = style, color = color, maxLines = 1, overflow = TextOverflow.Ellipsis)
        if (user == null) return@Row
        val size = 16.dp
        if (user == Store.bot) AsyncImage(R.drawable.logo, "PeerLINE公式", Modifier.padding(start = 3.dp).size(size))
        if (user in Store.verified) Icon(Icons.Rounded.Verified, "認証済み", Modifier.padding(start = 3.dp).size(size), Color(0xFF1D9BF0))
        if (user in Store.eugenol) AsyncImage(R.drawable.badge_eugenol, "Eugenol連携済み", Modifier.padding(start = 3.dp).size(size))
        if (inList && user in Store.xmasBadge) Image(painterResource(R.drawable.badge_xmas2026), "クリスマス限定バッジ2026", Modifier.padding(start = 3.dp).size(size))
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun Page(title: String, onBack: () -> Unit, actions: @Composable RowScope.() -> Unit = {}, content: @Composable (PaddingValues) -> Unit) {
    Scaffold(topBar = {
        Column {
            TopAppBar(title = { Text(title, maxLines = 1, overflow = TextOverflow.Ellipsis) }, actions = actions,
                navigationIcon = { IconButton(onBack) { Icon(Icons.AutoMirrored.Rounded.ArrowBack, "戻る") } })
            SeasonChoice.active?.let { Box(Modifier.fillMaxWidth().height(3.dp).background(it.accent)) }
        }
    }, content = content)
}

@Composable
fun Line(
    title: String, modifier: Modifier = Modifier, detail: String? = null, icon: ImageVector? = null, tint: Color = MaterialTheme.colorScheme.onSurfaceVariant,
    titleColor: Color = MaterialTheme.colorScheme.onSurface, onClick: (() -> Unit)? = null, trailing: @Composable () -> Unit = {},
) {
    Row(modifier.fillMaxWidth().then(if (onClick != null) Modifier.clickable(onClick = onClick) else Modifier).heightIn(min = 56.dp).padding(horizontal = 20.dp, vertical = 10.dp), verticalAlignment = Alignment.CenterVertically) {
        if (icon != null) { Icon(icon, null, Modifier.size(24.dp), tint); Spacer(Modifier.width(20.dp)) }
        Column(Modifier.weight(1f)) {
            Text(title, style = MaterialTheme.typography.bodyLarge, color = titleColor)
            if (detail != null) Text(detail, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        Box(Modifier.padding(start = 12.dp)) { trailing() }
    }
}

@Composable
fun UserLine(user: String, modifier: Modifier = Modifier, detail: String? = presenceText(user), onClick: (() -> Unit)? = null, inList: Boolean = true, trailing: @Composable () -> Unit = {}) {
    Row(modifier.fillMaxWidth().then(if (onClick != null) Modifier.clickable(onClick = onClick) else Modifier).padding(horizontal = 16.dp, vertical = 9.dp), verticalAlignment = Alignment.CenterVertically) {
        UserAvatar(user, 46.dp, dot = true)
        Column(Modifier.weight(1f).padding(horizontal = 14.dp)) {
            NameText(user, if (user == Store.me?.username) "${Store.name(user)}（自分）" else Store.name(user), MaterialTheme.typography.bodyLarge.copy(fontWeight = FontWeight.Medium), inList = inList)
            if (detail != null) Text(detail, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        trailing()
    }
}

@Composable
fun SectionTitle(text: String) = Text(text, Modifier.padding(start = 20.dp, end = 20.dp, top = 20.dp, bottom = 6.dp), style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.primary)

@Composable
fun CountBadge(count: Int, muted: Boolean = false) {
    val c = MaterialTheme.colorScheme
    Box(Modifier.heightIn(min = 22.dp).clip(RoundedCornerShape(11.dp)).background(if (muted) c.surfaceContainerHighest else c.primary).padding(horizontal = 7.dp), Alignment.Center) {
        Text(if (count > 999) "999+" else "$count", color = if (muted) c.onSurfaceVariant else c.onPrimary, fontSize = 12.sp, fontWeight = FontWeight.Bold)
    }
}

@Composable
fun Empty(title: String, detail: String, modifier: Modifier = Modifier, ink: Color = Color.Unspecified, action: @Composable () -> Unit = {}) {
    Column(modifier.fillMaxSize().padding(40.dp), Arrangement.Center, Alignment.CenterHorizontally) {
        Text(title, style = MaterialTheme.typography.titleMedium, color = ink)
        Text(detail, Modifier.padding(top = 6.dp, bottom = 18.dp), style = MaterialTheme.typography.bodyMedium, color = if (ink == Color.Unspecified) MaterialTheme.colorScheme.onSurfaceVariant else ink, textAlign = androidx.compose.ui.text.style.TextAlign.Center)
        action()
    }
}

/** 確認のダイアログ。まとめて1か所に出す */
class Confirm(val title: String, val text: String?, val ok: String, val danger: Boolean = false, val onOk: () -> Unit)

object Dialogs {
    var confirm by mutableStateOf<Confirm?>(null)
    fun ask(title: String, text: String? = null, ok: String, danger: Boolean = false, onOk: () -> Unit) { confirm = Confirm(title, text, ok, danger, onOk) }
}

@Composable
fun ConfirmHost() {
    val c = Dialogs.confirm ?: return
    AlertDialog({ Dialogs.confirm = null }, title = { Text(c.title) }, text = c.text?.let { { Text(it) } },
        confirmButton = { TextButton({ Dialogs.confirm = null; c.onOk() }) { Text(c.ok, color = if (c.danger) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.primary) } },
        dismissButton = { TextButton({ Dialogs.confirm = null }) { Text("キャンセル") } })
}

fun Context.toast(text: String) = Toast.makeText(this, text, if (text.length > 20) Toast.LENGTH_LONG else Toast.LENGTH_SHORT).show()

/** 画面を閉じても最後まで続ける処理。失敗したら理由を出す */
fun Context.run(done: String? = null, block: suspend () -> Unit) {
    val context = applicationContext
    Store.scope.launch {
        try { block(); if (done != null) context.toast(done) } catch (e: CancellationException) { throw e } catch (e: Exception) { context.toast(e.userText()) }
    }
}
