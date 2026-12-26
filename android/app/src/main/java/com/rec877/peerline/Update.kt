package com.rec877.peerline

import android.app.ActivityManager
import android.app.PendingIntent
import android.app.job.JobInfo
import android.app.job.JobParameters
import android.app.job.JobScheduler
import android.app.job.JobService
import android.content.BroadcastReceiver
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInstaller
import android.net.Uri
import android.os.Build
import android.os.SystemClock
import android.provider.Settings
import android.util.Log
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.LifecycleResumeEffect
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import okhttp3.Request
import org.json.JSONObject
import java.io.File
import java.io.IOException
import java.security.MessageDigest
import java.util.concurrent.TimeUnit

/** 配布中のバージョン(android/tools/release.mjs が作る android.json) */
data class Release(val code: Long, val name: String, val sha256: String, val size: Long, val notes: String)

sealed class UpdateState {
    data object Unknown : UpdateState()
    data object Checking : UpdateState()
    data object Latest : UpdateState()
    data class Downloading(val release: Release, val progress: Float) : UpdateState()
    data class Ready(val release: Release) : UpdateState()
    data class Installing(val release: Release) : UpdateState()
    data class Failed(val message: String) : UpdateState()
}

/**
 * アプリの自動更新。Playストアを通さないので、サーバーに置いたAPKを自分で取りに行って入れ替える。
 * 取っておいて、アプリを使っていない間に入れる。Android 12以上で「提供元不明のアプリ」を許可してあれば、確認の画面も出ない。
 * 別の人が作ったAPKは、署名が違うので、Androidが入れるのを断る。
 */
object Updater {
    private const val TAG = "PeerLINE-update"
    private const val PERIODIC = 1
    private const val LATER = 2
    private const val HOUR = 3_600_000L
    /** アプリを離れてから、この時間は入れ替えない(写真を撮って戻ってくるときなど) */
    private const val QUIET = 10 * 60_000L

    var state by mutableStateOf<UpdateState>(UpdateState.Unknown); private set
    var auto by mutableStateOf(true); private set
    /** 自動で入れようとしたら、端末に確認を求められた(手で押してもらう) */
    var refused by mutableStateOf(false); private set
    private var leftAt = 0L
    private val lock = Mutex()

    private fun dir(context: Context) = File(context.filesDir, "update").apply { mkdirs() }
    private fun apk(context: Context, r: Release) = File(dir(context), "${r.code}.apk")
    fun allowed(context: Context) = context.packageManager.canRequestPackageInstalls()
    /** 確認の画面なしで入れられるか */
    fun silent(context: Context) = Build.VERSION.SDK_INT >= 31 && allowed(context) && !refused

