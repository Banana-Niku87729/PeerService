package com.rec877.peerline

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.NavigationBarItemDefaults
import androidx.compose.material3.FilterChipDefaults
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.Chat
import androidx.compose.material.icons.automirrored.rounded.Chat
import androidx.compose.material.icons.outlined.People
import androidx.compose.material.icons.outlined.Settings
import androidx.compose.material.icons.rounded.Add
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.GroupAdd
import androidx.compose.material.icons.rounded.MarkChatRead
import androidx.compose.material.icons.rounded.NotificationsOff
import androidx.compose.material.icons.rounded.People
import androidx.compose.material.icons.rounded.PersonAdd
import androidx.compose.material.icons.rounded.PushPin
import androidx.compose.material.icons.rounded.Search
import androidx.compose.material.icons.rounded.Settings
import androidx.compose.material3.Badge
import androidx.compose.material3.BadgedBox
import androidx.compose.material3.Button
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.FloatingActionButton
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextField
import androidx.compose.material3.TextFieldDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.launch

fun sortedRooms() = Store.rooms.values.sortedWith(compareByDescending<Room> { it.id in Store.pinned }.thenByDescending { it.last?.createdAt ?: it.createdAt })

@Composable
fun HomeScreen() {
    var tab by rememberSaveable { mutableIntStateOf(1) }
    val unread by remember { derivedStateOf { Store.rooms.values.sumOf { if (it.id in Store.muted && !it.mentioned) 0 else it.unread } } }
    Scaffold(
        bottomBar = {
            val season = SeasonChoice.active
            NavigationBar(if (season != null) Modifier.stripes(season.rail) else Modifier, containerColor = if (season != null) Color.Transparent else MaterialTheme.colorScheme.surfaceContainer) {
                val me = Store.me
                val colors = if (season == null) NavigationBarItemDefaults.colors() else NavigationBarItemDefaults.colors(
                    selectedIconColor = if (season == Season.NEWYEAR) season.head[1] else season.onAccent, selectedTextColor = Color.White, indicatorColor = if (season == Season.NEWYEAR) season.text else season.accent, unselectedIconColor = Color.White.copy(alpha = 0.85f), unselectedTextColor = Color.White.copy(alpha = 0.85f))
                listOf(
                    Triple("友だち", Icons.Outlined.People, Icons.Rounded.People),
                    Triple("トーク", Icons.AutoMirrored.Outlined.Chat, Icons.AutoMirrored.Rounded.Chat),
                    Triple("設定", Icons.Outlined.Settings, Icons.Rounded.Settings),
                ).forEachIndexed { i, (label, off, on) ->
                    NavigationBarItem(tab == i, { tab = i }, label = { Text(label) }, colors = colors, icon = {
                        BadgedBox({
                            if (i == 1 && unread > 0) Badge { Text(if (unread > 99) "99+" else "$unread") }
                            if (i == 2 && (me?.adminTodo ?: 0) > 0) Badge()
                        }) { Icon(if (tab == i) on else off, null) }
                    })
                }
            }
        },
    ) { pad ->
        Box(Modifier.padding(bottom = pad.calculateBottomPadding())) {
            when (tab) { 0 -> FriendsTab(); 1 -> RoomsTab(); else -> SettingsTab() }
        }
    }
}

@Composable
private fun SearchField(value: String, onChange: (String) -> Unit, hint: String) {
    TextField(value, onChange, Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 6.dp), placeholder = { Text(hint) }, singleLine = true, shape = CircleShape,
        leadingIcon = { Icon(Icons.Rounded.Search, null) },
        trailingIcon = { if (value.isNotEmpty()) IconButton({ onChange("") }) { Icon(Icons.Rounded.Close, "消す") } },
        keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
        colors = TextFieldDefaults.colors(focusedIndicatorColor = Color.Transparent, unfocusedIndicatorColor = Color.Transparent,
            focusedContainerColor = MaterialTheme.colorScheme.surfaceContainerHigh, unfocusedContainerColor = MaterialTheme.colorScheme.surfaceContainerHigh))
}

