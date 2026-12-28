package com.rec877.peerline

import android.content.Context
import android.content.SharedPreferences
import android.net.Uri
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaTypeOrNull
import okhttp3.MultipartBody
import okhttp3.RequestBody
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.IOException
import java.util.concurrent.atomic.AtomicLong

enum class Session { LOADING, LOGGED_OUT, ACTIVE }

/** 着信。group なら、同じグループの通話に参加する */
data class IncomingCall(val id: String, val roomId: String, val from: String, val group: Boolean)

/** 開いているトークの外で届いた新着を、画面の上に出す */
data class Banner(val roomId: String, val title: String, val body: String, val sender: String)

/**
 * アプリの状態と、サーバーとのやり取り。すべてメインスレッドから使う。
 * サーバーから届いた内容は端末に保存し、次に開いたときは通信を待たずに表示する。
 */
object Store {
    val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private lateinit var app: Context
    lateinit var prefs: SharedPreferences
        private set

    var session by mutableStateOf(Session.LOADING); private set
    var logoutMessage by mutableStateOf<String?>(null)
    var me by mutableStateOf<Me?>(null); private set
    var bot by mutableStateOf<String?>(null); private set
    var connected by mutableStateOf(false); private set
    var limits by mutableStateOf(Limits(5L shl 20, 5L shl 20, 5L shl 20)); private set
    var serverVersion by mutableStateOf(""); private set
    val avatars = mutableStateMapOf<String, String?>()
    val names = mutableStateMapOf<String, String>()
    val presence = mutableStateMapOf<String, Presence>()
    val rooms = mutableStateMapOf<String, Room>()
    val messages = mutableStateMapOf<String, List<Msg>>()
    val hasMore = mutableStateMapOf<String, Boolean>()
    val outbox = mutableStateListOf<Pending>()
    var verified by mutableStateOf(emptySet<String>()); private set
    var eugenol by mutableStateOf(emptySet<String>()); private set
    var xmasBadge by mutableStateOf(emptySet<String>()); private set
    var blocks by mutableStateOf(emptyList<String>()); private set
    var muted by mutableStateOf(emptySet<String>()); private set
    var pinned by mutableStateOf(emptySet<String>()); private set
    var stickers by mutableStateOf<List<Sticker>?>(null); private set
    var stickersEnabled by mutableStateOf(true); private set
    var incoming by mutableStateOf<IncomingCall?>(null)
    var banner by mutableStateOf<Banner?>(null)

    /** 今見ているトーク(アプリが前面のときだけ、届いたものを既読にする) */
    var activeRoom: String? = null
    var foreground = false
        private set
    private val drafts = HashMap<String, String>()
    private val fresh = HashSet<String>() // この接続中に、最新のメッセージを取得済みのトーク

    fun init(context: Context) {
        app = context
        prefs = context.getSharedPreferences("settings", Context.MODE_PRIVATE)
        if (Api.jar.value("session") == null) session = Session.LOGGED_OUT
        else {
            val cached = readCache("bootstrap")
            if (cached != null) runCatching { applyBootstrap(JSONObject(cached)); session = Session.ACTIVE }
        }
    }

    // ===== 表示に使う名前など =====
    fun name(user: String) = names[user] ?: user
    fun peer(room: Room) = room.members.firstOrNull { it != me?.username } ?: room.members.firstOrNull().orEmpty()
    fun title(room: Room) = if (room.isGroup) room.name.orEmpty() else name(peer(room))
    fun roomIcon(room: Room) = if (room.isGroup) room.icon else avatars[peer(room)]
    fun isOnline(user: String) = presence[user]?.online == true
    fun canPost(room: Room) = room.isGroup || peer(room).let { it !in blocks && it != bot }
    fun readers(m: Msg) = rooms[m.roomId]?.let { r -> r.members.filter { it != m.sender && (r.reads[it] ?: 0) >= m.id } }.orEmpty()
    fun friends() = rooms.values.filter { !it.isGroup && peer(it) != bot }.map { peer(it) }.sortedBy { name(it).lowercase() }
    fun restricted(action: String) = me?.standing?.restrictions?.contains(action) == true

