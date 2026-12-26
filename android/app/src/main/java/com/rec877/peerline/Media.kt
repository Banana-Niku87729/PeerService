package com.rec877.peerline

import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.ImageDecoder
import android.graphics.Rect
import android.media.AudioAttributes
import android.media.SoundPool
import android.net.Uri
import android.os.Environment
import android.provider.MediaStore
import android.provider.OpenableColumns
import android.util.Base64
import android.webkit.MimeTypeMap
import androidx.core.content.FileProvider
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.MediaType
import okhttp3.MediaType.Companion.toMediaTypeOrNull
import okhttp3.RequestBody
import okio.BufferedSink
import okio.source
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.IOException
import java.io.OutputStream
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

object Media {
    /** サーバーが受け付ける画像の形式。ほかの形式(HEICなど)はJPEGに変換して送る */
    private val sendable = setOf("image/png", "image/jpeg", "image/gif", "image/webp")

    fun attachment(context: Context, uri: Uri): Attachment? {
        val resolver = context.contentResolver
        var name: String? = null
        var size = -1L
        try {
            resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE), null, null, null)?.use { c ->
                if (c.moveToFirst()) { name = c.getString(0); if (!c.isNull(1)) size = c.getLong(1) }
            }
            if (size < 0) size = resolver.openAssetFileDescriptor(uri, "r")?.use { it.length } ?: return null
        } catch (e: Exception) { return null }
        val fileName = name ?: uri.lastPathSegment ?: "file"
        val type = resolver.getType(uri)?.takeIf { it != "application/octet-stream" }
            ?: MimeTypeMap.getSingleton().getMimeTypeFromExtension(fileName.substringAfterLast('.', "").lowercase()) ?: "application/octet-stream"
        return Attachment(uri, fileName, type, size)
    }

    /** 送れる形にする。上限を超える写真は縮め、それでも大きいファイルは断る */
    suspend fun prepare(context: Context, a: Attachment, limits: Limits): Attachment = withContext(Dispatchers.IO) {
        if (!a.isImage || a.type == "image/svg+xml") {
            if (a.size > limits.file) throw IllegalArgumentException("${sizeText(limits.file)}を超えるファイルは送れません。")
            return@withContext a
        }
        if (a.type in sendable && a.size <= limits.image) return@withContext a
        if (a.type == "image/gif") throw IllegalArgumentException("${sizeText(limits.image)}を超える画像は送れません。")
        val dir = File(context.cacheDir, "outgoing").apply { mkdirs() }
        dir.listFiles()?.filter { it.lastModified() < System.currentTimeMillis() - 3600_000 }?.forEach { it.delete() }
        for ((side, quality) in listOf(4096 to 92, 2560 to 88, 1600 to 80)) {
            val bytes = jpeg(decode(context, a.uri, side), quality)
            if (bytes.size <= limits.image) {
                val file = File.createTempFile("photo", ".jpg", dir).apply { writeBytes(bytes) }
                return@withContext Attachment(Uri.fromFile(file), a.name.substringBeforeLast('.') + ".jpg", "image/jpeg", bytes.size.toLong())
            }
        }
        throw IllegalArgumentException("画像が大きすぎて送れません。")
    }

    /** 端末のファイルを、メモリに載せずにそのまま送る */
    fun body(context: Context, a: Attachment, progress: (Float) -> Unit) = object : RequestBody() {
        override fun contentType(): MediaType? = a.type.toMediaTypeOrNull()
        override fun contentLength() = a.size
        override fun writeTo(sink: BufferedSink) {
            val input = context.contentResolver.openInputStream(a.uri) ?: throw IOException("file is gone")
            input.source().use { source ->
                var sent = 0L
                var shown = 0
                while (true) {
                    val n = source.read(sink.buffer, 32 * 1024)
                    if (n < 0) break
                    sink.emitCompleteSegments()
                    sent += n
                    val percent = if (a.size > 0) (sent * 100 / a.size).toInt() else 0
                    if (percent != shown) { shown = percent; progress(percent / 100f) }
                }
            }
        }
    }

    private fun decode(context: Context, uri: Uri, maxSide: Int): Bitmap =
        ImageDecoder.decodeBitmap(ImageDecoder.createSource(context.contentResolver, uri)) { decoder, info, _ ->
            decoder.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
            val scale = min(1f, maxSide.toFloat() / max(info.size.width, info.size.height))
            if (scale < 1f) decoder.setTargetSize(max(1, (info.size.width * scale).roundToInt()), max(1, (info.size.height * scale).roundToInt()))
        }

    /** 透明な部分は白にする */
    private fun jpeg(source: Bitmap, quality: Int): ByteArray {
        val flat = Bitmap.createBitmap(source.width, source.height, Bitmap.Config.ARGB_8888)
        Canvas(flat).apply { drawColor(Color.WHITE); drawBitmap(source, 0f, 0f, null) }
        return ByteArrayOutputStream().also { flat.compress(Bitmap.CompressFormat.JPEG, quality, it) }.toByteArray()
    }

    private fun square(source: Bitmap, side: Int): Bitmap {
        val edge = min(source.width, source.height)
        val x = (source.width - edge) / 2
        val y = (source.height - edge) / 2
        val out = Bitmap.createBitmap(side, side, Bitmap.Config.ARGB_8888)
        Canvas(out).apply { drawColor(Color.WHITE); drawBitmap(source, Rect(x, y, x + edge, y + edge), Rect(0, 0, side, side), android.graphics.Paint(android.graphics.Paint.FILTER_BITMAP_FLAG)) }
        return out
    }

    /** アイコン用の画像(512×512まで)と、通知に付ける小さな画像 */
    suspend fun icon(context: Context, uri: Uri): Pair<ByteArray, String?> = withContext(Dispatchers.IO) {
        val source = decode(context, uri, 1536)
        val icon = square(source, min(512, min(source.width, source.height)))
        val small = square(Bitmap.createScaledBitmap(icon, 96, 96, true), 48)
        val thumb = listOf(45, 30, 20).map { "data:image/jpeg;base64," + Base64.encodeToString(jpeg(small, it), Base64.NO_WRAP) }.firstOrNull { it.length <= 2000 }
        jpeg(icon, 92) to thumb
    }

    suspend fun sticker(context: Context, uri: Uri): ByteArray = withContext(Dispatchers.IO) {
        fun png(side: Int) = ByteArrayOutputStream().also { decode(context, uri, side).copy(Bitmap.Config.ARGB_8888, false).compress(Bitmap.CompressFormat.PNG, 100, it) }.toByteArray()
        png(512).takeIf { it.size <= 1_400_000 } ?: png(384)
    }

    // ===== 受け取ったファイル =====
    private suspend fun download(url: String, out: OutputStream) = withContext(Dispatchers.IO) {
        Api.http.newCall(okhttp3.Request.Builder().url(url).build()).await().use { r ->
            if (!r.isSuccessful) throw ApiError("ファイルを読み込めませんでした (${r.code})", r.code)
            out.use { r.body.byteStream().copyTo(it) }
        }
    }

    private fun safeName(name: String) = name.replace(Regex("[\\\\/:*?\"<>|\\p{Cntrl}]"), "_").trimStart('.').takeLast(120).ifBlank { "file" }

    /** 端末の「ダウンロード」(写真と動画は、アルバム)に保存する */
    suspend fun save(context: Context, f: FileInfo) = withContext(Dispatchers.IO) {
        val (collection, folder) = when {
            f.isImage -> MediaStore.Images.Media.EXTERNAL_CONTENT_URI to Environment.DIRECTORY_PICTURES + "/PeerLINE"
            f.isVideo -> MediaStore.Video.Media.EXTERNAL_CONTENT_URI to Environment.DIRECTORY_MOVIES + "/PeerLINE"
            else -> MediaStore.Downloads.EXTERNAL_CONTENT_URI to Environment.DIRECTORY_DOWNLOADS
        }
        val resolver = context.contentResolver
        val uri = resolver.insert(collection, ContentValues().apply {
            put(MediaStore.MediaColumns.DISPLAY_NAME, safeName(f.name))
            put(MediaStore.MediaColumns.MIME_TYPE, f.type)
            put(MediaStore.MediaColumns.RELATIVE_PATH, folder)
            put(MediaStore.MediaColumns.IS_PENDING, 1)
        }) ?: throw IOException("保存できませんでした")
        try {
            download(f.url + "?download=1", resolver.openOutputStream(uri) ?: throw IOException("保存できませんでした"))
            resolver.update(uri, ContentValues().apply { put(MediaStore.MediaColumns.IS_PENDING, 0) }, null, null)
        } catch (e: Throwable) {
            resolver.delete(uri, null, null)
            throw e
        }
    }

    /** ほかのアプリに渡すため、一時的な場所に置く */
    suspend fun fetch(context: Context, f: FileInfo): File = withContext(Dispatchers.IO) {
        val dir = File(context.cacheDir, "shared/${f.id}").apply { mkdirs() }
        val file = File(dir, safeName(f.name))
        if (file.length() != f.size) {
            val tmp = File(dir, "download.tmp")
            download(f.url + "?download=1", tmp.outputStream())
            tmp.renameTo(file)
        }
        file
    }

    suspend fun open(context: Context, f: FileInfo) {
        val uri = FileProvider.getUriForFile(context, context.packageName + ".files", fetch(context, f))
        try {
            context.startActivity(Intent(Intent.ACTION_VIEW).setDataAndType(uri, f.type).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION))
        } catch (e: android.content.ActivityNotFoundException) { throw IllegalArgumentException("このファイルを開けるアプリがありません。") }
    }

    suspend fun share(context: Context, f: FileInfo) {
        val uri = FileProvider.getUriForFile(context, context.packageName + ".files", fetch(context, f))
        context.startActivity(Intent.createChooser(Intent(Intent.ACTION_SEND).setType(f.type).putExtra(Intent.EXTRA_STREAM, uri).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION), null))
    }

    fun cameraUri(context: Context): Uri {
        val dir = File(context.cacheDir, "camera").apply { mkdirs() }
        dir.listFiles()?.filter { it.lastModified() < System.currentTimeMillis() - 86_400_000 }?.forEach { it.delete() }
        return FileProvider.getUriForFile(context, context.packageName + ".files", File(dir, "IMG_${System.currentTimeMillis()}.jpg"))
    }
}