@Composable
fun TabTitle(text: String, actions: @Composable () -> Unit = {}) = SeasonHead { season ->
    Row(Modifier.fillMaxWidth().statusBarsPadding().padding(start = 20.dp, end = 8.dp, top = 6.dp).heightIn(min = 52.dp), verticalAlignment = Alignment.CenterVertically) {
        Text(if (season != null) "${season.icon} $text" else text, Modifier.weight(1f), style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.Bold, color = season?.text ?: Color.Unspecified)
        CompositionLocalProvider(LocalContentColor provides if (season != null) Color.White else LocalContentColor.current) { actions() }
    }
}

// ===== トーク =====
@OptIn(ExperimentalFoundationApi::class, ExperimentalMaterial3Api::class)
@Composable
private fun RoomsTab() {
    var query by rememberSaveable { mutableStateOf("") }
    var filter by rememberSaveable { mutableIntStateOf(0) }
    var menuFor by remember { mutableStateOf<String?>(null) }
    var creating by remember { mutableStateOf(false) }
    val list = rememberLazyListState()
    val season = SeasonChoice.active
    val chips = if (season == null) FilterChipDefaults.filterChipColors() else FilterChipDefaults.filterChipColors(selectedContainerColor = season.accent, selectedLabelColor = season.onAccent)
    val rooms by remember {
        derivedStateOf {
            val q = query.trim().lowercase()
            sortedRooms().filter { r ->
                (filter == 0 || filter == 1 && r.unread > 0 || filter == 2 && !r.isGroup || filter == 3 && r.isGroup) &&
                    (q.isEmpty() || q in Store.title(r).lowercase() || r.members.any { it != Store.me?.username && (q in it || q in Store.name(it).lowercase()) })
            }
        }
    }
    Scaffold(
        floatingActionButton = { FloatingActionButton({ creating = true }, containerColor = season?.accent ?: MaterialTheme.colorScheme.primary, contentColor = season?.onAccent ?: MaterialTheme.colorScheme.onPrimary) { Icon(Icons.Rounded.Add, "新しいトーク") } },
        contentWindowInsets = WindowInsets(0),
    ) { pad ->
        Column(Modifier.padding(pad)) {
            TabTitle("トーク")
            ConnectionBar()
            UpdateCard()
            SearchField(query, { query = it }, "名前やIDで検索")
            Row(Modifier.horizontalScroll(rememberScrollState()).padding(horizontal = 16.dp), Arrangement.spacedBy(8.dp)) {
                listOf("すべて", "未読", "個人", "グループ").forEachIndexed { i, label -> FilterChip(filter == i, { filter = i }, { Text(label) }, colors = chips) }
            }
            if (rooms.isEmpty()) {
                if (Store.rooms.isEmpty()) Empty("トークはまだありません", "友だちのIDを入力すると、トークを始められます。") { Button({ creating = true }) { Text("トークを始める") } }
                else Empty(if (filter == 1 && query.isBlank()) "未読はありません" else "見つかりませんでした", if (filter == 1 && query.isBlank()) "すべて読み終わっています。" else "別の言葉や条件で試してください。")
            } else LazyColumn(Modifier.fillMaxSize(), list, contentPadding = PaddingValues(top = 6.dp, bottom = 88.dp)) {
                items(rooms, { it.id }) { r -> RoomRow(r, Modifier.animateItem().combinedClickable(onLongClick = { menuFor = r.id }) { Nav.chat(r.id) }) }
            }
        }
    }
    menuFor?.let { id -> Store.rooms[id]?.let { RoomMenu(it) { menuFor = null } } }
    if (creating) NewTalkSheet { creating = false }
}

