package com.rec877.peerline

import android.net.Uri
import org.json.JSONArray
import org.json.JSONObject

data class FileInfo(val id: String, val name: String, val type: String, val size: Long) {
    val isImage get() = type in setOf("image/png", "image/jpeg", "image/gif", "image/webp")
    val isVideo get() = type.startsWith("video/")
    val isAudio get() = type.startsWith("audio/")
    val isHtml get() = type == "text/html"
    val url get() = "${Api.BASE}/peerapi/files/$id"
}

data class Reaction(val emoji: String, val users: List<String>)

/** 返信に付く引用。gone なら、削除されたか、自分には見せられないメッセージ */
data class Quote(val id: Long, val sender: String?, val body: String, val file: String?, val sticker: Boolean, val gone: String?)

data class Msg(
    val id: Long, val roomId: String, val sender: String, val subject: String?, val body: String,
    val createdAt: Long, val editedAt: Long?, val reactions: List<Reaction>, val forwarded: Boolean,
    val file: FileInfo?, val sticker: String?, val stickerDeleted: Boolean, val reply: Quote?,
) {
    /** 一覧や引用で使う、1行の文 */
    val summary get() = when {
        sticker != null -> "スタンプ"
        file != null && body.isEmpty() -> if (file.isImage) "写真" else if (file.isVideo) "動画" else file.name
        else -> body.replace('\n', ' ')
    }
}

data class Room(
    val id: String, val kind: String, val name: String?, val icon: String?, val createdAt: Long, val unread: Int, val mentioned: Boolean,
    val members: List<String>, val reads: Map<String, Long>, val last: Msg?,
) {
    val isGroup get() = kind == "group"
}

data class Presence(val online: Boolean, val lastSeen: Long?)
data class Limits(val file: Long, val image: Long, val plain: Long)
data class Sticker(val id: String, val by: String, val canDelete: Boolean)
data class Penalty(val kind: String, val points: Int, val reason: String, val expiresAt: Long?)
data class Standing(val level: String, val active: List<Penalty>, val restrictions: List<String>, val unseen: Int)
data class Account(val username: String, val name: String, val avatar: String?, val current: Boolean)
data class LinkCard(val url: String, val title: String, val description: String, val site: String, val image: String?)

data class Me(
    val username: String, val name: String, val avatar: String?, val admin: Boolean, val badgePrivate: Boolean, val denyView: Boolean,
    /** クリスマス限定バッジ2026 */
    val xmasBadge: Boolean, val xmasBadgeHidden: Boolean,
    val eugenol: Boolean, val star: Boolean, val canInvite: Boolean, val recoveryApproved: Boolean, val adminTodo: Int, val standing: Standing,
    /** 解放した季節のテーマ */
    val themes: List<String>,
)

/** 送信待ち、または送れなかったメッセージ */
data class Pending(
    val key: Long, val roomId: String, val body: String, val reply: Msg?, val attachment: Attachment?, val sticker: String?,
    val error: String? = null, val progress: Float? = null,
)

data class Attachment(val uri: Uri, val name: String, val type: String, val size: Long) {
    val isImage get() = type.startsWith("image/")
}

// ----- JSON -----
fun JSONObject.str(key: String): String? = if (isNull(key)) null else optString(key)
fun JSONObject.longOrNull(key: String): Long? = if (isNull(key)) null else optLong(key)
fun JSONArray?.strings(): List<String> = if (this == null) emptyList() else List(length()) { optString(it) }
fun JSONArray?.objects(): List<JSONObject> = if (this == null) emptyList() else List(length()) { getJSONObject(it) }
inline fun json(build: JSONObject.() -> Unit) = JSONObject().apply(build)

fun msgOf(o: JSONObject) = Msg(
    id = o.getLong("id"), roomId = o.getString("roomId"), sender = o.getString("sender"), subject = o.str("subject"), body = o.str("body").orEmpty(),
    createdAt = o.optLong("createdAt"), editedAt = o.longOrNull("editedAt"), reactions = reactionsOf(o.optJSONArray("reactions")), forwarded = o.optBoolean("forwarded"),
    file = o.optJSONObject("file")?.let { FileInfo(it.getString("id"), it.optString("name"), it.optString("type"), it.optLong("size")) },
    sticker = o.optJSONObject("sticker")?.getString("id"), stickerDeleted = o.optJSONObject("sticker")?.optBoolean("deleted") == true,
    reply = o.optJSONObject("reply")?.let {
        Quote(
            it.getLong("id"), it.str("sender"), it.str("body").orEmpty(), it.str("file"), it.optBoolean("sticker"),
            if (it.optBoolean("deleted")) "削除されたメッセージ" else if (it.optBoolean("hidden")) "表示できないメッセージ" else null,
        )
    },
)

fun reactionsOf(a: JSONArray?) = a.objects().map { Reaction(it.getString("emoji"), it.optJSONArray("users").strings()) }

// 端末に保存して、次に開いたときすぐ表示する。形式はサーバーの応答と同じにそろえる
fun Msg.toJson(): JSONObject = json {
    put("id", id); put("roomId", roomId); put("sender", sender); put("subject", subject ?: JSONObject.NULL); put("body", body)
    put("createdAt", createdAt); put("editedAt", editedAt ?: JSONObject.NULL); put("forwarded", forwarded)
    put("reactions", JSONArray(reactions.map { r -> json { put("emoji", r.emoji); put("users", JSONArray(r.users)) } }))
    file?.let { f -> put("file", json { put("id", f.id); put("name", f.name); put("type", f.type); put("size", f.size) }) }
    sticker?.let { s -> put("sticker", json { put("id", s); put("deleted", stickerDeleted) }) }
    reply?.let { q ->
        put("reply", json {
            put("id", q.id); put("sender", q.sender ?: JSONObject.NULL); put("body", q.body); put("file", q.file ?: JSONObject.NULL); put("sticker", q.sticker)
            if (q.gone != null) put(if (q.gone.startsWith("削除")) "deleted" else "hidden", true)
        })
    }
}

fun roomOf(o: JSONObject): Room {
    val reads = o.optJSONObject("reads")
    return Room(
        o.getString("id"), o.getString("kind"), o.str("name"), o.str("icon"), o.optLong("createdAt"), o.optInt("unread"), o.optBoolean("mentioned"),
        o.optJSONArray("members").strings(), reads?.keys()?.asSequence()?.associateWith { reads.optLong(it) }.orEmpty(), o.optJSONObject("last")?.let(::msgOf),
    )
}

fun meOf(o: JSONObject): Me {
    val s = o.optJSONObject("standing") ?: JSONObject()
    return Me(
        o.getString("username"), o.str("name") ?: o.getString("username"), o.str("avatar"), o.optBoolean("admin"), o.optBoolean("badgePrivate"), o.optBoolean("denyView"),
        o.optBoolean("xmasBadge"), o.optBoolean("xmasBadgeHidden"),
        o.optBoolean("eugenol"), o.optBoolean("star"), o.optBoolean("canInvite"), o.optBoolean("recoveryApproved"), o.optInt("recoveries") + o.optInt("callFlags"),
        Standing(
            s.optString("level", "good"),
            s.optJSONArray("active").objects().map { Penalty(it.optString("kind"), it.optInt("points"), it.optString("reason"), it.longOrNull("expiresAt")) },
            s.optJSONArray("restrictions").strings(), s.optJSONArray("unseen")?.length() ?: 0,
        ),
        o.optJSONArray("themes").strings(),
    )
}
