package com.rec877.peerline

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.media.AudioAttributes
import android.net.Uri
import android.util.Base64
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.app.Person
import androidx.core.app.RemoteInput
import androidx.core.content.ContextCompat
import androidx.core.content.pm.ShortcutInfoCompat
import androidx.core.content.pm.ShortcutManagerCompat
import androidx.core.graphics.drawable.IconCompat
import kotlinx.coroutines.launch
import org.json.JSONObject
import org.unifiedpush.android.connector.FailedReason
import org.unifiedpush.android.connector.PushService
import org.unifiedpush.android.connector.UnifiedPush
import org.unifiedpush.android.connector.data.PushEndpoint
import org.unifiedpush.android.connector.data.PushMessage

/** 通知の宛先の登録。ブラウザと同じWeb Pushで受け取るので、Firebaseのプロジェクトは要らない */
object Push {
    private const val TAG = "PeerLINE-push"

    fun register(context: Context) {
        if (Store.session == Session.LOGGED_OUT) return
        try {
            if (UnifiedPush.getSavedDistributor(context) == null) {
                // Google Playの通知を使う。なければ、端末にあるほかの配信アプリ(ntfyなど)を使う
                val all = UnifiedPush.getDistributors(context)
                UnifiedPush.saveDistributor(context, if (context.packageName in all) context.packageName else all.firstOrNull() ?: return)
            }
            UnifiedPush.register(context, vapid = BuildConfig.VAPID_KEY)
        } catch (e: Exception) { Log.w(TAG, "register failed", e) }
    }

    /** 今のアカウントへの通知を、この端末に届けないようにする */
    suspend fun unregister(context: Context) {
        val endpoint = Store.prefs.getString("push-endpoint", null) ?: return
        runCatching { Api.delete("/push/subscribe", json { put("endpoint", endpoint) }) }
        Store.prefs.edit().remove("push-endpoint").remove("push-account").apply()
    }

    suspend fun save(e: PushEndpoint) {
        val keys = e.pubKeySet ?: return
        val account = Api.account ?: return
        val same = Store.prefs.getString("push-endpoint", null) == e.url && Store.prefs.getString("push-account", null) == account
        if (same && Store.prefs.getLong("push-time", 0) > System.currentTimeMillis() - 86_400_000) return
        try {
            Api.post("/push/subscribe", json { put("endpoint", e.url); put("keys", json { put("p256dh", keys.pubKey); put("auth", keys.auth) }) })
            Store.prefs.edit().putString("push-endpoint", e.url).putString("push-account", account).putLong("push-time", System.currentTimeMillis()).apply()
            Log.i(TAG, "subscribed")
        } catch (x: Exception) { Log.w(TAG, "subscribe failed: ${x.message}") }
    }
}

class PushReceiver : PushService() {
    override fun onNewEndpoint(endpoint: PushEndpoint, instance: String) { Store.scope.launch { Push.save(endpoint) } }
    override fun onRegistrationFailed(reason: FailedReason, instance: String) { Log.w("PeerLINE-push", "registration failed: $reason") }
    override fun onUnregistered(instance: String) { Store.prefs.edit().remove("push-endpoint").apply() }

    override fun onMessage(message: PushMessage, instance: String) {
        if (!message.decrypted || Store.session == Session.LOGGED_OUT || Store.foreground) return // 開いているときは、画面の上に出す
        val d = try { JSONObject(message.content.decodeToString()) } catch (e: Exception) { return }
        Notify.show(this, d)
    }
}

object Notify {
    private const val MESSAGES = "messages"
    private const val SYSTEM = "system"
    const val CALLS = "calls"
    const val REPLY = "reply"