    fun init(context: Context) {
        auto = Store.prefs.getBoolean("update-auto", true)
        restore(context)
        val jobs = context.getSystemService(JobScheduler::class.java)
        if (jobs.getPendingJob(PERIODIC) == null) jobs.schedule(JobInfo.Builder(PERIODIC, ComponentName(context, UpdateJob::class.java))
            .setPeriodic(12 * HOUR).setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY).build())
    }

    /** 前に取っておいたものがあれば、アプリが終了したあとでも使う */
    private fun restore(context: Context) {
        val r = Store.prefs.getString("update-release", null)?.let { runCatching { releaseOf(JSONObject(it)) }.getOrNull() } ?: return
        if (r.code > BuildConfig.VERSION_CODE && apk(context, r).length() == r.size) state = UpdateState.Ready(r)
    }

    private fun releaseOf(o: JSONObject) = Release(o.getLong("versionCode"), o.getString("versionName"), o.getString("sha256").lowercase(), o.getLong("size"), o.str("notes").orEmpty())

    fun setAuto(context: Context, on: Boolean) {
        auto = on
        Store.prefs.edit().putBoolean("update-auto", on).apply()
        if (on) Store.scope.launch { check(context) }
    }

    fun onForeground(context: Context) {
        context.getSystemService(JobScheduler::class.java).cancel(LATER)
        Store.scope.launch {
            if (auto) check(context)
            // 許可の設定から戻ってきた(端末によっては、許可するとアプリが一度終了する)
            val r = (state as? UpdateState.Ready)?.release ?: return@launch
            if (Store.prefs.getLong("update-want", 0) == r.code && allowed(context)) install(context, true)
        }
    }

    fun onBackground(context: Context) {
        leftAt = SystemClock.elapsedRealtime()
        if (auto && state is UpdateState.Ready && silent(context)) later(context)
    }

    /** 使い終わったころに、もう一度試す */
    private fun later(context: Context) {
        context.getSystemService(JobScheduler::class.java).schedule(JobInfo.Builder(LATER, ComponentName(context, UpdateJob::class.java))
            .setMinimumLatency(QUIET + 60_000).setOverrideDeadline(3 * HOUR).build())
    }

    private fun busy(context: Context): Boolean {
        if (Store.foreground || CallService.running || Store.outbox.any { it.error == null }) return true
        if (leftAt != 0L && SystemClock.elapsedRealtime() - leftAt < QUIET) return true
        // 送られたHTMLを開いている画面は、別のプロセス
        return context.getSystemService(ActivityManager::class.java).runningAppProcesses.orEmpty()
            .any { it.processName.endsWith(":page") && it.importance <= ActivityManager.RunningAppProcessInfo.IMPORTANCE_VISIBLE }
    }

    /** 使っていないときに、定期的に呼ばれる */
    suspend fun background(context: Context) {
        if (!auto) return
        check(context)
        if (state !is UpdateState.Ready || !silent(context)) return
        if (busy(context)) later(context) else install(context, false)
    }

    /** 新しいバージョンがあれば、取っておく。force でなければ、確認は6時間に1回まで */
    suspend fun check(context: Context, force: Boolean = false) = lock.withLock {
        val before = state
        if (before is UpdateState.Installing) return@withLock
        val now = System.currentTimeMillis()
        val since = now - Store.prefs.getLong("update-checked", 0)
        if (!force && since in 0..6 * HOUR) return@withLock
        if (force) state = UpdateState.Checking
        try {
            val (r, text) = latest()
            if (r.code <= BuildConfig.VERSION_CODE) {
                withContext(Dispatchers.IO) { dir(context).listFiles()?.forEach { it.delete() } }
                state = UpdateState.Latest
            } else {
                if (!withContext(Dispatchers.IO) { apk(context, r).let { it.exists() && hash(it) == r.sha256 } }) download(context, r)
                Store.prefs.edit().putString("update-release", text).apply()
                state = UpdateState.Ready(r)
            }
            Store.prefs.edit().putLong("update-checked", now).apply()
        } catch (e: Exception) {
            val kept = before is UpdateState.Ready && apk(context, before.release).exists()
            if (e is CancellationException) { state = if (kept) before else UpdateState.Unknown; throw e }
            Log.w(TAG, "check failed", e)
            state = if (kept) before else if (force) UpdateState.Failed(e.userText()) else UpdateState.Unknown
        }
    }

    private suspend fun latest(): Pair<Release, String> = withContext(Dispatchers.IO) {
        // 小さなファイルなので、つながりが悪いときは早めにあきらめて、次の機会に確認する
        val http = Api.http.newBuilder().callTimeout(20, TimeUnit.SECONDS).build()
        http.newCall(Request.Builder().url("${Api.BASE}/peerline/app/android.json").header("Cache-Control", "no-cache").build()).await().use {
            if (!it.isSuccessful) throw IOException("HTTP ${it.code}")
            val o = JSONObject(it.body.string())
            releaseOf(o) to o.toString()
        }
    }

    private suspend fun download(context: Context, r: Release) {
        state = UpdateState.Downloading(r, 0f)
        withContext(Dispatchers.IO) {
            dir(context).listFiles()?.forEach { it.delete() }
            val temp = File(dir(context), "download.tmp")
            val digest = MessageDigest.getInstance("SHA-256")
            Api.http.newCall(Request.Builder().url("${Api.BASE}/peerline/app/PeerLINE.apk").build()).await().use { response ->
                if (!response.isSuccessful) throw IOException("HTTP ${response.code}")
                val input = response.body.byteStream()
                temp.outputStream().use { out ->
                    val buffer = ByteArray(64 * 1024)
                    var total = 0L
                    var shown = 0L
                    while (true) {
                        val n = input.read(buffer)
                        if (n < 0) break
                        total += n
                        if (total > r.size) throw IOException("size")
                        digest.update(buffer, 0, n)
                        out.write(buffer, 0, n)
                        if (total - shown > r.size / 50) { shown = total; state = UpdateState.Downloading(r, total.toFloat() / r.size) }
                    }
                }
            }
            // 途中で切れたもの、公開の途中で中身が入れ替わったものは使わない
            if (hex(digest) != r.sha256) { temp.delete(); throw IOException("hash") }
            val info = context.packageManager.getPackageArchiveInfo(temp.path, 0)
            if (info?.packageName != context.packageName || info.longVersionCode != r.code) { temp.delete(); throw IOException("package") }
            if (!temp.renameTo(apk(context, r))) throw IOException("rename")
        }
    }

    private fun hex(d: MessageDigest) = d.digest().joinToString("") { "%02x".format(it) }
    private fun hash(f: File): String {
        val digest = MessageDigest.getInstance("SHA-256")
        f.inputStream().use { input -> val b = ByteArray(64 * 1024); while (true) { val n = input.read(b); if (n < 0) break; digest.update(b, 0, n) } }
        return hex(digest)
    }

    /** 入れ替える。成功すると、このアプリは一度終了する。asked は、本人が押したとき */
    suspend fun install(context: Context, asked: Boolean) {
        val r = (state as? UpdateState.Ready)?.release ?: return
        // 何度も失敗するものを、裏で繰り返さない
        val tries = Store.prefs.getInt("update-tries-${r.code}", 0)
        if (!asked && tries >= 3) { refused = true; return }
        Store.prefs.edit().apply { if (asked) remove("update-want") else putInt("update-tries-${r.code}", tries + 1) }.putBoolean("update-asked", asked).commit()
        state = UpdateState.Installing(r)
        try {
            withContext(Dispatchers.IO) {
                val installer = context.packageManager.packageInstaller
                installer.mySessions.forEach { runCatching { installer.abandonSession(it.sessionId) } }
                val file = apk(context, r)
                val params = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL).apply {
                    setAppPackageName(context.packageName)
                    setSize(file.length())
                    if (Build.VERSION.SDK_INT >= 31) setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED)
                }
                val id = installer.createSession(params)
                installer.openSession(id).use { session ->
                    session.openWrite("base.apk", 0, file.length()).use { out -> file.inputStream().use { it.copyTo(out) }; session.fsync(out) }
                    // 結果はAndroidが書き込むので、書き換えられる形で渡す(宛先は、このアプリの中に決めてある)
                    val result = PendingIntent.getBroadcast(context, id, Intent(context, UpdateReceiver::class.java), PendingIntent.FLAG_UPDATE_CURRENT or if (Build.VERSION.SDK_INT >= 31) PendingIntent.FLAG_MUTABLE else 0)
                    session.commit(result.intentSender)
                }
            }
        } catch (e: CancellationException) { throw e } catch (e: Exception) {
            Log.w(TAG, "install failed", e)
            state = UpdateState.Ready(r)
            if (asked) context.toast("更新できませんでした")
        }
    }

    fun onResult(context: Context, intent: Intent) {
        val r = (state as? UpdateState.Installing)?.release
        when (val status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE)) {
            PackageInstaller.STATUS_SUCCESS -> return
            PackageInstaller.STATUS_PENDING_USER_ACTION -> {
                if (r != null) state = UpdateState.Ready(r)
                val confirm = androidx.core.content.IntentCompat.getParcelableExtra(intent, Intent.EXTRA_INTENT, Intent::class.java)
                if (Store.foreground && confirm != null) { runCatching { context.startActivity(confirm.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }; return }
                refused = true // 裏では確認の画面を出せない。次に開いたときに、ボタンを出す
                runCatching { context.packageManager.packageInstaller.abandonSession(intent.getIntExtra(PackageInstaller.EXTRA_SESSION_ID, 0)) }
            }
            else -> {
                Log.w(TAG, "install status $status ${intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE)}")
                if (r != null) state = UpdateState.Ready(r)
                if (Store.foreground && status != PackageInstaller.STATUS_FAILURE_ABORTED) context.toast(when (status) {
                    PackageInstaller.STATUS_FAILURE_STORAGE -> "端末の空き容量が足りないため、更新できませんでした"
                    else -> "更新できませんでした"
                })
            }
        }
    }

    /** 「更新」を押したとき。許可がまだなら、設定の画面を開く */
    fun ask(context: Context) {
        val r = (state as? UpdateState.Ready)?.release ?: return
        if (allowed(context)) { Store.scope.launch { install(context.applicationContext, true) }; return }
        Store.prefs.edit().putLong("update-want", r.code).commit()
        openPermission(context)
    }

    fun openPermission(context: Context) {
        try { context.startActivity(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:${context.packageName}"))) }
        catch (e: Exception) { context.toast("端末の設定の「提供元不明のアプリ」で、PeerLINEを許可してください") }
    }
}

class UpdateJob : JobService() {
    private var work: Job? = null
    override fun onStartJob(params: JobParameters): Boolean {
        work = Store.scope.launch { try { Updater.background(applicationContext) } finally { jobFinished(params, false) } }
        return true
    }
    override fun onStopJob(params: JobParameters): Boolean { work?.cancel(); return true }
}

/** 入れ替えの結果と、入れ替わったあとの最初の起動 */
class UpdateReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != Intent.ACTION_MY_PACKAGE_REPLACED) return Updater.onResult(context, intent)
        // 本人が押して更新したときは、アプリが閉じてしまうので、戻る通知を出す
        if (!Store.prefs.getBoolean("update-asked", false)) return
        Store.prefs.edit().remove("update-asked").apply()
        Notify.updated(context)
    }
}