    // ===== ログイン =====
    /** 失敗したら例外。2段階認証のコードが要るときは ApiError.twoFactor が true */
    suspend fun login(username: String, password: String, code: String, register: Boolean, invite: String = "") {
        Api.account = null
        Api.post(if (register) "/register" else "/login", json { put("username", username); put("password", password); put("code", code); put("invite", invite); put("keep", true) })
        enter()
    }

    private suspend fun enter() {
        clearMemory()
        logoutMessage = null
        applyBootstrap(fetchBootstrap())
        session = Session.ACTIVE
        connect()
        Push.register(app)
    }

    suspend fun logout() {
        Push.unregister(app)
        runCatching { Api.post("/logout") }
        // ほかに保存してあるアカウントがあれば、そちらへ移る
        val next = runCatching { accounts().firstOrNull() }.getOrNull()
        leave(null)
        if (next != null) runCatching { switchAccount(next.username) }
    }

    private fun leave(message: String?) {
        if (session == Session.LOGGED_OUT) return
        Api.jar.clearSession()
        dropSocket()
        cacheDir()?.deleteRecursively()
        clearMemory()
        Notify.cancelAll(app)
        logoutMessage = message
        session = Session.LOGGED_OUT
    }

    private fun clearMemory() {
        dropSocket()
        me = null
        Api.account = null
        listOf(avatars, names, presence, rooms, messages, hasMore).forEach { it.clear() }
        outbox.clear(); drafts.clear(); fresh.clear()
        stickers = null; incoming = null; banner = null; activeRoom = null
        blocks = emptyList(); muted = emptySet(); pinned = emptySet()
    }

    suspend fun accounts(): List<Account> = Api.get("/accounts").optJSONArray("accounts").objects()
        .map { Account(it.getString("username"), it.optString("name"), it.str("avatar"), it.optBoolean("current")) }

    suspend fun switchAccount(username: String) {
        Push.unregister(app)
        Api.account = null
        Api.post("/accounts/switch", json { put("username", username) })
        Notify.cancelAll(app)
        enter()
    }

    // ===== 初期データ =====
    private suspend fun fetchBootstrap() = guard { Api.get("/bootstrap") }

    private var reloading: Job? = null
    private var reloadAgain = false

    /** 一覧を取り直す。続けて呼ばれても、まとめて1回にする */
    fun reload() {
        if (reloading?.isActive == true) { reloadAgain = true; return }
        reloading = scope.launch {
            do {
                reloadAgain = false
                delay(150)
                quiet { applyBootstrap(fetchBootstrap()) }
            } while (reloadAgain)
        }
    }

    suspend fun reloadNow() = applyBootstrap(fetchBootstrap())

    private fun applyBootstrap(d: JSONObject) {
        val user = meOf(d.getJSONObject("me")).let { if (recoveryDismissed) it.copy(recoveryApproved = false) else it }
        me = user
        Api.account = user.username
        bot = d.str("bot")
        d.getJSONObject("users").let { o -> o.keys().forEach { avatars[it] = o.str(it) } }
        d.getJSONObject("names").let { o -> o.keys().forEach { names[it] = o.getString(it) } }
        applyPresence(d.getJSONObject("presence"))
        verified = d.optJSONArray("verified").strings().toSet()
        eugenol = d.optJSONArray("eugenol").strings().toSet()
        xmasBadge = d.optJSONArray("xmasBadge").strings().toSet()
        blocks = d.optJSONArray("blocks").strings()
        muted = d.optJSONArray("mutedRooms").strings().toSet()
        pinned = d.optJSONArray("pinnedRooms").strings().toSet()
        d.optJSONObject("limits")?.let { limits = Limits(it.optLong("maxFile"), it.optLong("imageLimit"), it.optLong("plainFile")) }
        applyCallPolicy(d.optJSONObject("callPolicy"))
        SeasonChoice.applyPeriods(d.optJSONArray("seasons"))
        d.optJSONObject("version")?.let { serverVersion = it.optString("name") }
        val list = d.getJSONArray("rooms").objects().map(::roomOf)
        val ids = list.map { it.id }.toSet()
        rooms.keys.filter { it !in ids }.forEach { rooms.remove(it); messages.remove(it) }
        for (r in list) {
            // 見ている最中のトークは、既読の連絡がサーバーに届く前でも0件のままにする
            rooms[r.id] = if (foreground && r.id == activeRoom) r.copy(unread = 0, mentioned = false) else r
            if (r.unread == 0) Notify.cancel(app, r.id)
        }
        writeCache("bootstrap", d.toString())
    }

