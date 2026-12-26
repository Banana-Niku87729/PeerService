package com.rec877.peerline

import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.util.Patterns
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.InsertDriveFile
import androidx.compose.material.icons.rounded.Html
import androidx.compose.material.icons.rounded.Pause
import androidx.compose.material.icons.rounded.PlayArrow
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.LinkAnnotation
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLinkStyles
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withLink
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil3.compose.AsyncImage

private val urlPattern = Regex("https?://[\\w\\-.~:/?#\\[\\]@!$&'()*+,;=%]+", RegexOption.IGNORE_CASE)
private val mentionPattern = Regex("(^|[^A-Za-z0-9_@./-])([@＠][A-Za-z0-9_-]{3,20})(?![A-Za-z0-9_-])")

/** 長押しで開くメニュー。写真やリンクの上でも、吹き出しと同じように開けるようにする */
val LocalMenu = androidx.compose.runtime.staticCompositionLocalOf<() -> Unit> { {} }

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun Modifier.press(onClick: () -> Unit): Modifier {
    val menu = LocalMenu.current
    return this then Modifier.combinedClickable(onLongClick = { menu() }, onLongClickLabel = "メニュー", onClick = onClick)
}

/** 文章の中のURL。文末の句読点や、対になっていない閉じかっこは含めない(Web版の findLinks と同じ) */
fun findLinks(text: String): List<Pair<IntRange, String>> = urlPattern.findAll(text).mapNotNull { m ->
    var url = m.value
    while (url.isNotEmpty()) {
        val last = url.last()
        fun unpaired(open: Char, close: Char) = last == close && url.count { it == close } > url.count { it == open }
        if (last in ".,!?;:'*~" || unpaired('(', ')') || unpaired('[', ']')) url = url.dropLast(1) else break
    }
    if (Uri.parse(url).host.isNullOrEmpty()) null else (m.range.first until m.range.first + url.length) to url
}.toList()

fun openLink(context: Context, url: String) {
    try { context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)).addCategory(Intent.CATEGORY_BROWSABLE)) }
    catch (e: ActivityNotFoundException) { context.toast("このリンクを開けるアプリがありません") }
}

private fun rich(context: Context, text: String, members: List<String>, color: Color, onUser: (String) -> Unit): AnnotatedString = buildAnnotatedString {
    val marks = findLinks(text).map { (range, url) -> Triple(range, LinkAnnotation.Url(url, TextLinkStyles(SpanStyle(color, textDecoration = TextDecoration.Underline))) { openLink(context, url) } as LinkAnnotation, 0) } +
        mentionPattern.findAll(text).mapNotNull { m ->
            val g = m.groups[2]!!
            val user = g.value.drop(1).lowercase()
            if (user in members) Triple(g.range, LinkAnnotation.Clickable(user, TextLinkStyles(SpanStyle(color, fontWeight = FontWeight.Bold))) { onUser(user) } as LinkAnnotation, 1) else null
        }
    var at = 0
    for ((range, link, _) in marks.sortedBy { it.first.first }) {
        if (range.first < at) continue
        append(text.substring(at, range.first))
        withLink(link) { append(text.substring(range)) }
        at = range.last + 1
    }
    append(text.substring(at))
}

/** 絵文字だけの短いメッセージは、大きく出す */
private fun bigEmoji(text: String): Boolean {
    if (text.length > 24 || text.isBlank()) return false
    if (!text.codePoints().allMatch { it > 0x2190 && (Character.getType(it) == Character.OTHER_SYMBOL.toInt() || it in 0x1F000..0x1FAFF || it == 0xFE0F || it in 0xE0020..0xE007F) || it == 0x200D }) return false
    val breaks = android.icu.text.BreakIterator.getCharacterInstance().apply { setText(text) }
    var count = 0
    while (breaks.next() != android.icu.text.BreakIterator.DONE) count++
    return count <= 3
}

