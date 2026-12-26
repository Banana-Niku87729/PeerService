package com.rec877.peerline

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.Chat
import androidx.compose.material.icons.automirrored.rounded.Logout
import androidx.compose.material.icons.automirrored.rounded.Reply
import androidx.compose.material.icons.automirrored.rounded.Send
import androidx.compose.material.icons.rounded.Add
import androidx.compose.material.icons.rounded.AddReaction
import androidx.compose.material.icons.rounded.Block
import androidx.compose.material.icons.rounded.Call
import androidx.compose.material.icons.rounded.ContentCopy
import androidx.compose.material.icons.rounded.Delete
import androidx.compose.material.icons.rounded.Download
import androidx.compose.material.icons.rounded.Edit
import androidx.compose.material.icons.rounded.GroupAdd
import androidx.compose.material.icons.rounded.NotificationsOff
import androidx.compose.material.icons.rounded.PhotoCamera
import androidx.compose.material.icons.rounded.PushPin
import androidx.compose.material.icons.rounded.Share
import androidx.compose.material.icons.rounded.Shortcut
import androidx.compose.material.icons.rounded.Visibility
import androidx.compose.material3.Button
import androidx.compose.material3.Checkbox
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil3.compose.AsyncImage
import kotlinx.coroutines.launch

private val quick = listOf("👍", "❤️", "😂", "😮", "😢", "🎉")
private val emojis = listOf(
    "顔" to "😀 😄 😁 😆 😅 🤣 😂 🙂 😉 😊 😇 🥰 😍 🤩 😘 😋 😜 🤪 🤗 🤭 🤔 🫡 🤐 😐 😑 😶 🙄 😏 😬 😌 😴 🤤 😷 🤒 🤯 🥳 😎 🤓 🧐 😕 😟 😮 😲 😳 🥺 😨 😰 😢 😭 😱 😖 😞 😩 🥱 😤 😡 🤬 😈 💀 💩 🤡 👻 👽 🤖",
    "手・人" to "👍 👎 👌 ✌️ 🤞 🫰 🤟 🤙 👈 👉 👆 👇 ☝️ ✋ 👋 👏 🙌 🫶 🙏 💪 🤝 ✊ 👊 👀 🧠 🙆 🙅 🙇 🤷 🤦 🙋 🏃 💃",
    "ハート・記号" to "❤️ 🧡 💛 💚 💙 💜 🖤 🤍 💔 💕 💖 💯 💢 💥 💦 💤 ✅ ❌ ⭕ ❓ ❗ ⚠️ 🆗 🆕 🔥 ✨ ⭐ 🌟 🎵",
    "もの・食べ物" to "🎉 🎊 🎁 🏆 🥇 🎯 🎮 📌 📝 📅 ⏰ 💡 💰 🚀 🚗 🏠 ☀️ 🌧️ ❄️ 🌈 🌸 🍀 🐱 🐶 🐰 🐻 🐼 🐸 🍎 🍙 🍜 🍣 🍕 🍔 🍰 🍺 ☕ 🍻",
).map { it.first to it.second.split(' ') }