    private fun applyPresence(o: JSONObject) = o.keys().forEach { u ->
        o.optJSONObject(u)?.let { presence[u] = Presence(it.optBoolean("online"), it.longOrNull("lastSeen")) }
    }

    private var policy: JSONObject? = null
    private fun applyCallPolicy(p: JSONObject?) { policy = p }

    /** 通話できない時間帯か(日本時間)。最終的な判断はサーバーが行う */
    fun callsBlockedNow(): Boolean {
        val p = policy ?: return false
        if (!p.optBoolean("enabled")) return false
        val now = java.time.ZonedDateTime.now(java.time.ZoneId.of("Asia/Tokyo"))
        val time = "%02d:%02d".format(now.hour, now.minute)
        val today = now.dayOfWeek.value % 7
        val days = p.optJSONArray("days").strings().map { it.toInt() }
        val start = p.optString("start")
        val end = p.optString("end")
        if (days.isEmpty() || start == end) return false
        if (start < end) return today in days && time >= start && time < end
        return today in days && time >= start || (today + 6) % 7 in days && time < end // 日をまたぐ設定
    }
    fun callText() = policy?.str("text") ?: "今は通話できない時間帯です。"

    // ===== リアルタイム受信 =====
    private var socket: WebSocket? = null
    private var retry = 0
    private var retryJob: Job? = null
    private var closeJob: Job? = null

    fun onForeground() {
        foreground = true
        closeJob?.cancel()
        if (session == Session.LOGGED_OUT) return
        if (socket == null) connect()
        activeRoom?.let { Notify.cancel(app, it); markRead(it) }
        Push.register(app)
    }

    /** 裏に回ったら少し待って切断する(つないだままだと、相手には「オンライン」に見え、電池も使う)。以降の新着は通知で届く */
    fun onBackground() {
        foreground = false
        closeJob = scope.launch { delay(8000); dropSocket() }
    }

    private fun dropSocket() {
        retryJob?.cancel()
        val old = socket
        socket = null
        connected = false
        fresh.clear()
        old?.close(1000, null)
    }