@Composable
fun Bubble(m: Msg, mine: Boolean, first: Boolean, last: Boolean, modifier: Modifier, onJump: (Long) -> Unit, onUser: (String) -> Unit, click: Modifier) {
    val chat = LocalChat.current
    val context = LocalContext.current
    val small = 6.dp
    val round = 19.dp
    val shape = if (mine) RoundedCornerShape(round, if (first) round else small, if (last) round else small, round) else RoundedCornerShape(if (first) round else small, round, round, if (last) round else small)
    val ink = if (mine) chat.onMine else chat.onTheirs
    val f = m.file

    if (m.sticker != null) {
        Column(modifier.then(click)) {
            m.reply?.let { QuoteBox(it, chat.onTheirs, Modifier.clip(shape).background(chat.theirs), onJump) }
            if (m.stickerDeleted) Text("削除されたスタンプ", Modifier.clip(shape).background(chat.chip).padding(12.dp), color = chat.subtle)
            else AsyncImage("${Api.BASE}/peerapi/stickers/${m.sticker}", "スタンプ", Modifier.size(150.dp))
        }
        return
    }
    if (f == null && m.reply == null && m.subject == null && !m.forwarded && bigEmoji(m.body)) {
        Text(m.body, modifier.then(click).padding(4.dp), fontSize = 44.sp, lineHeight = 54.sp)
        return
    }
    Column(modifier.clip(shape).background(if (mine) chat.mine else chat.theirs).then(click)) {
        if (m.forwarded) Text("↪ 転送されたメッセージ", Modifier.padding(start = 13.dp, end = 13.dp, top = 8.dp), style = MaterialTheme.typography.labelSmall, color = ink.copy(alpha = 0.7f))
        m.reply?.let { QuoteBox(it, ink, Modifier, onJump) }
        if (f != null) FileView(m, f, ink)
        if (m.subject != null) Text(m.subject, Modifier.padding(start = 13.dp, end = 13.dp, top = 8.dp), color = ink, fontWeight = FontWeight.Bold)
        if (m.body.isNotEmpty()) {
            val members = Store.rooms[m.roomId]?.members.orEmpty()
            val link = if (mine && !ThemeChoice.dark()) Color(0xFF07469E) else chat.link
            Text(remember(m.body, members, link) { rich(context, m.body, members, link, onUser) }, Modifier.padding(horizontal = 13.dp, vertical = 8.dp), color = ink, style = MaterialTheme.typography.bodyLarge)
            remember(m.body) { findLinks(m.body).map { it.second }.distinct().take(3) }.forEach { LinkPreview(it, ink) }
        }
    }
}

@Composable
private fun QuoteBox(q: Quote, ink: Color, modifier: Modifier, onJump: (Long) -> Unit) {
    Row(modifier.padding(start = 6.dp, end = 6.dp, top = 6.dp).clip(RoundedCornerShape(12.dp)).background(ink.copy(alpha = 0.08f)).press { if (q.gone == null) onJump(q.id) }.height(IntrinsicSize.Min)) {
        Box(Modifier.width(3.dp).fillMaxHeight().background(MaterialTheme.colorScheme.primary))
        Column(Modifier.padding(horizontal = 9.dp, vertical = 6.dp)) {
            if (q.gone != null) Text(q.gone, style = MaterialTheme.typography.bodySmall, color = ink.copy(alpha = 0.7f))
            else {
                Text(Store.name(q.sender.orEmpty()), style = MaterialTheme.typography.labelMedium, color = ink, maxLines = 1, overflow = TextOverflow.Ellipsis)
                Text(if (q.sticker) "スタンプ" else q.body.ifEmpty { "📎 ${q.file}" }.replace('\n', ' '), style = MaterialTheme.typography.bodySmall, color = ink.copy(alpha = 0.75f), maxLines = 2, overflow = TextOverflow.Ellipsis)
            }
        }
    }
}

// 一度読み込んだ写真の縦横比。先に場所を確保して、読み込みで画面がずれないようにする
private val ratios = mutableStateMapOf<String, Float>()