// ===== メッセージのメニュー =====
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun MessageMenu(m: Msg, room: Room, composer: Composer, onClose: () -> Unit) {
    val context = LocalContext.current
    val mine = m.sender == Store.me?.username
    val canPost = Store.canPost(room)
    var more by remember { mutableStateOf(false) }
    val react = { e: String -> onClose(); context.run { Store.react(m, e) } }
    ModalBottomSheet(onClose, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        if (more) {
            LazyVerticalGrid(GridCells.Adaptive(48.dp), Modifier.padding(horizontal = 12.dp).height(380.dp)) {
                emojis.forEach { (label, list) ->
                    item(span = { androidx.compose.foundation.lazy.grid.GridItemSpan(maxLineSpan) }) { Text(label, Modifier.padding(8.dp), style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.onSurfaceVariant) }
                    items(list) { e -> Box(Modifier.aspectRatio(1f).clip(CircleShape).clickable { react(e) }, Alignment.Center) { Text(e, fontSize = 27.sp) } }
                }
            }
            return@ModalBottomSheet
        }
        Column(Modifier.verticalScroll(rememberScrollState()).navigationBarsPadding()) {
            if (canPost) Row(Modifier.fillMaxWidth().padding(horizontal = 14.dp).padding(bottom = 8.dp), Arrangement.SpaceBetween) {
                quick.forEach { e ->
                    val on = m.reactions.any { it.emoji == e && Store.me?.username in it.users }
                    Box(Modifier.size(46.dp).clip(CircleShape).background(if (on) MaterialTheme.colorScheme.primaryContainer else MaterialTheme.colorScheme.surfaceContainerHighest).clickable { react(e) }, Alignment.Center) { Text(e, fontSize = 24.sp) }
                }
                Box(Modifier.size(46.dp).clip(CircleShape).background(MaterialTheme.colorScheme.surfaceContainerHighest).clickable { more = true }, Alignment.Center) { Icon(Icons.Rounded.AddReaction, "ほかの絵文字") }
            }
            if (canPost) Line("返信", icon = Icons.AutoMirrored.Rounded.Reply, onClick = { onClose(); composer.startReply(m) })
            if (m.body.isNotEmpty()) Line("コピー", icon = Icons.Rounded.ContentCopy, onClick = { onClose(); context.copy(m.body) })
            Line("転送", icon = Icons.Rounded.Shortcut, onClick = { onClose(); Nav.open(Screen.Forward(m)) })
            m.file?.let { f ->
                Line("端末に保存", icon = Icons.Rounded.Download, onClick = { onClose(); context.run("保存しました") { Media.save(context, f) } })
                Line("ほかのアプリに共有", icon = Icons.Rounded.Share, onClick = { onClose(); context.run { Media.share(context, f) } })
            }
            if (mine && canPost && m.sticker == null && !m.forwarded) Line("編集", icon = Icons.Rounded.Edit, onClick = { onClose(); composer.startEdit(m) })
            Line(fullTime(m.createdAt) + if (m.editedAt != null) "（編集済み）" else "", detail = if (mine) "既読 ${Store.readers(m).size}人" else null, icon = Icons.Rounded.Visibility, titleColor = MaterialTheme.colorScheme.onSurfaceVariant)
            if (mine) Line("送信を取り消す", detail = "全員のトークから消えます", icon = Icons.Rounded.Delete, tint = MaterialTheme.colorScheme.error, titleColor = MaterialTheme.colorScheme.error, onClick = {
                onClose()
                Dialogs.ask("このメッセージを取り消しますか？", "全員のトークから消えます。元には戻せません。", "取り消す", true) { context.run { Store.delete(m) } }
            })
            Spacer(Modifier.height(10.dp))
        }
    }
}

fun Context.copy(text: String) {
    getSystemService(ClipboardManager::class.java).setPrimaryClip(ClipData.newPlainText("PeerLINE", text))
    if (android.os.Build.VERSION.SDK_INT < 33) toast("コピーしました")
}