    fun init(context: Context) {
        val sound = Uri.parse("android.resource://${context.packageName}/raw/peer_notification")
        val audio = AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_NOTIFICATION).setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build()
        context.getSystemService(NotificationManager::class.java).createNotificationChannels(listOf(
            NotificationChannel(MESSAGES, "メッセージ", NotificationManager.IMPORTANCE_HIGH).apply { setSound(sound, audio); enableVibration(true) },
            NotificationChannel(SYSTEM, "お知らせ", NotificationManager.IMPORTANCE_DEFAULT),
            NotificationChannel(CALLS, "通話中", NotificationManager.IMPORTANCE_LOW),
        ))
    }

    private fun allowed(context: Context) = android.os.Build.VERSION.SDK_INT < 33 ||
        ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED

    private fun picture(data: String?): Bitmap? = data?.takeIf { it.startsWith("data:image/") }?.let {
        runCatching { Base64.decode(it.substringAfter(','), Base64.DEFAULT).let { b -> BitmapFactory.decodeByteArray(b, 0, b.size) } }.getOrNull()
    }

    private fun openIntent(context: Context, roomId: String?) = PendingIntent.getActivity(
        context, roomId.hashCode(), openRoomIntent(context, roomId), PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)

    fun openRoomIntent(context: Context, roomId: String?) = Intent(context, MainActivity::class.java).setAction(Intent.ACTION_VIEW)
        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP).putExtra("room", roomId)

    fun show(context: Context, d: JSONObject) {
        if (!allowed(context)) return
        val manager = NotificationManagerCompat.from(context)
        val roomId = d.str("roomId")
        val title = d.str("title") ?: "PeerLINE"
        val body = d.str("body") ?: "新しいメッセージがあります"
        if (roomId == null) {
            val url = d.str("url")
            val open = if (url != null && url.startsWith(Api.BASE + "/")) PendingIntent.getActivity(context, 1, Intent(Intent.ACTION_VIEW, Uri.parse(url)), PendingIntent.FLAG_IMMUTABLE) else openIntent(context, null)
            manager.notify(d.str("tag") ?: "system", 1, NotificationCompat.Builder(context, SYSTEM).setSmallIcon(R.drawable.ic_mark).setContentTitle(title).setContentText(body)
                .setStyle(NotificationCompat.BigTextStyle().bigText(body)).setContentIntent(open).setAutoCancel(true).build())
            return
        }

        val group = d.str("group")
        val sender = Person.Builder().setName(d.str("sender") ?: title).setKey(d.str("sender") ?: title)
            .apply { picture(d.str("icon"))?.let { setIcon(IconCompat.createWithBitmap(it)) } }.build()
        // 同じトークの通知には、前の分に続けて書き足す
        val previous = manager.activeNotifications.firstOrNull { it.tag == roomId }?.notification?.let { NotificationCompat.MessagingStyle.extractMessagingStyleFromNotification(it) }
        val style = previous ?: NotificationCompat.MessagingStyle(Person.Builder().setName("自分").build()).setGroupConversation(group != null).setConversationTitle(group)
        style.addMessage(body, System.currentTimeMillis(), sender)

        // 通知を「会話」として扱ってもらう(送った人のアイコンが大きく出る)
        val shortcut = ShortcutInfoCompat.Builder(context, roomId).setLongLived(true).setShortLabel(group ?: sender.name.toString())
            .setIntent(openRoomIntent(context, roomId)).setPerson(sender).setIcon(sender.icon ?: IconCompat.createWithResource(context, R.mipmap.ic_launcher)).build()
        runCatching { ShortcutManagerCompat.pushDynamicShortcut(context, shortcut) }

        fun action(name: String, flags: Int) = PendingIntent.getBroadcast(context, (name + roomId).hashCode(), Intent(context, NotificationActions::class.java).setAction(name).putExtra("room", roomId), PendingIntent.FLAG_UPDATE_CURRENT or flags)
        val builder = NotificationCompat.Builder(context, MESSAGES)
            .setSmallIcon(R.drawable.ic_mark).setColor(0xFF05A24A.toInt()).setStyle(style).setShortcutInfo(shortcut)
            .setCategory(NotificationCompat.CATEGORY_MESSAGE).setContentIntent(openIntent(context, roomId)).setAutoCancel(true)
            .setGroup("messages").setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
            .addAction(NotificationCompat.Action.Builder(null, "返信", action(REPLY, PendingIntent.FLAG_MUTABLE))
                .addRemoteInput(RemoteInput.Builder(REPLY).setLabel("メッセージ").build()).setSemanticAction(NotificationCompat.Action.SEMANTIC_ACTION_REPLY).setAllowGeneratedReplies(true).build())
            .addAction(NotificationCompat.Action.Builder(null, "既読にする", action("read", PendingIntent.FLAG_IMMUTABLE)).setSemanticAction(NotificationCompat.Action.SEMANTIC_ACTION_MARK_AS_READ).setShowsUserInterface(false).build())
        manager.notify(roomId, 0, builder.build())
        manager.notify("summary", 0, NotificationCompat.Builder(context, MESSAGES).setSmallIcon(R.drawable.ic_mark).setColor(0xFF05A24A.toInt())
            .setGroup("messages").setGroupSummary(true).setGroupAlertBehavior(NotificationCompat.GROUP_ALERT_CHILDREN).setContentIntent(openIntent(context, null)).setAutoCancel(true).build())
    }

    fun failed(context: Context, roomId: String, reason: String) {
        if (!allowed(context)) return
        NotificationManagerCompat.from(context).notify(roomId, 0, NotificationCompat.Builder(context, SYSTEM).setSmallIcon(R.drawable.ic_mark).setContentTitle("返信を送れませんでした")
            .setContentText(reason).setContentIntent(openIntent(context, roomId)).setAutoCancel(true).build())
    }

    fun updated(context: Context) {
        if (!allowed(context)) return
        NotificationManagerCompat.from(context).notify("update", 0, NotificationCompat.Builder(context, SYSTEM).setSmallIcon(R.drawable.ic_mark).setContentTitle("PeerLINEを更新しました")
            .setContentText("バージョン ${BuildConfig.VERSION_NAME}。タップすると開きます").setContentIntent(openIntent(context, null)).setAutoCancel(true).build())
    }

    fun cancel(context: Context, roomId: String) {
        val manager = NotificationManagerCompat.from(context)
        val active = manager.activeNotifications
        if (active.none { it.tag == roomId }) return
        manager.cancel(roomId, 0)
        if (active.none { it.tag != roomId && it.tag != "summary" && it.notification.group == "messages" }) manager.cancel("summary", 0)
    }
    fun cancelAll(context: Context) {
        NotificationManagerCompat.from(context).cancelAll()
        runCatching { ShortcutManagerCompat.removeAllDynamicShortcuts(context) }
    }
}

/** 通知の「返信」と「既読にする」 */
class NotificationActions : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val roomId = intent.getStringExtra("room") ?: return
        val text = RemoteInput.getResultsFromIntent(intent)?.getCharSequence(Notify.REPLY)?.toString()?.trim()
        val pending = goAsync()
        Store.scope.launch {
            try {
                if (intent.action == Notify.REPLY) {
                    if (!text.isNullOrEmpty()) Api.post("/rooms/${enc(roomId)}/messages", json { put("body", text) })
                } else Api.post("/rooms/${enc(roomId)}/read")
                Notify.cancel(context, roomId)
            } catch (e: Exception) {
                if (intent.action == Notify.REPLY) {
                    Store.saveDraft(roomId, text.orEmpty()) // 書いた文章は、下書きとして残す
                    Notify.failed(context, roomId, e.userText())
                }
            } finally { pending.finish() }
        }
    }
}
