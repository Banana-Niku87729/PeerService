package com.rec877.peerline

import android.content.Context
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import okhttp3.Call
import okhttp3.Callback
import okhttp3.Cookie
import okhttp3.CookieJar
import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response
import org.json.JSONException
import org.json.JSONObject
import java.io.IOException
import java.util.concurrent.TimeUnit
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException

/** サーバーが断ったとき。message は、そのまま画面に出せる日本語 */
class ApiError(message: String, val status: Int, val twoFactor: Boolean = false, val suspended: Boolean = false) : Exception(message)

fun Throwable.userText() = when (this) {
    is ApiError -> message ?: "エラーが発生しました"
    is IOException -> "通信できませんでした。ネットワーク接続を確認してください。"
    else -> message ?: "エラーが発生しました"
}

/** ログインのCookie(sessionと、アカウント切り替え用のaccounts)を保存する。PeerLINE以外のサイトには渡さない */
class SessionJar(context: Context) : CookieJar {
    private val prefs = context.getSharedPreferences("session", Context.MODE_PRIVATE)
    private val host = Api.BASE.toHttpUrl().host

    override fun loadForRequest(url: HttpUrl): List<Cookie> {
        if (url.host != host) return emptyList()
        return listOf("session", "accounts").mapNotNull { name ->
            value(name)?.let { Cookie.Builder().name(name).value(it).domain(host).path("/").build() }
        }
    }

    override fun saveFromResponse(url: HttpUrl, cookies: List<Cookie>) {
        if (url.host != host) return
        val edit = prefs.edit()
        for (c in cookies) {
            if (c.name != "session" && c.name != "accounts") continue
            if (c.value.isEmpty() || c.expiresAt < System.currentTimeMillis()) edit.remove(c.name) else edit.putString(c.name, c.value)
        }
        edit.commit()
    }

    fun value(name: String) = prefs.getString(name, null)?.takeIf { it.isNotEmpty() }
    fun clearSession() = prefs.edit().remove("session").commit()
}

object Api {
    const val BASE = BuildConfig.BASE_URL
    private val JSON = "application/json; charset=utf-8".toMediaType()
    lateinit var jar: SessionJar
        private set
    lateinit var http: OkHttpClient
        private set

    /** この画面が開いているアカウント。ほかの場所で切り替わっていたら、サーバーが409を返す */
    @Volatile var account: String? = null

    fun init(context: Context) {
        jar = SessionJar(context)
        http = OkHttpClient.Builder()
            .cookieJar(jar)
            .connectTimeout(15, TimeUnit.SECONDS)
            .readTimeout(90, TimeUnit.SECONDS) // 画像の自動チェックを待つ
            .writeTimeout(90, TimeUnit.SECONDS)
            .pingInterval(25, TimeUnit.SECONDS)
            .build()
    }

    fun url(path: String) = if (path.startsWith("/")) BASE + path else path
    fun request(path: String) = Request.Builder().url("$BASE/peerapi$path")

    suspend fun get(path: String) = call("GET", path)
    suspend fun post(path: String, body: JSONObject = JSONObject()) = call("POST", path, body.toString().toRequestBody(JSON))
    suspend fun put(path: String, body: JSONObject) = call("PUT", path, body.toString().toRequestBody(JSON))
    suspend fun delete(path: String, body: JSONObject? = null) = call("DELETE", path, body?.toString()?.toRequestBody(JSON))

    suspend fun call(method: String, path: String, body: RequestBody? = null, headers: Map<String, String> = emptyMap()): JSONObject {
        val builder = request(path).method(method, body)
        account?.let { builder.header("X-Account", it) }
        headers.forEach { (k, v) -> builder.header(k, v) }
        val response = http.newCall(builder.build()).await()
        return withContext(Dispatchers.IO) {
            response.use {
                val text = it.body.string()
                val data = try { JSONObject(text) } catch (_: JSONException) { JSONObject() }
                if (it.isSuccessful) return@withContext data
                // デプロイ直後は、新しいAPIがまだ使えないことがある
                val error = data.str("error").let { e -> if (e == null || e == "not found") null else e }
                throw ApiError(error ?: if (it.code == 404) "サーバーを更新中です。少し待ってからもう一度お試しください。" else "エラーが発生しました (${it.code})", it.code, data.optBoolean("twoFactor"), data.has("suspended"))
            }
        }
    }
}

suspend fun Call.await(): Response = suspendCancellableCoroutine { c ->
    c.invokeOnCancellation { cancel() }
    enqueue(object : Callback {
        override fun onFailure(call: Call, e: IOException) { if (c.isActive) c.resumeWithException(e) }
        override fun onResponse(call: Call, response: Response) { if (c.isActive) c.resume(response) else response.close() }
    })
}

/** URLの一部として使える形にする(ルームIDの「:」など) */
fun enc(s: String): String = java.net.URLEncoder.encode(s, "UTF-8").replace("+", "%20")