// ===== スタンプ =====
@OptIn(ExperimentalFoundationApi::class, ExperimentalMaterial3Api::class)
@Composable
fun StickerPanel(onSend: (String) -> Unit) {
    val context = LocalContext.current
    var error by remember { mutableStateOf<String?>(null) }
    var adding by remember { mutableStateOf<Uri?>(null) }
    val pick = rememberLauncherForActivityResult(ActivityResultContracts.PickVisualMedia()) { adding = it }
    LaunchedEffect(Unit) { try { Store.loadStickers() } catch (e: Exception) { if (e is kotlinx.coroutines.CancellationException) throw e; if (Store.stickers == null) error = e.userText() } }
    val list = Store.stickers
    Box(Modifier.fillMaxWidth().height(300.dp).background(MaterialTheme.colorScheme.surfaceContainerLow)) {
        when {
            list == null && error != null -> Text(error!!, Modifier.align(Alignment.Center).padding(24.dp), color = MaterialTheme.colorScheme.onSurfaceVariant)
            list == null -> CircularProgressIndicator(Modifier.align(Alignment.Center))
            else -> LazyVerticalGrid(GridCells.Adaptive(82.dp), Modifier.fillMaxSize(), contentPadding = PaddingValues(10.dp), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                if (Store.stickersEnabled && !Store.restricted("stickerRegister")) item("add") {
                    Column(Modifier.aspectRatio(1f).clip(RoundedCornerShape(16.dp)).background(MaterialTheme.colorScheme.surfaceContainerHighest).clickable { pick.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly)) }, Arrangement.Center, Alignment.CenterHorizontally) {
                        Icon(Icons.Rounded.Add, null); Text("登録", style = MaterialTheme.typography.labelMedium)
                    }
                }
                items(list, { it.id }) { s ->
                    AsyncImage("${Api.BASE}/peerapi/stickers/${s.id}", "${s.by}さんのスタンプ", Modifier.aspectRatio(1f).clip(RoundedCornerShape(16.dp)).combinedClickable(
                        onLongClick = if (s.canDelete) { { Dialogs.ask("このスタンプを削除しますか？", "送信済みのトークからも消えます。", "削除する", true) { context.run("削除しました") { Store.deleteSticker(s.id) } } } } else null) { onSend(s.id) }.padding(4.dp))
                }
            }
        }
    }
    adding?.let { uri ->
        var busy by remember { mutableStateOf(false) }
        ModalBottomSheet({ if (!busy) adding = null }) {
            Column(Modifier.fillMaxWidth().padding(24.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                AsyncImage(uri, null, Modifier.size(160.dp))
                Text("登録したスタンプは、全員が使えるようになります。不適切な内容がないか、自動で確認します。", Modifier.padding(vertical = 16.dp), textAlign = TextAlign.Center, color = MaterialTheme.colorScheme.onSurfaceVariant)
                Button({ busy = true; context.run("登録しました") { try { Store.addSticker(Media.sticker(context, uri)); adding = null } finally { busy = false } } }, enabled = !busy) { Text(if (busy) "画像を確認中…" else "登録する") }
            }
        }
    }
}

// ===== プロフィール =====
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ProfileSheet(user: String, onClose: () -> Unit) {
    val context = LocalContext.current
    ModalBottomSheet(onClose) {
        Column(Modifier.fillMaxWidth().padding(horizontal = 24.dp).padding(bottom = 28.dp).navigationBarsPadding(), horizontalAlignment = Alignment.CenterHorizontally) {
            ProfileHead(user)
            if (user == Store.me?.username || user == Store.bot) return@Column
            val dm = Store.rooms.values.firstOrNull { !it.isGroup && Store.peer(it) == user }
            val blocked = user in Store.blocks
            Row(Modifier.padding(top = 18.dp), Arrangement.spacedBy(10.dp)) {
                Button({ onClose(); context.run { Nav.chat(Store.startDm(user)) } }) { Icon(Icons.AutoMirrored.Rounded.Chat, null, Modifier.padding(end = 8.dp).size(18.dp)); Text("トーク") }
                if (dm != null && !blocked) FilledTonalButton({ onClose(); startCall(context, dm) }) { Icon(Icons.Rounded.Call, null, Modifier.padding(end = 8.dp).size(18.dp)); Text("通話") }
            }
            TextButton({ onClose(); askBlock(context, user, !blocked) }, Modifier.padding(top = 8.dp)) { Text(if (blocked) "ブロックを解除" else "ブロックする", color = if (blocked) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.error) }
        }
    }
}