    fun connect() {
        if (Api.jar.value("session") == null || socket != null) return
        retryJob?.cancel()
        val ws = object : WebSocketListener() {
            override fun onOpen(webSocket: WebSocket, response: Response) = on(webSocket) {
                retry = 0
                connected = true
                quiet { reloadNow(); if (session == Session.LOADING) session = Session.ACTIVE }
                activeRoom?.let { id -> quiet { loadLatest(id) } }
                retryFailedSends()
            }
            override fun onMessage(webSocket: WebSocket, text: String) = on(webSocket) { runCatching { handle(JSONObject(text)) } }
            override fun onClosing(webSocket: WebSocket, code: Int, reason: String) { webSocket.close(1000, null) }
            override fun onClosed(webSocket: WebSocket, code: Int, reason: String) = lost(webSocket)
            override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) = lost(webSocket)
            // 切り替え前の古い接続からの連絡は無視する
            private fun on(ws: WebSocket, block: suspend () -> Unit) { scope.launch { if (ws === socket) block() } }
            private fun lost(ws: WebSocket) = on(ws) {
                socket = null
                connected = false
                fresh.clear()
                if (session == Session.LOGGED_OUT) return@on
                // ログインの期限切れやアカウントの停止なら、ここでログイン画面に戻る
                quiet { reloadNow() }
                if (foreground && session != Session.LOGGED_OUT) retryJob = scope.launch {
                    delay(minOf(30_000L, 1000L shl minOf(retry++, 5)))
                    connect()
                }
            }
        }
        socket = Api.http.newWebSocket(Api.request("/ws").build(), ws)
    }

    /** 電波が戻ったら、待たずにつなぎ直す */
    fun onNetworkBack() { if (foreground && socket == null && session != Session.LOGGED_OUT) { retry = 0; connect() } }

    private fun handle(d: JSONObject) {
        val roomId = d.str("roomId").orEmpty()
        when (d.optString("t")) {
            "message" -> receive(msgOf(d.getJSONObject("message")))
            "rooms" -> reload()
            "presence" -> applyPresence(d.getJSONObject("users"))
            "read" -> applyRead(roomId, d.getString("username"), d.getLong("lastRead"))
            "delete" -> removeLocal(roomId, d.getLong("id"))
            "edit" -> applyEdit(d)
            "reaction" -> change(roomId, d.getLong("id")) { it.copy(reactions = toggled(it.reactions, d.getString("emoji"), d.getString("username"), d.getBoolean("on"))) }
            "user" -> {
                val u = d.getString("username")
                avatars[u] = d.str("avatar")
                d.str("name")?.let { names[u] = it }
                if (u == me?.username) me = me?.copy(avatar = d.str("avatar"), name = d.str("name") ?: u)
            }
            "stickers" -> {
                d.str("deleted")?.let { gone -> messages.keys.toList().forEach { r -> messages[r] = messages[r]!!.map { if (it.sticker == gone) it.copy(stickerDeleted = true) else it } } }
                if (stickers != null) scope.launch { quiet { loadStickers() } }
            }
            "renamed" -> { messages.clear(); fresh.clear(); reload() }
            "suspended" -> leave(d.str("error"))
            "callpolicy" -> applyCallPolicy(d.optJSONObject("policy"))
            "recovery", "callflag" -> reload()
            "call" -> when (d.optString("event")) {
                "incoming" -> d.getJSONObject("call").let { c -> if (!CallState.busy) incoming = IncomingCall(c.getString("id"), c.getString("roomId"), c.getString("from"), c.optBoolean("group")) }
                "ended" -> if (incoming?.id == d.str("callId")) incoming = null
            }
        }
    }

    private val mention = Regex("(^|[^A-Za-z0-9_@./-])[@＠]([A-Za-z0-9_-]{3,20})(?![A-Za-z0-9_-])")
    fun mentionsMe(m: Msg) = !m.forwarded && mention.findAll(m.body).any { it.groupValues[2].lowercase() == me?.username }

    private fun receive(m: Msg) {
        val room = rooms[m.roomId] ?: return reload()
        if ((room.last?.id ?: 0) >= m.id && messages[m.roomId]?.any { it.id == m.id } != false) return
        messages[m.roomId]?.let { list -> if (list.none { it.id == m.id }) messages[m.roomId] = (list + m).sortedBy { it.id }; saveRoom(m.roomId) }
        val mine = m.sender == me?.username
        val viewing = foreground && activeRoom == m.roomId
        rooms[m.roomId] = room.copy(last = m, unread = if (mine || viewing) 0 else room.unread + 1, mentioned = !viewing && !mine && (room.mentioned || mentionsMe(m)))
        if (mine) return
        val notify = m.roomId !in muted || mentionsMe(m)
        if (viewing) {
            markRead(m.roomId)
            if (notify) Sounds.play(app, Sounds.RECEIVE)
        } else if (foreground && notify) {
            Sounds.play(app, Sounds.NOTIFICATION)
            banner = Banner(m.roomId, if (room.isGroup) "${name(m.sender)} ・ ${room.name}" else name(m.sender), m.summary, m.sender)
        }
    }

    private fun applyRead(roomId: String, user: String, upTo: Long) {
        val r = rooms[roomId] ?: return
        val mineAll = user == me?.username && upTo >= (r.last?.id ?: 0)
        rooms[roomId] = r.copy(reads = r.reads + (user to maxOf(r.reads[user] ?: 0, upTo)), unread = if (mineAll) 0 else r.unread, mentioned = !mineAll && r.mentioned)
        if (mineAll) Notify.cancel(app, roomId) // 自分のほかの端末で読んだ
    }

    private fun applyEdit(d: JSONObject) {
        val id = d.getLong("id")
        val body = d.str("body").orEmpty()
        change(d.getString("roomId"), id) { it.copy(body = body, subject = d.str("subject"), editedAt = d.longOrNull("editedAt")) }
        quotes(d.getString("roomId"), id) { it.copy(body = body.take(200)) }
    }

    private fun quotes(roomId: String, id: Long, edit: (Quote) -> Quote) {
        messages[roomId]?.let { list -> messages[roomId] = list.map { if (it.reply?.id == id) it.copy(reply = edit(it.reply)) else it } }
    }

    private fun change(roomId: String, id: Long, edit: (Msg) -> Msg) {
        messages[roomId]?.let { list -> messages[roomId] = list.map { if (it.id == id) edit(it) else it }; saveRoom(roomId) }
        rooms[roomId]?.let { r -> if (r.last?.id == id) rooms[roomId] = r.copy(last = edit(r.last)) }
    }

    private fun removeLocal(roomId: String, id: Long) {
        messages[roomId]?.let { list -> messages[roomId] = list.filter { it.id != id } }
        quotes(roomId, id) { Quote(id, null, "", null, false, "削除されたメッセージ") }
        saveRoom(roomId)
        if (rooms[roomId]?.last?.id == id || (rooms[roomId]?.unread ?: 0) > 0) reload()
    }

    private fun toggled(list: List<Reaction>, emoji: String, user: String, on: Boolean): List<Reaction> {
        val cleared = list.map { if (it.emoji == emoji) it.copy(users = it.users - user) else it }
        val next = if (!on) cleared else if (cleared.any { it.emoji == emoji }) cleared.map { if (it.emoji == emoji) it.copy(users = it.users + user) else it } else cleared + Reaction(emoji, listOf(user))
        return next.filter { it.users.isNotEmpty() }
    }

    // ===== メッセージの読み込み =====
    private fun page(roomId: String, d: JSONObject): List<Msg> {
        d.optJSONArray("people").objects().forEach { p -> names[p.getString("username")] = p.getString("name"); avatars[p.getString("username")] = p.str("avatar") }
        return d.getJSONArray("messages").objects().map(::msgOf)
    }

    /** トークを開く。まず端末に保存した分を出し、続けて最新を取りに行く */
    suspend fun openRoom(roomId: String) {
        if (messages[roomId] == null) {
            val saved = withContext(Dispatchers.IO) { readCache(roomKey(roomId)) }
            if (saved != null && messages[roomId] == null) runCatching {
                messages[roomId] = JSONArray(saved).objects().map(::msgOf)
                hasMore[roomId] = true
            }
        }
        if (roomId !in fresh) loadLatest(roomId)
        if (foreground && activeRoom == roomId) markRead(roomId)
    }

    private suspend fun loadLatest(roomId: String) {
        val d = guard { Api.get("/rooms/${enc(roomId)}/messages") }
        val latest = page(roomId, d)
        val old = messages[roomId].orEmpty()
        val from = latest.firstOrNull()?.id ?: 0
        // 保存した分とつながっていれば残し、間が空いていれば捨てる
        val joined = old.isNotEmpty() && old.last().id >= from && d.optBoolean("hasMore")
        messages[roomId] = if (joined) old.filter { it.id < from } + latest else latest
        if (!joined || hasMore[roomId] == null) hasMore[roomId] = d.optBoolean("hasMore")
        fresh += roomId
        saveRoom(roomId)
    }

    private val olderLock = Mutex()
    suspend fun loadOlder(roomId: String) = olderLock.withLock {
        val first = messages[roomId]?.firstOrNull() ?: return@withLock
        if (hasMore[roomId] != true) return@withLock
        val d = guard { Api.get("/rooms/${enc(roomId)}/messages?before=${first.id}") }
        val older = page(roomId, d)
        messages[roomId] = older + messages[roomId].orEmpty().filter { m -> older.none { it.id == m.id } }
        hasMore[roomId] = d.optBoolean("hasMore")
    }

    private val readSent = HashMap<String, Long>()
    fun markRead(roomId: String) {
        val r = rooms[roomId] ?: return
        if (r.unread > 0) rooms[roomId] = r.copy(unread = 0, mentioned = false)
        Notify.cancel(app, roomId)
        val upTo = messages[roomId]?.lastOrNull()?.id ?: return
        if (roomId !in fresh || upTo <= maxOf(readSent[roomId] ?: 0, r.reads[me?.username] ?: 0)) return
        readSent[roomId] = upTo
        scope.launch { try { Api.post("/rooms/${enc(roomId)}/read", json { put("upTo", upTo) }) } catch (e: Exception) { readSent.remove(roomId) } }
    }

    // ===== 送信 =====
    private val keys = AtomicLong(System.currentTimeMillis())
    private val sendLocks = HashMap<String, Mutex>()

    fun send(roomId: String, body: String, reply: Msg? = null, attachments: List<Attachment> = emptyList(), sticker: String? = null) {
        // 添付が複数なら1件ずつに分け、文章と返信は先頭に付ける
        val parts = if (attachments.isEmpty()) listOf(null) else attachments
        parts.forEachIndexed { i, a ->
            val p = Pending(keys.incrementAndGet(), roomId, if (i == 0) body else "", if (i == 0) reply else null, a, sticker)
            outbox += p
            scope.launch { deliver(p.key) }
        }
    }

    fun retrySend(key: Long) { update(key) { it.copy(error = null, progress = null) }; scope.launch { deliver(key) } }
    fun discard(key: Long) { outbox.removeAll { it.key == key } }
    private fun update(key: Long, edit: (Pending) -> Pending) { val i = outbox.indexOfFirst { it.key == key }; if (i >= 0) outbox[i] = edit(outbox[i]) }

    private val offline = HashSet<Long>() // サーバーに届く前に失敗したもの。つながったら自動で送り直す
    private fun retryFailedSends() { val list = offline.toList(); offline.clear(); list.forEach { if (outbox.any { p -> p.key == it }) retrySend(it) } }

    private suspend fun deliver(key: Long) {
        val room = outbox.firstOrNull { it.key == key }?.roomId ?: return
        sendLocks.getOrPut(room) { Mutex() }.withLock { outbox.firstOrNull { it.key == key && it.error == null }?.let { deliver(it) } }
    }

    private suspend fun deliver(p: Pending) {
        val key = p.key
        try {
            val path = "/rooms/${enc(p.roomId)}/messages"
            val d = if (p.attachment == null) Api.post(path, json { put("body", p.body); p.reply?.let { put("replyTo", it.id) }; p.sticker?.let { put("sticker", it) } })
            else {
                val ready = Media.prepare(app, p.attachment, limits)
                val form = MultipartBody.Builder().setType(MultipartBody.FORM).addFormDataPart("body", p.body)
                p.reply?.let { form.addFormDataPart("replyTo", it.id.toString()) }
                val source = Media.body(app, ready) { f -> scope.launch { update(key) { it.copy(progress = f) } } }
                if (ready.size > limits.plain) {
                    val up = Api.call("POST", "/uploads", source, mapOf("X-File-Name" to enc(ready.name)))
                    form.addFormDataPart("upload", up.getString("upload"))
                } else form.addFormDataPart("file", ready.name, source)
                Api.call("POST", path, form.build())
            }
            val m = msgOf(d.getJSONObject("message"))
            outbox.removeAll { it.key == key }
            receive(m)
            if (messages[p.roomId]?.none { it.id == m.id } == true) messages[p.roomId] = messages[p.roomId]!! + m
            Sounds.play(app, Sounds.SEND)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            // サーバーに届いた後で切れたかもしれないときは、二重に送らないよう、本人に任せる
            if (e is java.net.UnknownHostException || e is java.net.ConnectException) offline += key
            update(key) { it.copy(error = e.userText(), progress = null) }
            check(e)
        }
    }

    fun draft(roomId: String) = drafts[roomId] ?: prefs.getString("draft:$roomId", "").orEmpty()
    fun saveDraft(roomId: String, text: String) {
        drafts[roomId] = text
        prefs.edit().apply { if (text.isBlank()) remove("draft:$roomId") else putString("draft:$roomId", text) }.apply()
    }

    // ===== メッセージの操作 =====
    suspend fun edit(m: Msg, body: String) = applyEdit(guard { Api.call("PATCH", "/rooms/${enc(m.roomId)}/messages/${m.id}", jsonBody(json { put("body", body); put("subject", m.subject ?: "") })) })
    suspend fun delete(m: Msg) { guard { Api.delete("/rooms/${enc(m.roomId)}/messages/${m.id}") }; removeLocal(m.roomId, m.id) }
    suspend fun react(m: Msg, emoji: String) {
        val user = me?.username ?: return
        val on = messages[m.roomId]?.firstOrNull { it.id == m.id }?.reactions?.any { it.emoji == emoji && user in it.users } != true
        val apply = { v: Boolean -> change(m.roomId, m.id) { it.copy(reactions = toggled(it.reactions, emoji, user, v)) } }
        apply(on) // 先に画面へ反映し、断られたら戻す
        try { guard { Api.put("/rooms/${enc(m.roomId)}/messages/${m.id}/reactions", json { put("emoji", emoji); put("on", on) }) } } catch (e: Exception) { apply(!on); throw e }
    }
    /** 送れなかったトークがあれば、その理由を返す */
    suspend fun forward(m: Msg, to: List<String>): String? =
        guard { Api.post("/rooms/${enc(m.roomId)}/messages/${m.id}/forward", json { put("rooms", JSONArray(to)) }) }
            .optJSONArray("failed").objects().joinToString("\n") { f -> "${rooms[f.optString("roomId")]?.let(::title)}: ${f.optString("error")}" }.ifEmpty { null }

    // ===== トークと友だち =====
    private suspend fun after(block: suspend () -> Unit) { guard { block() }; reload() }
    suspend fun startDm(user: String): String { val id = guard { Api.post("/dm", json { put("username", user) }) }.getString("roomId"); if (rooms[id] == null) reloadNow(); return id }
    suspend fun createGroup(name: String, members: List<String>): String { val id = guard { Api.post("/groups", json { put("name", name); put("members", JSONArray(members)) }) }.getString("roomId"); reloadNow(); return id }
    suspend fun addMembers(roomId: String, members: List<String>) = after { Api.post("/rooms/${enc(roomId)}/members", json { put("members", JSONArray(members)) }) }
    suspend fun leaveGroup(roomId: String) { guard { Api.post("/rooms/${enc(roomId)}/leave") }; rooms.remove(roomId); messages.remove(roomId); reload() }
    suspend fun pin(roomId: String, on: Boolean) { pinned = if (on) pinned + roomId else pinned - roomId; after { Api.put("/rooms/${enc(roomId)}/pin", json { put("pinned", on) }) } }
    suspend fun mute(roomId: String, on: Boolean) { muted = if (on) muted + roomId else muted - roomId; after { Api.put("/rooms/${enc(roomId)}/notification-mute", json { put("muted", on) }) } }
    suspend fun block(user: String, on: Boolean) = after { if (on) Api.post("/blocks", json { put("username", user) }) else Api.delete("/blocks/${enc(user)}") }
    suspend fun declineCall(c: IncomingCall) { incoming = null; if (!c.group) guard { Api.post("/calls/${enc(c.id)}/end") } }

    // ===== 設定 =====
    suspend fun rename(name: String) { val d = guard { Api.put("/me/name", json { put("name", name) }) }; me = me?.copy(name = d.getString("name")); names[me!!.username] = d.getString("name") }
    suspend fun setIcon(uri: Uri?, roomId: String? = null) {
        val path = if (roomId == null) "/me/avatar" else "/rooms/${enc(roomId)}/icon"
        val field = if (roomId == null) "avatar" else "icon"
        val d = guard {
            if (uri == null) Api.put(path, json { put(field, JSONObject.NULL) })
            else {
                val (image, thumb) = Media.icon(app, uri)
                val form = MultipartBody.Builder().setType(MultipartBody.FORM).addFormDataPart("image", "icon.jpg", RequestBody.create("image/jpeg".toMediaTypeOrNull(), image))
                if (roomId == null && thumb != null) form.addFormDataPart("avatarThumb", thumb)
                Api.call("PUT", path, form.build())
            }
        }
        if (roomId == null) { me = me?.copy(avatar = d.str("avatar")); avatars[me!!.username] = d.str("avatar") } else reload()
    }
    suspend fun changePassword(current: String, next: String) { guard { Api.post("/me/password", json { put("current", current); put("next", next) }) } }
    suspend fun setDenyView(on: Boolean) { guard { Api.put("/me/privacy", json { put("deny", on) }) }; me = me?.copy(denyView = on) }
    suspend fun setBadgePrivate(on: Boolean) { guard { Api.put("/me/badge", json { put("private", on) }) }; me = me?.copy(badgePrivate = on) }
    suspend fun setXmasBadgeHidden(on: Boolean) { guard { Api.put("/me/xmas-badge", json { put("hidden", on) }) }; me = me?.copy(xmasBadgeHidden = on) }
    suspend fun seenPenalties() { guard { Api.post("/me/penalties/seen") }; me = me?.let { it.copy(standing = it.standing.copy(unseen = 0)) } }
    private var recoveryDismissed = false
    fun dismissRecovery() { recoveryDismissed = true; me = me?.copy(recoveryApproved = false) }
    suspend fun cancelRecovery() { guard { Api.post("/me/recovery/cancel") }; me = me?.copy(recoveryApproved = false) }

    suspend fun loadStickers() {
        val d = guard { Api.get("/stickers") }
        stickersEnabled = d.optBoolean("enabled")
        stickers = d.getJSONArray("stickers").objects().map { Sticker(it.getString("id"), it.optString("by"), it.optBoolean("canDelete")) }
    }
    suspend fun addSticker(png: ByteArray) {
        guard { Api.call("POST", "/stickers", MultipartBody.Builder().setType(MultipartBody.FORM).addFormDataPart("image", "sticker.png", RequestBody.create("image/png".toMediaTypeOrNull(), png)).build()) }
        loadStickers()
    }
    suspend fun deleteSticker(id: String) { guard { Api.delete("/stickers/${enc(id)}") }; loadStickers() }

    private val cards = HashMap<String, LinkCard?>()
    /** リンク先の題名や画像。なければ null。サーバーが代わりに取りに行くので、リンク先に自分のIPアドレスは伝わらない */
    suspend fun linkCard(url: String): LinkCard? {
        if (url in cards) return cards[url]
        return try {
            val d = Api.get("/link-preview?url=${enc(url)}").optJSONObject("preview")
            d?.let { LinkCard(url, it.str("title").orEmpty(), it.str("description").orEmpty(), it.str("site").orEmpty(), it.str("image")?.let { i -> "${Api.BASE}/peerapi/link-image?url=${enc(i)}" }) }.also { cards[url] = it }
        } catch (e: CancellationException) { throw e } catch (e: Exception) { null }
    }

    // ===== 共通 =====
    private fun jsonBody(o: JSONObject) = RequestBody.create("application/json".toMediaTypeOrNull(), o.toString())

    /** ログインの期限切れ・停止なら、ログイン画面に戻す */
    private fun check(e: Exception) {
        if (e !is ApiError || me == null) return
        if (e.status == 401) leave("セッションの有効期限が切れました。もう一度ログインしてください。")
        else if (e.suspended) leave(e.message)
        else if (e.status == 409 && e.message == "アカウントが切り替わりました。") scope.launch { quiet { enter() } }
    }
    private suspend fun <T> guard(block: suspend () -> T): T = try { block() } catch (e: Exception) { check(e); throw e }
    private suspend fun quiet(block: suspend () -> Unit) = try { block() } catch (e: CancellationException) { throw e } catch (e: Exception) { android.util.Log.w("PeerLINE", "background request failed: ${e.message}") }

    // ----- 端末への保存 -----
    private fun cacheDir() = if (this::app.isInitialized) File(app.filesDir, "cache") else null
    private fun roomKey(id: String) = "room-" + id.replace(Regex("[^A-Za-z0-9_-]"), "_")
    private fun readCache(key: String) = try { File(cacheDir(), key).readText() } catch (_: IOException) { null }
    private val writes = HashMap<String, Job>()
    private fun writeCache(key: String, text: String) {
        writes[key]?.cancel()
        writes[key] = scope.launch(Dispatchers.IO) {
            withContext(NonCancellable) {
                val dir = cacheDir() ?: return@withContext
                dir.mkdirs()
                val tmp = File(dir, "$key.tmp")
                runCatching { synchronized(writes) { tmp.writeText(text); tmp.renameTo(File(dir, key)) } }
            }
        }
    }
    private val roomSaves = HashMap<String, Job>()
    private fun saveRoom(roomId: String) {
        roomSaves[roomId]?.cancel()
        roomSaves[roomId] = scope.launch {
            delay(800)
            val list = messages[roomId]?.takeLast(60) ?: return@launch
            val text = withContext(Dispatchers.Default) { JSONArray(list.map { it.toJson() }).toString() }
            if (session == Session.ACTIVE) writeCache(roomKey(roomId), text)
        }
    }
}