// ===== 画面 =====
@Composable
private fun rememberAllowed(): Boolean {
    val context = LocalContext.current
    var allowed by remember { mutableStateOf(Updater.allowed(context)) }
    LifecycleResumeEffect(Unit) { allowed = Updater.allowed(context); onPauseOrDispose {} }
    return allowed
}

/** 自動では入れられないときだけ、トークの一覧の上に出す */
@Composable
fun UpdateCard() {
    val context = LocalContext.current
    val allowed = rememberAllowed()
    var later by remember { mutableStateOf(false) }
    val r = (Updater.state as? UpdateState.Ready)?.release ?: return
    if (later || Updater.auto && allowed && Updater.silent(context)) return
    Surface(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 6.dp), RoundedCornerShape(18.dp), color = MaterialTheme.colorScheme.surfaceContainerHigh) {
        Column(Modifier.padding(start = 16.dp, end = 8.dp, top = 12.dp, bottom = 4.dp)) {
            Text("新しいバージョン ${r.name} があります", fontWeight = FontWeight.Medium)
            Text(if (!allowed) "更新するには、次の画面で「この提供元のアプリを許可」をオンにしてください。" + (if (Build.VERSION.SDK_INT >= 31) "許可は一度だけで、次からは自動で更新されます。" else "") else r.notes.ifEmpty { "更新すると、アプリが一度閉じます。" },
                Modifier.padding(top = 2.dp, end = 8.dp), style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
            Row(Modifier.align(Alignment.End)) {
                TextButton({ later = true }) { Text("あとで") }
                TextButton({ Updater.ask(context) }) { Text(if (allowed) "更新" else "許可して更新") }
            }
        }
    }
}