fun askBlock(context: Context, user: String, on: Boolean) {
    if (!on) return context.run("ブロックを解除しました") { Store.block(user, false) }
    Dialogs.ask("${Store.name(user)}さんをブロックしますか？", "個人トークの送受信ができなくなり、グループでの発言も自分には表示されなくなります。相手には知らされません。", "ブロックする", true) { context.run("ブロックしました") { Store.block(user, true) } }
}

@Composable
private fun ProfileHead(user: String) {
    val context = LocalContext.current
    UserAvatar(user, 96.dp, dot = true)
    NameText(user, Store.name(user), MaterialTheme.typography.headlineSmall, Modifier.padding(top = 12.dp), inList = true)
    Text("ID: $user", Modifier.clip(CircleShape).clickable(onClickLabel = "IDをコピー") { context.copy(user) }.padding(horizontal = 8.dp, vertical = 2.dp), color = MaterialTheme.colorScheme.onSurfaceVariant)
    Text(if (user == Store.me?.username) "オンライン" else presenceText(user), style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
}

// ===== トークの情報 =====
@Composable
fun RoomInfoScreen(roomId: String) {
    val room = Store.rooms[roomId] ?: run { LaunchedEffect(Unit) { Nav.home() }; return }
    val context = LocalContext.current
    var profile by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }
    val pickIcon = rememberLauncherForActivityResult(ActivityResultContracts.PickVisualMedia()) { uri -> if (uri != null) { busy = true; context.run("アイコンを変更しました") { try { Store.setIcon(uri, roomId) } finally { busy = false } } } }
    val photos = Store.messages[roomId].orEmpty().filter { it.file?.isImage == true }.asReversed()
    Page(if (room.isGroup) "グループの情報" else "プロフィール", { Nav.back() }) { pad ->
        LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(top = pad.calculateTopPadding(), bottom = pad.calculateBottomPadding() + 24.dp)) {
            item {
                Column(Modifier.fillMaxWidth().padding(vertical = 16.dp, horizontal = 24.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                    if (room.isGroup) {
                        Box {
                            RoomAvatar(room, 96.dp, Modifier.clip(CircleShape).clickable(!busy, onClickLabel = "アイコンを変更") { pickIcon.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly)) })
                            Box(Modifier.align(Alignment.BottomEnd).size(30.dp).clip(CircleShape).background(MaterialTheme.colorScheme.primary), Alignment.Center) { if (busy) CircularProgressIndicator(Modifier.size(18.dp), MaterialTheme.colorScheme.onPrimary, 2.dp) else Icon(Icons.Rounded.PhotoCamera, null, Modifier.size(18.dp), MaterialTheme.colorScheme.onPrimary) }
                        }
                        Text(room.name.orEmpty(), Modifier.padding(top = 12.dp), style = MaterialTheme.typography.headlineSmall, textAlign = TextAlign.Center)
                        Text("${room.members.size}人のメンバー", color = MaterialTheme.colorScheme.onSurfaceVariant)
                    } else ProfileHead(Store.peer(room))
                }
            }
            if (photos.isNotEmpty()) item {
                SectionTitle("最近の写真")
                LazyRow(contentPadding = PaddingValues(horizontal = 16.dp), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    items(photos.take(30), { it.id }) { m -> AsyncImage(m.file!!.url, m.file.name, Modifier.size(96.dp).clip(RoundedCornerShape(12.dp)).clickable { Nav.viewer = ViewerRequest(m, m.file) }, contentScale = androidx.compose.ui.layout.ContentScale.Crop) }
                }
            }
            item {
                val muted = roomId in Store.muted
                val pinned = roomId in Store.pinned
                Spacer(Modifier.height(8.dp))
                Line("通知をオフにする", detail = "自分へのメンションだけ知らせます", icon = Icons.Rounded.NotificationsOff, onClick = { context.run { Store.mute(roomId, !muted) } }) { Switch(muted, { context.run { Store.mute(roomId, it) } }) }
                Line("一覧の上に固定する", icon = Icons.Rounded.PushPin, onClick = { context.run { Store.pin(roomId, !pinned) } }) { Switch(pinned, { context.run { Store.pin(roomId, it) } }) }
                if (!room.isGroup && Store.peer(room) != Store.bot) {
                    val user = Store.peer(room)
                    val blocked = user in Store.blocks
                    Line(if (blocked) "ブロックを解除" else "ブロックする", icon = Icons.Rounded.Block, tint = MaterialTheme.colorScheme.error, titleColor = MaterialTheme.colorScheme.error, onClick = { askBlock(context, user, !blocked) })
                }
            }
            if (room.isGroup) {
                item { SectionTitle("メンバー"); Line("メンバーを追加", icon = Icons.Rounded.GroupAdd, tint = MaterialTheme.colorScheme.primary, titleColor = MaterialTheme.colorScheme.primary, onClick = { Nav.open(Screen.PickMembers(roomId)) }) }
                items(room.members.sortedWith(compareByDescending<String> { Store.isOnline(it) }.thenBy { Store.name(it).lowercase() }), { it }) { u -> UserLine(u, onClick = { profile = u }) }
                item {
                    HorizontalDivider(Modifier.padding(vertical = 8.dp))
                    Line("グループを退出", icon = Icons.AutoMirrored.Rounded.Logout, tint = MaterialTheme.colorScheme.error, titleColor = MaterialTheme.colorScheme.error, onClick = {
                        Dialogs.ask("「${room.name}」を退出しますか？", "もう一度入るには、メンバーに追加してもらう必要があります。", "退出する", true) { context.run("退出しました") { Store.leaveGroup(roomId) } }
                    })
                }
            }
        }
    }
    profile?.let { ProfileSheet(it) { profile = null } }
}

