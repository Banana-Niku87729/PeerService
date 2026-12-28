package com.rec877.peerline

import androidx.lifecycle.compose.LifecycleEventEffect
import androidx.lifecycle.Lifecycle
import androidx.compose.material3.IconButtonDefaults
import android.view.HapticFeedbackConstants
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.scaleIn
import androidx.compose.animation.scaleOut
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.union
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.ArrowBack
import androidx.compose.material.icons.automirrored.rounded.InsertDriveFile
import androidx.compose.material.icons.automirrored.rounded.Reply
import androidx.compose.material.icons.automirrored.rounded.Send
import androidx.compose.material.icons.rounded.Add
import androidx.compose.material.icons.rounded.AttachFile
import androidx.compose.material.icons.rounded.Call
import androidx.compose.material.icons.rounded.Check
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.EmojiEmotions
import androidx.compose.material.icons.rounded.ErrorOutline
import androidx.compose.material.icons.rounded.Image
import androidx.compose.material.icons.rounded.Keyboard
import androidx.compose.material.icons.rounded.KeyboardArrowDown
import androidx.compose.material.icons.rounded.PhotoCamera
import androidx.compose.material.icons.rounded.Shortcut
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilledIconButton
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SmallFloatingActionButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil3.compose.AsyncImage
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.launch
import kotlin.math.roundToInt

/** 画面に並べる行。続けて送られたメッセージは、名前とアイコンを省いてまとめる */
private sealed class Row(val key: String) {
    class Message(val m: Msg, val first: Boolean, val last: Boolean) : Row("m${m.id}")
    class Sending(val p: Pending) : Row("p${p.key}")
    class Day(val text: String, id: Long) : Row("d$id")
    data object Unread : Row("unread")
}