/** 送受信の音。端末がマナーモードのときは鳴らさない */
object Sounds {
    const val SEND = 0
    const val RECEIVE = 1
    const val NOTIFICATION = 2
    private var pool: SoundPool? = null
    private var ids = IntArray(0)

    fun play(context: Context, sound: Int) {
        if (!Store.prefs.getBoolean(if (sound == SEND) "sound-send" else "sound-receive", true)) return
        val audio = context.getSystemService(Context.AUDIO_SERVICE) as android.media.AudioManager
        if (audio.ringerMode != android.media.AudioManager.RINGER_MODE_NORMAL) return
        val p = pool
        if (p != null) { p.play(ids[sound], 0.7f, 0.7f, 0, 0, 1f); return }
        pool = SoundPool.Builder().setMaxStreams(2).setAudioAttributes(AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_NOTIFICATION_EVENT).setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build()).build().apply {
            setOnLoadCompleteListener { it, id, _ -> if (id == ids.getOrNull(sound)) it.play(id, 0.7f, 0.7f, 0, 0, 1f) }
            ids = intArrayOf(R.raw.peer_send, R.raw.peer_receive, R.raw.peer_notification).map { load(context, it, 1) }.toIntArray()
        }
    }
}

fun sizeText(n: Long) = when {
    n < 1024 -> "${n}B"
    n < 1024 * 1024 -> "${n / 1024}KB"
    else -> "%.1f".format(n / 1048576.0).removeSuffix(".0") + "MB"
}
