package com.rec877.peerline

import android.content.Context
import androidx.activity.compose.BackHandler
import androidx.annotation.OptIn
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.calculatePan
import androidx.compose.foundation.gestures.calculateZoom
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.Download
import androidx.compose.material.icons.rounded.Pause
import androidx.compose.material.icons.rounded.PlayArrow
import androidx.compose.material.icons.rounded.Share
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Slider
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.input.pointer.positionChanged
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.okhttp.OkHttpDataSource
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.ui.PlayerView
import coil3.compose.AsyncImage
import coil3.request.ImageRequest
import coil3.size.Size
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlin.math.abs

data class ViewerRequest(val msg: Msg, val file: FileInfo)

@OptIn(UnstableApi::class)
private fun player(context: Context) = ExoPlayer.Builder(context.applicationContext)
    .setMediaSourceFactory(DefaultMediaSourceFactory(OkHttpDataSource.Factory { Api.http.newCall(it) }))
    .setAudioAttributes(AudioAttributes.Builder().setUsage(C.USAGE_MEDIA).setContentType(C.AUDIO_CONTENT_TYPE_MUSIC).build(), true)
    .setHandleAudioBecomingNoisy(true).build()

/** 写真と動画の全画面表示 */
@Composable
fun ViewerHost() {
    val request = Nav.viewer
    AnimatedVisibility(request != null, enter = fadeIn(), exit = fadeOut()) {
        var shown by remember { mutableStateOf(request) }
        if (request != null) shown = request
        val r = shown ?: return@AnimatedVisibility
        val context = LocalContext.current
        var bars by remember { mutableStateOf(true) }
        BackHandler { Nav.viewer = null }
        Box(Modifier.fillMaxSize().background(Color.Black)) {
            if (r.file.isVideo) VideoView(r.file) else key(r.file.id) { ZoomImage(r.file, { bars = !bars }) { Nav.viewer = null } }
            AnimatedVisibility(bars, enter = fadeIn(), exit = fadeOut()) {
                Row(Modifier.fillMaxWidth().background(Color.Black.copy(alpha = 0.45f)).statusBarsPadding().padding(4.dp), verticalAlignment = Alignment.CenterVertically) {
                    IconButton({ Nav.viewer = null }) { Icon(Icons.Rounded.Close, "閉じる", tint = Color.White) }
                    Column(Modifier.weight(1f)) {
                        Text(Store.name(r.msg.sender), color = Color.White, style = MaterialTheme.typography.titleSmall, maxLines = 1)
                        Text(fullTime(r.msg.createdAt), color = Color.White.copy(alpha = 0.75f), style = MaterialTheme.typography.bodySmall)
                    }
                    IconButton({ context.run("保存しました") { Media.save(context, r.file) } }) { Icon(Icons.Rounded.Download, "端末に保存", tint = Color.White) }
                    IconButton({ context.run { Media.share(context, r.file) } }) { Icon(Icons.Rounded.Share, "共有", tint = Color.White) }
                }
            }
        }
    }
}

/** 2本指とダブルタップで拡大、上下に払って閉じる */
@Composable
private fun ZoomImage(f: FileInfo, onTap: () -> Unit, onClose: () -> Unit) {
    var scale by remember { mutableFloatStateOf(1f) }
    var move by remember { mutableStateOf(Offset.Zero) }
    val scope = rememberCoroutineScope()
    val request = ImageRequest.Builder(LocalContext.current).data(f.url).size(Size.ORIGINAL).build()
    AsyncImage(request, f.name, Modifier.fillMaxSize()
        .pointerInput(Unit) {
            detectTapGestures(onTap = { onTap() }, onDoubleTap = { p ->
                if (scale > 1.05f) { scale = 1f; move = Offset.Zero } else { scale = 2.5f; move = (Offset(size.width / 2f, size.height / 2f) - p) * 1.5f }
            })
        }
        .pointerInput(Unit) {
            awaitEachGesture {
                awaitFirstDown(requireUnconsumed = false)
                do {
                    val e = awaitPointerEvent()
                    scale = (scale * e.calculateZoom()).coerceIn(1f, 6f)
                    val pan = e.calculatePan()
                    if (scale > 1.05f) {
                        val mx = size.width * (scale - 1) / 2
                        val my = size.height * (scale - 1) / 2
                        move = Offset((move.x + pan.x).coerceIn(-mx, mx), (move.y + pan.y).coerceIn(-my, my))
                    } else if (e.changes.size == 1) move = Offset(0f, move.y + pan.y)
                    e.changes.forEach { if (it.positionChanged()) it.consume() }
                } while (e.changes.any { it.pressed })
                if (scale <= 1.05f) {
                    scale = 1f
                    if (abs(move.y) > size.height * 0.14f) onClose()
                    else { val back = Animatable(move.y); scope.launch { back.animateTo(0f) { move = Offset(0f, value) } } }
                }
            }
        }
        .graphicsLayer {
            scaleX = scale; scaleY = scale; translationX = move.x; translationY = move.y
            if (scale <= 1.05f) alpha = 1f - (abs(move.y) / size.height).coerceIn(0f, 0.6f)
        }, contentScale = ContentScale.Fit)
}