/** つながっていないときだけ出す */
@Composable
fun ConnectionBar() {
    var show by remember { mutableStateOf(false) }
    val ok = Store.connected
    LaunchedEffect(ok) { if (ok) show = false else { kotlinx.coroutines.delay(2500); show = true } }
    AnimatedVisibility(show) {
        Text("オフラインです。つながり次第、更新します", Modifier.fillMaxWidth().background(MaterialTheme.colorScheme.surfaceContainerHighest).padding(horizontal = 20.dp, vertical = 6.dp), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}

@Composable
fun RoomRow(r: Room, modifier: Modifier = Modifier) {
    val c = MaterialTheme.colorScheme
    val muted = r.id in Store.muted
    Row(modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 10.dp), verticalAlignment = Alignment.CenterVertically) {
        RoomAvatar(r, 54.dp)
        Column(Modifier.weight(1f).padding(start = 14.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Row(Modifier.weight(1f), verticalAlignment = Alignment.CenterVertically) {
                    NameText(if (r.isGroup) null else Store.peer(r), Store.title(r), MaterialTheme.typography.bodyLarge.copy(fontWeight = if (r.unread > 0) FontWeight.Bold else FontWeight.Medium), Modifier.weight(1f, false), inList = true)
                    if (r.isGroup) Text(" ${r.members.size}", color = c.onSurfaceVariant, style = MaterialTheme.typography.bodyMedium)
                    if (muted) Icon(Icons.Rounded.NotificationsOff, "通知オフ", Modifier.padding(start = 4.dp).size(15.dp), c.onSurfaceVariant)
                }
                Text(r.last?.let { listTime(it.createdAt) }.orEmpty(), Modifier.padding(start = 8.dp), style = MaterialTheme.typography.bodySmall, color = if (r.unread > 0 && !muted) c.primary else c.onSurfaceVariant)
            }
            Row(Modifier.padding(top = 3.dp), verticalAlignment = Alignment.CenterVertically) {
                val draft = Store.draft(r.id)
                val waiting = Store.outbox.lastOrNull { it.roomId == r.id }
                val text = when {
                    waiting?.error != null -> "送信できませんでした"
                    waiting != null -> "送信中…"
                    draft.isNotBlank() -> "下書き: ${draft.replace('\n', ' ')}"
                    r.last == null -> "メッセージはまだありません"
                    r.last.sender == Store.me?.username -> "自分: ${r.last.summary}"
                    r.isGroup -> "${Store.name(r.last.sender)}: ${r.last.summary}"
                    else -> r.last.summary
                }
                Text(text, Modifier.weight(1f), style = MaterialTheme.typography.bodyMedium, maxLines = 1, overflow = TextOverflow.Ellipsis,
                    color = if (waiting?.error != null) c.error else if (r.unread > 0) c.onSurface else c.onSurfaceVariant)
                if (r.id in Store.pinned) Icon(Icons.Rounded.PushPin, "ピン留め中", Modifier.padding(start = 6.dp).size(16.dp), c.onSurfaceVariant)
                if (r.mentioned) Box(Modifier.padding(start = 6.dp).size(22.dp).clip(CircleShape).background(c.primary), Alignment.Center) { Text("@", color = c.onPrimary, fontWeight = FontWeight.Bold, style = MaterialTheme.typography.labelMedium) }
                if (r.unread > 0) Box(Modifier.padding(start = 6.dp)) { CountBadge(r.unread, muted && !r.mentioned) }
            }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun RoomMenu(r: Room, onClose: () -> Unit) {
    val context = LocalContext.current
    val pinned = r.id in Store.pinned
    val muted = r.id in Store.muted
    ModalBottomSheet(onClose) {
        Row(Modifier.padding(horizontal = 20.dp).padding(bottom = 10.dp), verticalAlignment = Alignment.CenterVertically) {
            RoomAvatar(r, 40.dp)
            NameText(if (r.isGroup) null else Store.peer(r), Store.title(r), MaterialTheme.typography.titleMedium, Modifier.padding(start = 14.dp), inList = true)
        }
        Line(if (pinned) "ピン留めを外す" else "上に固定する", icon = Icons.Rounded.PushPin, onClick = { onClose(); context.run { Store.pin(r.id, !pinned) } })
        Line(if (muted) "通知をオンにする" else "通知をオフにする", icon = Icons.Rounded.NotificationsOff, onClick = { onClose(); context.run { Store.mute(r.id, !muted) } })
        if (r.unread > 0) Line("既読にする", icon = Icons.Rounded.MarkChatRead, onClick = { onClose(); context.run { Api.post("/rooms/${enc(r.id)}/read"); Store.reload() } })
        Line(if (r.isGroup) "グループの情報" else "プロフィール", icon = Icons.Rounded.People, onClick = { onClose(); Nav.open(Screen.RoomInfo(r.id)) })
        Box(Modifier.navigationBarsPadding())
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun NewTalkSheet(onClose: () -> Unit) {
    val scope = rememberCoroutineScope()
    var id by remember { mutableStateOf("") }
    var error by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }
    val focus = remember { FocusRequester() }
    val add = add@{
        val user = id.trim().lowercase()
        if (busy || user.isEmpty()) return@add
        busy = true; error = null
        scope.launch { try { val room = Store.startDm(user); onClose(); Nav.chat(room) } catch (e: Exception) { error = e.userText() }; busy = false }
        Unit
    }
    ModalBottomSheet(onClose) {
        Column(Modifier.padding(horizontal = 20.dp)) {
            Text("友だちを追加", style = MaterialTheme.typography.titleLarge)
            Row(Modifier.padding(top = 12.dp), verticalAlignment = Alignment.CenterVertically) {
                OutlinedTextField(id, { id = it.take(20); error = null }, Modifier.weight(1f).focusRequester(focus), label = { Text("友だちのID") }, singleLine = true, isError = error != null,
                    supportingText = error?.let { { Text(it) } },
                    keyboardOptions = KeyboardOptions(KeyboardCapitalization.None, false, KeyboardType.Ascii, ImeAction.Done), keyboardActions = KeyboardActions(onDone = { add() }))
                Button({ add() }, Modifier.padding(start = 12.dp), enabled = !busy && id.isNotBlank()) { Text("追加") }
            }
        }
        Line("グループを作る", Modifier.padding(top = 8.dp), "友だちを選んで、みんなで話す", Icons.Rounded.GroupAdd, onClick = { onClose(); Nav.open(Screen.PickMembers(null)) })
        Box(Modifier.navigationBarsPadding().padding(bottom = 12.dp))
    }
}

// ===== 友だち =====
@Composable
private fun FriendsTab() {
    var query by rememberSaveable { mutableStateOf("") }
    var adding by remember { mutableStateOf(false) }
    var profile by remember { mutableStateOf<String?>(null) }
    val q = query.trim().lowercase()
    val friends = Store.friends().filter { q.isEmpty() || q in it || q in Store.name(it).lowercase() }
    val (online, offline) = friends.partition { Store.isOnline(it) }
    val groups = sortedRooms().filter { it.isGroup && (q.isEmpty() || q in it.name.orEmpty().lowercase()) }
    Column(Modifier.fillMaxSize()) {
        TabTitle("友だち") { IconButton({ adding = true }) { Icon(Icons.Rounded.PersonAdd, "友だちを追加") } }
        SearchField(query, { query = it }, "名前やIDで検索")
        if (friends.isEmpty() && groups.isEmpty()) Empty(if (q.isEmpty()) "友だちはまだいません" else "見つかりませんでした", if (q.isEmpty()) "IDを教えてもらって、追加してみましょう。" else "別の言葉で試してください。") { if (q.isEmpty()) Button({ adding = true }) { Text("友だちを追加") } }
        else LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = 24.dp)) {
            for ((label, users) in listOf("オンライン" to online, "友だち" to offline)) {
                if (users.isEmpty()) continue
                item(label) { SectionTitle("$label ${users.size}") }
                items(users, { "u:$it" }) { u -> UserLine(u, onClick = { profile = u }) }
            }
            if (groups.isNotEmpty()) {
                item("groups") { SectionTitle("グループ ${groups.size}") }
                items(groups, { it.id }) { g ->
                    Surface(onClick = { Nav.chat(g.id) }) {
                        Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 9.dp), verticalAlignment = Alignment.CenterVertically) {
                            RoomAvatar(g, 46.dp)
                            Column(Modifier.padding(start = 14.dp)) {
                                Text(g.name.orEmpty(), style = MaterialTheme.typography.bodyLarge, fontWeight = FontWeight.Medium, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                Text("${g.members.size}人", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                            }
                        }
                    }
                }
            }
        }
    }
    if (adding) NewTalkSheet { adding = false }
    profile?.let { ProfileSheet(it) { profile = null } }
}