private fun rowsOf(messages: List<Msg>, outbox: List<Pending>, unreadAfter: Long?): List<Row> {
    val rows = ArrayList<Row>(messages.size + 8)
    messages.forEachIndexed { i, m ->
        val prev = messages.getOrNull(i - 1)
        val next = messages.getOrNull(i + 1)
        val newDay = prev == null || at(prev.createdAt).toLocalDate() != at(m.createdAt).toLocalDate()
        if (newDay) rows += Row.Day(dayText(m.createdAt), m.id)
        val unread = unreadAfter != null && m.id > unreadAfter && (prev == null || prev.id <= unreadAfter)
        if (unread) rows += Row.Unread
        fun joined(a: Msg, b: Msg) = a.sender == b.sender && b.createdAt - a.createdAt < 5 * 60_000 && at(a.createdAt).toLocalDate() == at(b.createdAt).toLocalDate()
        rows += Row.Message(m, first = unread || prev == null || !joined(prev, m), last = next == null || !joined(m, next))
    }
    outbox.forEach { rows += Row.Sending(it) }
    return rows.asReversed()
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ChatScreen(roomId: String) {
    // 季節のテーマの間は、背景が濃い色なので、時刻などを明るい色にする
    val season = SeasonChoice.active
    val base = LocalChat.current
    val colors = remember(season, base) { if (season == null) base else base.copy(subtle = Color.White, chip = Color(0xB3101418)) }
    CompositionLocalProvider(LocalChat provides colors) { ChatBody(roomId, season) }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun ChatBody(roomId: String, season: Season?) {
    val room = Store.rooms[roomId]
    if (room == null) { LaunchedEffect(Unit) { delay(1500); if (Store.rooms[roomId] == null) Nav.back() }; return }
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val list = rememberLazyListState()
    val chat = LocalChat.current
    val composer = remember(roomId) { Composer(roomId) }
    var error by remember { mutableStateOf<String?>(null) }
    var menuFor by remember { mutableStateOf<Msg?>(null) }
    var readersOf by remember { mutableStateOf<Msg?>(null) }
    var profile by remember { mutableStateOf<String?>(null) }
    var flash by remember { mutableStateOf<Long?>(null) }
    // 開いた時点で未読だったところに線を引く
    val unreadAfter = remember(roomId) { if (room.unread > 0) room.reads[Store.me?.username] else null }

    val load: suspend () -> Unit = { error = null; try { Store.openRoom(roomId) } catch (e: Exception) { if (e is kotlinx.coroutines.CancellationException) throw e; error = e.userText() } }
    DisposableEffect(roomId) {
        Store.activeRoom = roomId
        if (Store.banner?.roomId == roomId) Store.banner = null
        onDispose { if (Store.activeRoom == roomId) Store.activeRoom = null; composer.save() }
    }
    LaunchedEffect(roomId) {
        Nav.attachTo?.let { (id, files) -> if (id == roomId) { composer.attachments = files; Nav.attachTo = null } }
        load()
    }

    LifecycleEventEffect(Lifecycle.Event.ON_STOP) { composer.save() } // 裏にいる間にアプリが終了しても、書きかけを残す

    val messages = Store.messages[roomId]
    val outbox = Store.outbox.filter { it.roomId == roomId }
    val rows = remember(messages, outbox, unreadAfter) { rowsOf(messages.orEmpty(), outbox, unreadAfter) }

    // 上までさかのぼったら、続きを読み込む
    LaunchedEffect(roomId) {
        snapshotFlow { (list.layoutInfo.visibleItemsInfo.lastOrNull()?.index ?: 0) >= list.layoutInfo.totalItemsCount - 12 && list.layoutInfo.totalItemsCount > 1 }
            .distinctUntilChanged().collect { near -> while (near && Store.hasMore[roomId] == true && (list.layoutInfo.visibleItemsInfo.lastOrNull()?.index ?: 0) >= list.layoutInfo.totalItemsCount - 12) { try { Store.loadOlder(roomId) } catch (e: Exception) { if (e is kotlinx.coroutines.CancellationException) throw e; delay(4000) }; delay(60) } }
    }
    // 新着と自分の送信で下へ。さかのぼって読んでいる間は動かさない
    val newest = rows.firstOrNull()?.key
    var before by remember { mutableStateOf(newest) }
    var unseen by remember { mutableStateOf(0) }
    // 一番下を見ていたか。新着が入ると位置の番号がずれるので、スクロールしたときだけ調べる
    var atBottom by remember { mutableStateOf(true) }
    LaunchedEffect(list) { snapshotFlow { list.isScrollInProgress to list.firstVisibleItemIndex }.collect { (moving, i) -> if (moving) atBottom = i <= 2 } }
    LaunchedEffect(newest) {
        if (before != null && newest != before) {
            val mine = rows.firstOrNull().let { it is Row.Sending || it is Row.Message && it.m.sender == Store.me?.username }
            if (mine && list.firstVisibleItemIndex > 8) list.scrollToItem(0)
            else if (mine || atBottom) list.animateScrollToItem(0)
            else unseen++
        }
        before = newest
    }
    val away by remember { derivedStateOf { list.firstVisibleItemIndex > 4 } }
    LaunchedEffect(away) { if (!away) unseen = 0 }

    val jump: (Long) -> Unit = { id ->
        scope.launch {
            try {
                var tries = 0
                while (Store.messages[roomId].orEmpty().none { it.id == id } && Store.hasMore[roomId] == true && tries++ < 40) Store.loadOlder(roomId)
            } catch (e: Exception) { context.toast(e.userText()); return@launch }
            val index = rowsOf(Store.messages[roomId].orEmpty(), outbox, unreadAfter).indexOfFirst { it is Row.Message && it.m.id == id }
            if (index < 0) { context.toast("元のメッセージが見つかりません"); return@launch }
            delay(50)
            atBottom = false
            list.scrollToItem(index, -(list.layoutInfo.viewportSize.height / 3))
            flash = id
            delay(1400)
            flash = null
        }
    }

    Scaffold(
        containerColor = chat.background,
        contentWindowInsets = WindowInsets(0),
        topBar = { Column {
            TopAppBar(
                navigationIcon = { IconButton({ Nav.back() }) { Icon(Icons.AutoMirrored.Rounded.ArrowBack, "戻る") } },
                title = {
                    Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).clickable(onClickLabel = "情報を開く") { Nav.open(Screen.RoomInfo(roomId)) }.then(if (season?.hat != null) Modifier.padding(start = 8.dp, top = 12.dp, bottom = 8.dp) else Modifier.padding(vertical = 4.dp)), verticalAlignment = Alignment.CenterVertically) {
                        Hatted { RoomAvatar(room, 38.dp) }
                        Column(Modifier.padding(start = 12.dp)) {
                            NameText(if (room.isGroup) null else Store.peer(room), Store.title(room), MaterialTheme.typography.titleMedium)
                            Text(if (room.isGroup) "${room.members.size}人のメンバー" else presenceText(Store.peer(room)), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        }
                    }
                },
                actions = { if (Store.canPost(room)) IconButton({ startCall(context, room) }) { Icon(Icons.Rounded.Call, "音声通話", Modifier.alpha(if (Store.callsBlockedNow()) 0.4f else 1f)) } },
            )
            if (season != null) Box(Modifier.fillMaxWidth().height(3.dp).background(season.accent))
            Countdown(season)
        } },
    ) { pad ->
        Column(Modifier.padding(pad).fillMaxSize()) {
            ConnectionBar()
            AudioBar()
            Box(Modifier.weight(1f).fillMaxWidth()) {
                if (season != null) {
                    SeasonBackground(season, Modifier.matchParentSize())
                    SeasonFall(season, Modifier.matchParentSize())
                }
                val ink = if (season != null) Color.White else Color.Unspecified
                when {
                    messages == null && error != null -> Empty("読み込めませんでした", error!!, ink = ink) { TextButton({ scope.launch { load() } }) { Text("もう一度試す") } }
                    messages == null -> CircularProgressIndicator(Modifier.align(Alignment.Center))
                    rows.isEmpty() -> Empty("まだメッセージはありません", "最初のメッセージを送ってみましょう。", ink = ink)
                    else -> LazyColumn(Modifier.fillMaxSize(), list, contentPadding = PaddingValues(top = if (season != null) 26.dp else 10.dp, bottom = 10.dp), reverseLayout = true) {
                        items(rows, { it.key }, { it.javaClass }) { row ->
                            when (row) {
                                is Row.Day -> Center(row.text)
                                Row.Unread -> Center("ここから未読")
                                is Row.Sending -> SendingRow(row.p)
                                is Row.Message -> MessageRow(row.m, room, row.first, row.last, flash == row.m.id, { menuFor = row.m }, { composer.startReply(row.m) }, jump, { profile = it }, { readersOf = row.m })
                            }
                        }
                        if (Store.hasMore[roomId] == true) item("more") { Box(Modifier.fillMaxWidth().padding(16.dp), Alignment.Center) { CircularProgressIndicator(Modifier.size(24.dp), strokeWidth = 2.dp) } }
                    }
                }
                if (season != null && season != Season.COUNTDOWN) Garland(season)
                androidx.compose.animation.AnimatedVisibility(away, Modifier.align(Alignment.BottomEnd).padding(14.dp), enter = scaleIn(), exit = scaleOut()) {
                    Box {
                        SmallFloatingActionButton({ scope.launch { if (list.firstVisibleItemIndex > 30) list.scrollToItem(30); list.animateScrollToItem(0) } }, shape = CircleShape, containerColor = MaterialTheme.colorScheme.surfaceContainerHigh) { Icon(Icons.Rounded.KeyboardArrowDown, "一番下へ") }
                        if (unseen > 0) Box(Modifier.align(Alignment.TopEnd)) { CountBadge(unseen) }
                    }
                }
            }
            if (Store.canPost(room)) ComposerBar(composer, room)
            else Text(if (Store.peer(room) == Store.bot) "このアカウントには返信できません" else "ブロック中のため、メッセージを送れません",
                Modifier.fillMaxWidth().background(MaterialTheme.colorScheme.surface).windowInsetsPadding(WindowInsets.navigationBars).padding(18.dp), color = MaterialTheme.colorScheme.onSurfaceVariant, textAlign = androidx.compose.ui.text.style.TextAlign.Center)
        }
    }

    menuFor?.let { m -> MessageMenu(Store.messages[roomId]?.firstOrNull { it.id == m.id } ?: m, room, composer) { menuFor = null } }
    readersOf?.let { m ->
        ModalBottomSheet({ readersOf = null }) {
            val readers = Store.readers(m)
            Text("既読 ${readers.size}人", Modifier.padding(start = 20.dp, bottom = 8.dp), style = MaterialTheme.typography.titleLarge)
            LazyColumn(contentPadding = PaddingValues(bottom = 40.dp)) { items(readers) { u -> UserLine(u, onClick = { readersOf = null; profile = u }) } }
        }
    }
    profile?.let { ProfileSheet(it) { profile = null } }
}

@Composable
private fun Center(text: String) {
    Box(Modifier.fillMaxWidth().padding(vertical = 10.dp), Alignment.Center) {
        Text(text, Modifier.clip(CircleShape).background(LocalChat.current.chip).padding(horizontal = 12.dp, vertical = 4.dp), color = LocalChat.current.subtle, style = MaterialTheme.typography.labelMedium)
    }
}

/** 右へ払うと返信、長押しでメニュー、ダブルタップで❤️ */
@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun MessageRow(m: Msg, room: Room, first: Boolean, last: Boolean, flash: Boolean, onMenu: () -> Unit, onReply: () -> Unit, onJump: (Long) -> Unit, onUser: (String) -> Unit, onReaders: () -> Unit) {
    val mine = m.sender == Store.me?.username
    val context = LocalContext.current
    val view = LocalView.current
    val scope = rememberCoroutineScope()
    val drag = remember { Animatable(0f) }
    val threshold = with(LocalDensity.current) { 56.dp.toPx() }
    val canReply = Store.canPost(room)
    val reply by rememberUpdatedState(onReply)
    Box(
        Modifier.fillMaxWidth().background(if (flash) MaterialTheme.colorScheme.primary.copy(alpha = 0.16f) else Color.Transparent)
            .then(if (canReply) Modifier.pointerInput(m.id) {
                var armed = false
                var raw = 0f
                detectHorizontalDragGestures(
                    onDragStart = { raw = 0f; armed = false },
                    onDragEnd = { if (armed) reply(); scope.launch { drag.animateTo(0f) } },
                    onDragCancel = { scope.launch { drag.animateTo(0f) } },
                ) { change, amount ->
                    raw += amount
                    if (raw > 0) change.consume()
                    val x = raw.coerceIn(0f, threshold * 1.4f)
                    if (x >= threshold != armed) { armed = !armed; if (armed) view.performHapticFeedback(HapticFeedbackConstants.CONTEXT_CLICK) }
                    scope.launch { drag.snapTo(x) }
                }
            } else Modifier),
    ) {
        if (drag.value > 1) Icon(Icons.AutoMirrored.Rounded.Reply, null, Modifier.align(Alignment.CenterStart).padding(start = 16.dp).size(24.dp).alpha((drag.value / threshold).coerceIn(0f, 1f)), MaterialTheme.colorScheme.primary)
        Row(
            Modifier.fillMaxWidth().offset { IntOffset(drag.value.roundToInt(), 0) }.padding(start = 10.dp, end = 10.dp, top = if (first) 8.dp else 2.dp),
            horizontalArrangement = if (mine) Arrangement.End else Arrangement.Start,
        ) {
            if (!mine && room.isGroup) {
                if (first) UserAvatar(m.sender, 36.dp, Modifier.clip(CircleShape).clickable { onUser(m.sender) }) else Spacer(Modifier.width(36.dp))
                Spacer(Modifier.width(8.dp))
            }
            Column(Modifier.weight(1f, false).widthIn(max = 420.dp), horizontalAlignment = if (mine) Alignment.End else Alignment.Start) {
                if (!mine && room.isGroup && first) NameText(m.sender, Store.name(m.sender), MaterialTheme.typography.labelMedium, Modifier.padding(start = 6.dp, bottom = 3.dp).seasonLabel(), LocalChat.current.subtle)
                Row(verticalAlignment = Alignment.Bottom, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    if (mine) Meta(m, room, last, true, onReaders)
                    CompositionLocalProvider(LocalMenu provides onMenu) {
                        Bubble(m, mine, first, last, Modifier.weight(1f, false), onJump, onUser,
                            click = Modifier.combinedClickable(remember { MutableInteractionSource() }, null, onLongClick = { onMenu() }, onLongClickLabel = "メニュー",
                                onDoubleClick = if (canReply) { { view.performHapticFeedback(HapticFeedbackConstants.CONTEXT_CLICK); context.run { Store.react(m, "❤️") } } } else null) {})
                    }
                    if (!mine) Meta(m, room, last, false, onReaders)
                }
                if (m.reactions.isNotEmpty()) Reactions(m, onMenu)
            }
            if (!mine) Spacer(Modifier.width(20.dp)) else Unit
        }
    }
}

/** 季節のテーマの間は、名前や時刻が背景に重なっても読めるように下地を付ける */
@Composable
private fun Modifier.seasonLabel() = if (SeasonChoice.active == null) this else clip(RoundedCornerShape(7.dp)).background(LocalChat.current.chip).padding(horizontal = 6.dp, vertical = 1.dp)

@Composable
private fun Meta(m: Msg, room: Room, last: Boolean, mine: Boolean, onReaders: () -> Unit) {
    val readers = if (mine) Store.readers(m).size else 0
    if (!last && m.editedAt == null && !(mine && room.isGroup && readers > 0)) return
    Column(Modifier.seasonLabel(), horizontalAlignment = if (mine) Alignment.End else Alignment.Start) {
        val style = MaterialTheme.typography.labelSmall
        val color = LocalChat.current.subtle
        if (m.editedAt != null) Text("編集済み", style = style, color = color)
        if (mine && readers > 0 && (last || room.isGroup)) Text(if (room.isGroup) "既読 $readers" else "既読", (if (room.isGroup) Modifier.clip(RoundedCornerShape(6.dp)).clickable(onClickLabel = "読んだ人を見る") { onReaders() } else Modifier), style = style, color = color)
        if (last) Text(timeText(m.createdAt), style = style, color = color)
    }
}

@OptIn(ExperimentalFoundationApi::class, ExperimentalLayoutApi::class)
@Composable
private fun Reactions(m: Msg, onMenu: () -> Unit) {
    val context = LocalContext.current
    var who by remember { mutableStateOf<Reaction?>(null) }
    FlowRow(Modifier.padding(top = 4.dp, bottom = 2.dp), Arrangement.spacedBy(5.dp), Arrangement.spacedBy(5.dp)) {
        m.reactions.forEach { r ->
            val mine = Store.me?.username in r.users
            Row(
                Modifier.clip(CircleShape).background(if (mine) MaterialTheme.colorScheme.primaryContainer else LocalChat.current.chip)
                    .combinedClickable(onLongClick = { who = r }) { context.run { Store.react(m, r.emoji) } }.padding(horizontal = 9.dp, vertical = 4.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(r.emoji, fontSize = 15.sp)
                Text(" ${r.users.size}", style = MaterialTheme.typography.labelMedium, color = if (mine) MaterialTheme.colorScheme.onPrimaryContainer else LocalChat.current.subtle)
            }
        }
    }
    who?.let { r ->
        @OptIn(ExperimentalMaterial3Api::class)
        ModalBottomSheet({ who = null }) {
            Text("${r.emoji}  ${r.users.size}人", Modifier.padding(start = 20.dp, bottom = 8.dp), style = MaterialTheme.typography.titleLarge)
            LazyColumn(contentPadding = PaddingValues(bottom = 40.dp)) { items(r.users) { UserLine(it) } }
        }
    }
}

@Composable
private fun SendingRow(p: Pending) {
    val chat = LocalChat.current
    val failed = p.error != null
    Row(Modifier.fillMaxWidth().padding(horizontal = 10.dp, vertical = 3.dp), Arrangement.End, Alignment.Bottom) {
        if (failed) Icon(Icons.Rounded.ErrorOutline, "送信できませんでした", Modifier.padding(end = 6.dp).size(20.dp), MaterialTheme.colorScheme.error)
        Column(Modifier.weight(1f, false).widthIn(max = 320.dp).clip(RoundedCornerShape(18.dp)).clickable(failed) {
            Dialogs.ask("送信できませんでした", p.error, "もう一度送る") { Store.retrySend(p.key) }
        }.alpha(if (failed) 1f else 0.65f), horizontalAlignment = Alignment.End) {
            when {
                p.sticker != null -> AsyncImage("${Api.BASE}/peerapi/stickers/${p.sticker}", "スタンプ", Modifier.size(140.dp))
                p.attachment?.isImage == true -> AsyncImage(p.attachment.uri, null, Modifier.widthIn(max = 240.dp).heightIn(max = 280.dp).clip(RoundedCornerShape(18.dp)))
                p.attachment != null -> Text("📎 ${p.attachment.name}", Modifier.background(chat.mine).padding(12.dp), color = chat.onMine)
            }
            if (p.body.isNotEmpty()) Text(p.body, Modifier.padding(top = if (p.attachment != null) 4.dp else 0.dp).clip(RoundedCornerShape(18.dp)).background(chat.mine).padding(horizontal = 13.dp, vertical = 8.dp), color = chat.onMine)
            if (failed) Row {
                TextButton({ Store.discard(p.key) }) { Text("取り消す", color = MaterialTheme.colorScheme.error) }
                TextButton({ Store.retrySend(p.key) }) { Text("もう一度送る") }
            } else Text(when { p.attachment == null -> "送信中…"; (p.progress ?: 0f) >= 1f -> if (p.attachment.isImage) "画像を確認中…" else "仕上げ中…"; else -> "${((p.progress ?: 0f) * 100).roundToInt()}%" },
                Modifier.padding(top = 2.dp, end = 4.dp), style = MaterialTheme.typography.labelSmall, color = chat.subtle)
        }
    }
}

// ===== 入力欄 =====
class Composer(val roomId: String) {
    var text by mutableStateOf(Store.draft(roomId).let { TextFieldValue(it, TextRange(it.length)) })
    var reply by mutableStateOf<Msg?>(null)
    var editing by mutableStateOf<Msg?>(null)
    var attachments by mutableStateOf<List<Attachment>>(emptyList())
    val focus = FocusRequester()
    var wantFocus by mutableStateOf(0)
    private var beforeEdit = TextFieldValue("")

    fun startReply(m: Msg) { cancelEdit(); reply = m; wantFocus++ }
    fun startEdit(m: Msg) { if (editing == null) beforeEdit = text; reply = null; editing = m; text = TextFieldValue(m.body, TextRange(m.body.length)); wantFocus++ }
    fun cancelEdit() { if (editing != null) { editing = null; text = beforeEdit } }
    fun save() = Store.saveDraft(roomId, if (editing != null) beforeEdit.text else text.text)
}

@Composable
private fun ComposerBar(c: Composer, room: Room) {
    val context = LocalContext.current
    val keyboard = LocalSoftwareKeyboardController.current
    val focusManager = LocalFocusManager.current
    var plus by remember { mutableStateOf(false) }
    var stickers by rememberSaveable { mutableStateOf(false) }
    var saving by remember { mutableStateOf(false) }
    var photo by rememberSaveable { mutableStateOf<android.net.Uri?>(null) }
    val add: (List<android.net.Uri>) -> Unit = { uris ->
        val files = uris.mapNotNull { Media.attachment(context, it) }
        if (files.size < uris.size) context.toast("読み込めないファイルがありました")
        c.attachments = (c.attachments + files).take(20)
    }
    val pickPhotos = rememberLauncherForActivityResult(ActivityResultContracts.PickMultipleVisualMedia(20)) { add(it) }
    val pickFiles = rememberLauncherForActivityResult(ActivityResultContracts.OpenMultipleDocuments()) { add(it) }
    val camera = rememberLauncherForActivityResult(ActivityResultContracts.TakePicture()) { ok -> photo?.let { if (ok) add(listOf(it)) }; photo = null }

    LaunchedEffect(c.wantFocus) { if (c.wantFocus > 0) { stickers = false; delay(80); runCatching { c.focus.requestFocus() }; keyboard?.show() } }
    BackHandler(stickers || c.editing != null) { if (stickers) stickers = false else c.cancelEdit() }

    val send = send@{
        val body = c.text.text.trim()
        val editing = c.editing
        if (editing != null) {
            if (saving || body.isEmpty() && editing.file == null) return@send
            saving = true
            context.run { try { Store.edit(editing, body); c.cancelEdit() } finally { saving = false } }
            return@send
        }
        if (body.isEmpty() && c.attachments.isEmpty()) return@send
        if (body.length > 4000) { context.toast("メッセージは4000文字までです"); return@send }
        Store.send(c.roomId, body, c.reply, c.attachments)
        c.text = TextFieldValue(""); c.reply = null; c.attachments = emptyList(); c.save()
    }

    val season = SeasonChoice.active
    Surface(color = MaterialTheme.colorScheme.surface) {
        Column(Modifier.windowInsetsPadding(WindowInsets.ime.union(WindowInsets.navigationBars))) {
            if (season != null) Box(Modifier.fillMaxWidth().height(6.dp).stripes(season.stripe))
            MentionList(c, room)
            val editing = c.editing
            val reply = c.reply
            if (editing != null) TopStrip("メッセージを編集", editing.summary) { c.cancelEdit() }
            else if (reply != null) TopStrip("${Store.name(reply.sender)}に返信", reply.summary) { c.reply = null }
            if (c.attachments.isNotEmpty()) LazyRow(contentPadding = PaddingValues(12.dp, 10.dp, 12.dp, 0.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                items(c.attachments) { a ->
                    Box(Modifier.size(78.dp)) {
                        Box(Modifier.fillMaxSize().clip(RoundedCornerShape(14.dp)).background(MaterialTheme.colorScheme.surfaceContainerHighest), Alignment.Center) {
                            if (a.isImage) AsyncImage(a.uri, a.name, Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
                            else Column(Modifier.padding(6.dp), horizontalAlignment = Alignment.CenterHorizontally) { Icon(Icons.AutoMirrored.Rounded.InsertDriveFile, null); Text(a.name, maxLines = 2, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.labelSmall) }
                        }
                        Box(Modifier.align(Alignment.TopEnd).size(32.dp).clickable(onClickLabel = "外す") { c.attachments = c.attachments - a }, Alignment.TopEnd) {
                            Icon(Icons.Rounded.Close, "${a.name}を外す", Modifier.padding(4.dp).size(20.dp).clip(CircleShape).background(Color.Black.copy(alpha = 0.6f)).padding(3.dp), Color.White)
                        }
                    }
                }
            }
            Row(Modifier.padding(horizontal = 4.dp, vertical = 6.dp), verticalAlignment = Alignment.Bottom) {
                if (c.editing == null) Box {
                    IconButton({ plus = true; focusManager.clearFocus() }) { Icon(Icons.Rounded.Add, "写真やファイルを送る", tint = MaterialTheme.colorScheme.primary) }
                } else Spacer(Modifier.width(8.dp))
                Row(Modifier.weight(1f).clip(RoundedCornerShape(24.dp)).background(MaterialTheme.colorScheme.surfaceContainerHigh), verticalAlignment = Alignment.Bottom) {
                    BasicTextField(
                        c.text, { c.text = it }, Modifier.weight(1f).heightIn(min = 48.dp).padding(start = 16.dp, top = 13.dp, bottom = 12.dp).focusRequester(c.focus)
                            .pointerInput(Unit) { awaitPointerEventScope { while (true) { awaitPointerEvent(androidx.compose.ui.input.pointer.PointerEventPass.Initial); if (stickers) stickers = false } } },
                        textStyle = MaterialTheme.typography.bodyLarge.copy(color = MaterialTheme.colorScheme.onSurface), cursorBrush = SolidColor(MaterialTheme.colorScheme.primary), maxLines = 6,
                        keyboardOptions = KeyboardOptions(KeyboardCapitalization.Sentences),
                        decorationBox = { inner -> Box { if (c.text.text.isEmpty()) Text("メッセージ", color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodyLarge); inner() } },
                    )
                    if (c.editing == null) IconButton({ stickers = !stickers; if (stickers) { focusManager.clearFocus(); keyboard?.hide() } else c.wantFocus++ }) {
                        Icon(if (stickers) Icons.Rounded.Keyboard else Icons.Rounded.EmojiEmotions, if (stickers) "キーボード" else "スタンプ", tint = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                }
                val ready = c.text.text.isNotBlank() || c.attachments.isNotEmpty() || c.editing?.file != null
                FilledIconButton({ send() }, Modifier.padding(start = 6.dp, end = 4.dp), enabled = ready && !saving,
                    colors = if (season != null) IconButtonDefaults.filledIconButtonColors(containerColor = season.accent, contentColor = season.onAccent) else IconButtonDefaults.filledIconButtonColors()) { Icon(if (c.editing != null) Icons.Rounded.Check else Icons.AutoMirrored.Rounded.Send, if (c.editing != null) "保存" else "送信", Modifier.size(22.dp)) }
            }
            AnimatedVisibility(stickers) { StickerPanel { id -> Store.send(c.roomId, "", c.reply, sticker = id); c.reply = null } }
        }
    }

    if (plus) {
        @OptIn(ExperimentalMaterial3Api::class)
        ModalBottomSheet({ plus = false }) {
            Line("写真・動画", icon = Icons.Rounded.Image, onClick = { plus = false; pickPhotos.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageAndVideo)) })
            Line("カメラで撮る", icon = Icons.Rounded.PhotoCamera, onClick = {
                plus = false
                val uri = Media.cameraUri(context)
                photo = uri
                try { camera.launch(uri) } catch (e: Exception) { photo = null; context.toast("カメラを開けませんでした") }
            })
            Line("ファイル", detail = "${sizeText(Store.limits.file)}まで", icon = Icons.Rounded.AttachFile, onClick = { plus = false; pickFiles.launch(arrayOf("*/*")) })
            Spacer(Modifier.height(24.dp))
        }
    }
}

@Composable
private fun TopStrip(title: String, text: String, onClose: () -> Unit) {
    Row(Modifier.fillMaxWidth().padding(start = 16.dp, end = 4.dp, top = 8.dp).height(IntrinsicSize.Min), verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.width(3.dp).fillMaxHeight().clip(CircleShape).background(MaterialTheme.colorScheme.primary))
        Column(Modifier.weight(1f).padding(horizontal = 10.dp)) {
            Text(title, style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.primary, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Text(text, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        IconButton(onClose) { Icon(Icons.Rounded.Close, "やめる") }
    }
}

/** 「@」に続けて打つと、メンバーの候補を出す */
@Composable
private fun MentionList(c: Composer, room: Room) {
    if (!room.isGroup || !c.text.selection.collapsed) return
    val before = c.text.text.take(c.text.selection.start)
    val match = Regex("(?:^|[^A-Za-z0-9_@./-])[@＠]([^\\s@＠]{0,20})$").find(before) ?: return
    val q = match.groupValues[1].lowercase()
    val found = room.members.filter { it != Store.me?.username && (it.startsWith(q) || q in Store.name(it).lowercase()) }.take(20)
    if (found.isEmpty()) return
    LazyColumn(Modifier.heightIn(max = 220.dp)) {
        items(found) { u ->
            UserLine(u, detail = "@$u", inList = false, onClick = {
                val start = before.length - match.groupValues[1].length
                val text = before.take(start) + u + " " + c.text.text.drop(before.length)
                c.text = TextFieldValue(text, TextRange(start + u.length + 1))
            })
        }
    }
}