@OptIn(UnstableApi::class)
@Composable
private fun VideoView(f: FileInfo) {
    val context = LocalContext.current
    var failed by remember(f.id) { mutableStateOf(false) }
    val p = remember(f.id) { player(context).apply { setMediaItem(MediaItem.fromUri(f.url)); prepare(); playWhenReady = true } }
    DisposableEffect(p) {
        Audio.pause()
        val listener = object : Player.Listener { override fun onPlayerError(error: PlaybackException) { failed = true } }
        p.addListener(listener)
        onDispose { p.release() }
    }
    androidx.lifecycle.compose.LifecycleEventEffect(androidx.lifecycle.Lifecycle.Event.ON_STOP) { p.pause() }
    if (failed) Text("この動画は再生できませんでした。右上から保存して、ほかのアプリでお試しください。", Modifier.fillMaxSize().padding(40.dp, 200.dp), color = Color.White)
    else AndroidView({ PlayerView(it).apply { player = p; keepScreenOn = true; setShowNextButton(false); setShowPreviousButton(false) } }, Modifier.fillMaxSize().navigationBarsPadding().padding(top = 70.dp))
}

/** 音声ファイル。トークを移動しても、再生が続く */
object Audio {
    var file by mutableStateOf<FileInfo?>(null); private set
    var playing by mutableStateOf(false); private set
    var position by mutableLongStateOf(0); private set
    var duration by mutableLongStateOf(0); private set
    private var player: ExoPlayer? = null
    private var ticker: Job? = null

    fun toggle(context: Context, f: FileInfo) {
        val p = player ?: player(context).also { it.addListener(listener(context.applicationContext)); player = it }
        if (file?.id == f.id) { if (p.isPlaying) p.pause() else { if (p.playbackState == Player.STATE_ENDED) p.seekTo(0); p.play() }; return }
        file = f; position = 0; duration = 0
        p.setMediaItem(MediaItem.fromUri(f.url)); p.prepare(); p.play()
    }
    fun pause() { player?.pause() }
    fun seek(ms: Long) { position = ms; player?.seekTo(ms) }
    fun close() { ticker?.cancel(); player?.release(); player = null; file = null; playing = false }
    fun timeText() = "${clock(position)} / ${if (duration > 0) clock(duration) else "--:--"}"
    private fun clock(ms: Long) = "%d:%02d".format(ms / 60000, ms / 1000 % 60)

    private fun listener(context: Context) = object : Player.Listener {
        override fun onIsPlayingChanged(isPlaying: Boolean) {
            playing = isPlaying
            ticker?.cancel()
            if (isPlaying) ticker = Store.scope.launch { while (true) { player?.let { position = it.currentPosition; duration = it.duration.coerceAtLeast(0) }; delay(300) } }
        }
        override fun onPlayerError(error: PlaybackException) { context.toast("この音声は再生できませんでした"); close() }
    }
}

@Composable
fun AudioBar() {
    val f = Audio.file
    val context = LocalContext.current
    AnimatedVisibility(f != null) {
        if (f == null) return@AnimatedVisibility
        Row(Modifier.fillMaxWidth().background(MaterialTheme.colorScheme.surfaceContainer).padding(horizontal = 6.dp), verticalAlignment = Alignment.CenterVertically) {
            IconButton({ Audio.toggle(context, f) }) { Icon(if (Audio.playing) Icons.Rounded.Pause else Icons.Rounded.PlayArrow, if (Audio.playing) "一時停止" else "再生", tint = MaterialTheme.colorScheme.primary) }
            Column(Modifier.weight(1f)) {
                Text(f.name, Modifier.padding(top = 6.dp), style = MaterialTheme.typography.labelMedium, maxLines = 1, overflow = TextOverflow.Ellipsis)
                Slider(if (Audio.duration > 0) Audio.position / Audio.duration.toFloat() else 0f, { if (Audio.duration > 0) Audio.seek((it * Audio.duration).toLong()) }, Modifier.padding(bottom = 2.dp))
            }
            Text(Audio.timeText(), Modifier.padding(start = 8.dp), style = MaterialTheme.typography.labelSmall)
            IconButton({ Audio.close() }) { Icon(Icons.Rounded.Close, "閉じる") }
        }
    }
}