// ===== 相手を選ぶ画面 =====
@Composable
fun PickMembersScreen(roomId: String?) {
    val scope = rememberCoroutineScope()
    val context = LocalContext.current
    val current = roomId?.let { Store.rooms[it]?.members }.orEmpty()
    var name by remember { mutableStateOf("") }
    var extra by remember { mutableStateOf("") }
    var picked by remember { mutableStateOf(emptyList<String>()) }
    var busy by remember { mutableStateOf(false) }
    // 友だちのほかに、同じグループにいる人も選べる
    val people = remember(Store.rooms.size) { (Store.friends() + Store.rooms.values.flatMap { it.members }).distinct().filter { it != Store.me?.username && it != Store.bot && it !in current && it !in Store.blocks } }
    val q = extra.trim().lowercase()
    val shown = people.filter { q.isEmpty() || q in it || q in Store.name(it).lowercase() }
    val submit = {
        busy = true
        scope.launch {
            try {
                if (roomId == null) { val id = Store.createGroup(name.trim(), picked); Nav.chat(id) } else { Store.addMembers(roomId, picked); context.toast("追加しました"); Nav.back() }
            } catch (e: Exception) { context.toast(e.userText()) }
            busy = false
        }
        Unit
    }
    Page(if (roomId == null) "グループを作る" else "メンバーを追加", { Nav.back() }, {
        TextButton({ submit() }, enabled = !busy && picked.isNotEmpty() && (roomId != null || name.isNotBlank())) { Text((if (roomId == null) "作成" else "追加") + if (picked.isEmpty()) "" else "（${picked.size}）") }
    }) { pad ->
        Column(Modifier.padding(pad).imePadding()) {
            if (roomId == null) OutlinedTextField(name, { name = it.take(30) }, Modifier.fillMaxWidth().padding(horizontal = 16.dp), label = { Text("グループ名") }, singleLine = true)
            OutlinedTextField(extra, { extra = it.take(30) }, Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp), label = { Text("名前で探す、またはIDを入力") }, singleLine = true)
            if (picked.isNotEmpty()) LazyRow(contentPadding = PaddingValues(horizontal = 16.dp, vertical = 6.dp), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                items(picked, { it }) { u -> Column(Modifier.clip(RoundedCornerShape(12.dp)).clickable(onClickLabel = "外す") { picked = picked - u }, horizontalAlignment = Alignment.CenterHorizontally) { UserAvatar(u, 46.dp); Text(Store.name(u).take(6), style = MaterialTheme.typography.labelSmall) } }
            }
            LazyColumn(Modifier.fillMaxSize()) {
                if (q.matches(Regex("[a-z0-9_-]{3,20}")) && q !in people && q !in picked && q !in current) item { Line("ID「$q」を選ぶ", icon = Icons.Rounded.Add, onClick = { picked = picked + q; extra = "" }) }
                items(shown, { it }) { u ->
                    val on = u in picked
                    UserLine(u, detail = "ID: $u", onClick = { picked = if (on) picked - u else picked + u }) { Checkbox(on, null) }
                }
            }
        }
    }
}