fun updateText(): String = when (val s = Updater.state) {
    UpdateState.Unknown -> "バージョン ${BuildConfig.VERSION_NAME}"
    UpdateState.Checking -> "確認しています…"
    UpdateState.Latest -> "バージョン ${BuildConfig.VERSION_NAME}（最新）"
    is UpdateState.Downloading -> "${s.release.name} をダウンロードしています… ${(s.progress * 100).toInt()}%"
    is UpdateState.Ready -> "新しいバージョン ${s.release.name} があります"
    is UpdateState.Installing -> "${s.release.name} に更新しています…"
    is UpdateState.Failed -> "確認できませんでした。${s.message}"
}

@Composable
fun UpdatePage() {
    val context = LocalContext.current
    val allowed = rememberAllowed()
    val s = Updater.state
    val muted = MaterialTheme.colorScheme.onSurfaceVariant
    Column(Modifier.padding(horizontal = 20.dp, vertical = 12.dp)) {
        Text(updateText(), style = MaterialTheme.typography.titleMedium)
        if (s is UpdateState.Ready) {
            if (s.release.notes.isNotEmpty()) Text(s.release.notes, Modifier.padding(top = 6.dp), color = muted)
            Text(if (Updater.auto && allowed && Updater.silent(context)) "アプリを使っていない間に、自動で更新されます。今すぐ更新すると、アプリが一度閉じます。" else "更新すると、アプリが一度閉じます。", Modifier.padding(top = 6.dp), style = MaterialTheme.typography.bodyMedium, color = muted)
            Button({ Updater.ask(context) }, Modifier.padding(top = 12.dp)) { Text(if (allowed) "今すぐ更新" else "許可して更新") }
        } else Button({ Store.scope.launch { Updater.check(context.applicationContext, true) } }, Modifier.padding(top = 12.dp), enabled = s !is UpdateState.Checking && s !is UpdateState.Downloading && s !is UpdateState.Installing) { Text("更新を確認") }
    }
    val set = { on: Boolean -> Updater.setAuto(context.applicationContext, on) }
    Line("自動で更新する", detail = if (Build.VERSION.SDK_INT >= 31) "新しいバージョンを取っておき、アプリを使っていない間に入れ替えます" else "新しいバージョンを取っておきます。このAndroidでは、入れるときに確認の画面が出ます", onClick = { set(!Updater.auto) }) { Switch(Updater.auto, set) }
    Line("PeerLINEからのインストールを許可", detail = if (allowed) "許可済み" else "自動で更新するために必要です。タップして、「この提供元のアプリを許可」をオンにしてください", onClick = { Updater.openPermission(context) }) { Text(if (allowed) "" else "設定", color = MaterialTheme.colorScheme.primary) }
}