@Composable
private fun FileView(m: Msg, f: FileInfo, ink: Color) {
    val context = LocalContext.current
    var busy by remember(f.id) { mutableStateOf(false) }
    val open = { if (!busy) { busy = true; context.run { try { Media.open(context, f) } finally { busy = false } } } }
    when {
        f.isImage -> {
            val ratio = (ratios[f.id] ?: 1.2f).coerceIn(0.55f, 2.2f)
            AsyncImage(f.url, f.name, Modifier.width(if (ratio < 1f) (290 * ratio).coerceAtLeast(170f).dp else 250.dp).aspectRatio(ratio).background(ink.copy(alpha = 0.06f)).press { Nav.viewer = ViewerRequest(m, f) },
                contentScale = ContentScale.Crop, onSuccess = { s -> s.result.image.let { if (it.height > 0) ratios[f.id] = it.width.toFloat() / it.height } })
        }
        f.isVideo -> Box(Modifier.width(250.dp).aspectRatio(16 / 9f).background(Color(0xFF1B1F1D)).press { Nav.viewer = ViewerRequest(m, f) }, Alignment.Center) {
            Icon(Icons.Rounded.PlayArrow, "動画を再生", Modifier.size(56.dp).clip(CircleShape).background(Color.White.copy(alpha = 0.9f)).padding(10.dp), Color(0xFF1B1F1D))
            Text("${f.name} ・ ${sizeText(f.size)}", Modifier.align(Alignment.BottomStart).padding(10.dp), color = Color.White, style = MaterialTheme.typography.labelSmall, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        f.isAudio -> {
            val current = Audio.file?.id == f.id
            FileLine(f, if (current && Audio.playing) Icons.Rounded.Pause else Icons.Rounded.PlayArrow, ink, if (current) Audio.timeText() else sizeText(f.size), false) { Audio.toggle(context, f) }
        }
        f.isHtml -> FileLine(f, Icons.Rounded.Html, ink, "押すとここで開きます ・ ${sizeText(f.size)}", busy) { if (!busy) { busy = true; context.run { try { PageActivity.open(context, f) } finally { busy = false } } } }
        else -> FileLine(f, Icons.AutoMirrored.Rounded.InsertDriveFile, ink, sizeText(f.size), busy, open)
    }
}

@Composable
private fun FileLine(f: FileInfo, icon: androidx.compose.ui.graphics.vector.ImageVector, ink: Color, detail: String, busy: Boolean, onClick: () -> Unit) {
    Row(Modifier.widthIn(min = 200.dp).press(onClick).padding(12.dp), verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.size(44.dp).clip(CircleShape).background(MaterialTheme.colorScheme.primary), Alignment.Center) {
            if (busy) CircularProgressIndicator(Modifier.size(24.dp), MaterialTheme.colorScheme.onPrimary, 2.dp) else Icon(icon, null, tint = MaterialTheme.colorScheme.onPrimary)
        }
        Column(Modifier.padding(start = 12.dp)) {
            Text(f.name, color = ink, maxLines = 2, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.Medium)
            Text(detail, color = ink.copy(alpha = 0.7f), style = MaterialTheme.typography.bodySmall)
        }
    }
}

/** リンク先の題名と画像。YouTubeとSpotifyは、押すとそれぞれのアプリで開く */
@Composable
private fun LinkPreview(url: String, ink: Color) {
    val context = LocalContext.current
    var card by remember(url) { mutableStateOf<LinkCard?>(null) }
    LaunchedEffect(url) { card = Store.linkCard(url) }
    val c = card ?: return
    val host = Uri.parse(url).host.orEmpty().removePrefix("www.").removePrefix("m.")
    val play = host in setOf("youtube.com", "youtu.be", "music.youtube.com", "open.spotify.com")
    Column(Modifier.padding(start = 6.dp, end = 6.dp, bottom = 6.dp).width(260.dp).clip(RoundedCornerShape(14.dp)).background(ink.copy(alpha = 0.08f)).press { openLink(context, url) }) {
        if (c.image != null) Box(Modifier.fillMaxWidth().aspectRatio(if (host == "open.spotify.com") 1.4f else 1.78f), Alignment.Center) {
            AsyncImage(c.image, null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
            if (play) Icon(Icons.Rounded.PlayArrow, "再生", Modifier.size(50.dp).clip(CircleShape).background(Color.Black.copy(alpha = 0.65f)).padding(8.dp), Color.White)
        }
        Column(Modifier.padding(10.dp)) {
            Text(c.site.ifEmpty { host }, style = MaterialTheme.typography.labelSmall, color = ink.copy(alpha = 0.7f), maxLines = 1)
            if (c.title.isNotEmpty()) Text(c.title, style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.Medium, color = ink, maxLines = 2, overflow = TextOverflow.Ellipsis)
            if (c.description.isNotEmpty()) Text(c.description, style = MaterialTheme.typography.bodySmall, color = ink.copy(alpha = 0.7f), maxLines = 2, overflow = TextOverflow.Ellipsis)
        }
    }
}