@Composable
private fun RoomPicker(title: String, max: Int, onSend: (List<String>) -> Unit) {
    var picked by remember { mutableStateOf(emptyList<String>()) }
    var query by remember { mutableStateOf("") }
    val q = query.trim().lowercase()
    val rooms = sortedRooms().filter { r -> Store.canPost(r) && (q.isEmpty() || q in Store.title(r).lowercase() || r.members.any { it != Store.me?.username && q in it }) }
    Page(title, { Nav.back() }, { TextButton({ onSend(picked) }, enabled = picked.isNotEmpty()) { Icon(Icons.AutoMirrored.Rounded.Send, null, Modifier.padding(end = 6.dp).size(18.dp)); Text("送信" + if (picked.size > 1) "（${picked.size}）" else "") } }) { pad ->
        Column(Modifier.padding(pad).imePadding()) {
            OutlinedTextField(query, { query = it }, Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 6.dp), label = { Text("トークを探す") }, singleLine = true)
            LazyColumn(Modifier.fillMaxSize()) {
                items(rooms, { it.id }) { r ->
                    val on = r.id in picked
                    Row(Modifier.fillMaxWidth().clickable { picked = if (on) picked - r.id else if (max == 1) listOf(r.id) else (picked + r.id).take(max) }.padding(horizontal = 16.dp, vertical = 9.dp), verticalAlignment = Alignment.CenterVertically) {
                        RoomAvatar(r, 46.dp)
                        NameText(if (r.isGroup) null else Store.peer(r), Store.title(r), MaterialTheme.typography.bodyLarge, Modifier.weight(1f).padding(horizontal = 14.dp), inList = true)
                        Checkbox(on, null)
                    }
                }
            }
        }
    }
}

@Composable
fun ForwardScreen(m: Msg) {
    val context = LocalContext.current
    RoomPicker("転送先を選ぶ", 10) { rooms ->
        Nav.back()
        context.run { val failed = Store.forward(m, rooms); context.toast(failed?.let { "送れなかったトークがあります\n$it" } ?: "転送しました") }
    }
}

/** ほかのアプリの「共有」から来たとき。1つなら、送る前に中身を確かめられるよう、入力欄に入れて開く */
@Composable
fun ShareScreen() {
    RoomPicker("送り先を選ぶ", 10) { rooms ->
        val text = Nav.sharedText.orEmpty()
        val files = Nav.sharedFiles
        if (rooms.size == 1) {
            if (text.isNotEmpty()) Store.saveDraft(rooms[0], listOf(Store.draft(rooms[0]), text).filter { it.isNotBlank() }.joinToString("\n"))
            Nav.attachTo = rooms[0] to files
            Nav.home()
            Nav.chat(rooms[0])
        } else {
            rooms.forEach { Store.send(it, text, attachments = files) }
            Nav.home()
        }
        Nav.sharedText = null
        Nav.sharedFiles = emptyList()
    }
}
