package com.rec877.peerline

import androidx.annotation.DrawableRes
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.keyframes
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.Image
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.Shadow
import androidx.compose.ui.graphics.TileMode
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.layout
import androidx.compose.ui.res.imageResource
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.delay
import org.json.JSONArray
import java.time.LocalDate
import java.time.ZoneId
import java.time.ZonedDateTime
import java.time.temporal.ChronoUnit
import kotlin.math.ceil

/** 斜めや縦のしま模様。幅はdp */
class Stripes(val vertical: Boolean, vararg val bands: Pair<Color, Dp>)

/** 季節のテーマ。色と絵は、Web版(public/extras.css)と同じもの */
enum class Season(
    val key: String, val label: String, val period: String, val icon: String,
    val head: List<Color>, val text: Color, val accent: Color, val onAccent: Color, val sky: List<Pair<Float, Color>>,
    val rail: Stripes, val stripe: Stripes,
    @DrawableRes val scene: Int, @DrawableRes val fall: Int, @DrawableRes val garland: Int, @DrawableRes val hat: Int?,
) {
    HALLOWEEN("halloween", "ハロウィン", "10/25〜31", "🎃",
        listOf(Color(0xFFE0670F), Color(0xFF5B2A86)), Color.White, Color(0xFFB85310), Color.White,
        listOf(0f to Color(0xFF1B0B33), 0.6f to Color(0xFF5A2466), 1f to Color(0xFFB4521F)),
        Stripes(false, Color(0xFF2A1245) to 12.dp, Color(0xFF35185A) to 12.dp), Stripes(false, Color(0xFFE0670F) to 10.dp, Color(0xFF2A1245) to 10.dp),
        R.drawable.season_halloween_scene, R.drawable.season_halloween_fall, R.drawable.season_halloween_garland, R.drawable.season_halloween_hat),
    CHRISTMAS("christmas", "クリスマス", "12/20〜26", "🎄",
        listOf(Color(0xFFB4232F), Color(0xFF8F1724)), Color.White, Color(0xFFB4232F), Color.White,
        listOf(0f to Color(0xFF0F2344), 1f to Color(0xFF2B5078)),
        Stripes(false, Color(0xFF14532D) to 12.dp, Color(0xFF17603A) to 12.dp), Stripes(false, Color(0xFFC82839) to 10.dp, Color.White to 10.dp),
        R.drawable.season_christmas_scene, R.drawable.season_christmas_fall, R.drawable.season_christmas_garland, R.drawable.season_christmas_hat),
    COUNTDOWN("countdown", "新年カウントダウン", "12/27〜31", "🎆",
        listOf(Color(0xFF0B1233), Color(0xFF2B1C52)), Color(0xFFFFE39A), Color(0xFFE8B84A), Color(0xFF1A1200),
        listOf(0f to Color(0xFF05081A), 0.6f to Color(0xFF101A45), 1f to Color(0xFF35245C)),
        Stripes(true, Color(0xFF1A1742) to 24.dp), Stripes(false, Color(0xFFE8B84A) to 10.dp, Color(0xFF0B1233) to 10.dp),
        R.drawable.season_countdown_scene, R.drawable.season_countdown_fall, R.drawable.season_countdown_garland, R.drawable.season_countdown_hat),
    NEWYEAR("newyear", "お正月", "1/1〜7", "🎍",
        listOf(Color(0xFFC8102E), Color(0xFF8B0A20)), Color(0xFFFFE9A8), Color(0xFFB3122E), Color.White,
        listOf(0f to Color(0xFF7D1128), 0.55f to Color(0xFFD93A35), 1f to Color(0xFFFFB25C)),
        Stripes(true, Color(0xFF8B0A20) to 14.dp, Color(0xFF9C1028) to 14.dp), Stripes(true, Color(0xFFC8102E) to 14.dp, Color(0xFFE8B84A) to 4.dp, Color.White to 14.dp),
        R.drawable.season_newyear_scene, R.drawable.season_newyear_fall, R.drawable.season_newyear_garland, null);

    companion object {
        private val JST = ZoneId.of("Asia/Tokyo")
        fun now(): ZonedDateTime = ZonedDateTime.now(JST)

        /** 期間(月×100+日、日本時間)。サーバー(hub.js の SEASONS)から届いたら、そちらを使う */
        var periods: List<Pair<Season, IntRange>> = listOf(HALLOWEEN to 1025..1031, CHRISTMAS to 1220..1226, COUNTDOWN to 1227..1231, NEWYEAR to 101..107)
        fun of(d: LocalDate): Season? = (d.monthValue * 100 + d.dayOfMonth).let { day -> periods.firstOrNull { day in it.second }?.first }
    }
}

/** どの季節のテーマを使うか。"auto"(期間中のテーマ) / "off" / テーマ名。この端末に保存する */
object SeasonChoice {
    var value by mutableStateOf("auto"); private set
    var current by mutableStateOf(Season.of(Season.now().toLocalDate())); private set

    /** サーバーから届いた期間に合わせる。アプリを更新しなくても、期間の変更が反映される */
    fun applyPeriods(a: JSONArray?) {
        if (a == null) return
        Season.periods = (0 until a.length()).mapNotNull { i ->
            val x = a.optJSONArray(i) ?: return@mapNotNull null
            Season.entries.firstOrNull { it.key == x.optString(0) }?.let { it to x.optInt(1)..x.optInt(2) }
        }
        current = Season.of(Season.now().toLocalDate())
    }

    fun load() { value = Store.prefs.getString("season", "auto") ?: "auto" }
    fun choose(v: String) { value = v; Store.prefs.edit().putString("season", v).apply() }
    fun unlocked(s: Season) = s == current || Store.me?.themes?.contains(s.key) == true
    /** 解放していないテーマは使えないので、自動と同じにする */
    val usable get() = if (value == "auto" || value == "off" || Season.entries.any { it.key == value && unlocked(it) }) value else "auto"
    val active get() = when (val v = usable) { "off" -> null; "auto" -> current; else -> Season.entries.first { it.key == v } }

    /** 日付が変わったら切り替える。開いたまま期間に入ったときも、解放を記録してもらう */
    suspend fun watch() {
        while (true) {
            val now = Season.of(Season.now().toLocalDate())
            if (now != current) { current = now; if (now != null && Store.session == Session.ACTIVE) Store.reload() }
            val t = Season.now()
            delay(ChronoUnit.MILLIS.between(t, t.toLocalDate().plusDays(1).atStartOfDay(t.zone)).coerceIn(20, 60_000))
        }
    }
}

private fun DrawScope.stripes(s: Stripes) {
    val total = s.bands.sumOf { it.second.toPx().toDouble() }.toFloat()
    val stops = ArrayList<Pair<Float, Color>>()
    var at = 0f
    for ((color, width) in s.bands) { stops += at / total to color; at += width.toPx(); stops += at / total to color }
    val d = if (s.vertical) Offset(total, 0f) else Offset(total * 0.7071f, -total * 0.7071f)
    drawRect(Brush.linearGradient(*stops.toTypedArray(), start = Offset(0f, size.height), end = Offset(0f, size.height) + d, tileMode = TileMode.Repeated))
}
fun Modifier.stripes(s: Stripes) = drawBehind { stripes(s) }

private fun DrawScope.picture(image: ImageBitmap, x: Float, y: Float, w: Float, h: Float) =
    drawImage(image, dstOffset = IntOffset(x.toInt(), y.toInt()), dstSize = IntSize(ceil(w).toInt(), ceil(h).toInt()))

/** 見出しの下に吊るす飾り。ゆっくり明るさが変わる */
@Composable
fun Garland(s: Season, modifier: Modifier = Modifier) {
    val image = ImageBitmap.imageResource(s.garland)
    val alpha = rememberInfiniteTransition(label = "garland").animateFloat(1f, 0.6f, infiniteRepeatable(keyframes { durationMillis = 1600; 1f at 0; 1f at 780; 0.6f at 800; 0.6f at 1600 }), label = "garland")
    Spacer(modifier.fillMaxWidth().height(18.dp).clipToBounds().graphicsLayer { this.alpha = alpha.value }.drawBehind {
        val w = 96.dp.toPx()
        var x = 0f
        while (x < size.width) { picture(image, x, 0f, w, size.height); x += w }
    })
}

/** 画面の見出し。季節のテーマがないときは、いつもの見た目 */
@Composable
fun SeasonHead(content: @Composable (Season?) -> Unit) {
    val s = SeasonChoice.active ?: return content(null)
    Column {
        Box(Modifier.fillMaxWidth().background(Brush.linearGradient(s.head))) {
            Box(Modifier.padding(bottom = 16.dp)) { content(s) }
            Garland(s, Modifier.align(Alignment.BottomCenter))
        }
        Countdown(s)
    }
}

/** 年明けまでの残り時間 */
@Composable
fun Countdown(s: Season?) {
    if (s != Season.COUNTDOWN) return
    var left by remember { mutableLongStateOf(secondsToNewYear()) }
    LaunchedEffect(Unit) { while (true) { left = secondsToNewYear(); delay(250) } }
    val days = left / 86400
    val clock = "%02d:%02d:%02d".format(left / 3600 % 24, left / 60 % 60, left % 60)
    Column(Modifier.fillMaxWidth().background(Color(0xFF0B1233)).padding(8.dp), horizontalAlignment = Alignment.CenterHorizontally) {
        Text("${Season.now().year + 1}年まで あと", color = s.text, fontSize = 12.sp)
        Text(if (days > 0) "${days}日 $clock" else clock, color = s.text, fontSize = 26.sp, fontWeight = FontWeight.Bold, style = TextStyle(fontFeatureSettings = "tnum"))
    }
}
private fun secondsToNewYear(): Long {
    val now = Season.now()
    return ceil(ChronoUnit.MILLIS.between(now, LocalDate.of(now.year + 1, 1, 1).atStartOfDay(now.zone)) / 1000.0).toLong()
}

/** 大晦日の最後の10秒を大きく数えて、年が明けたらあいさつを出す */
@Composable
fun BoxScope.NewYearOverlay() {
    var text by remember { mutableStateOf<String?>(null) }
    var greeting by remember { mutableStateOf(false) }
    LaunchedEffect(Unit) {
        var last: Long? = null
        while (true) {
            val now = Season.now()
            val left = if (Season.of(now.toLocalDate()) == Season.COUNTDOWN) secondsToNewYear() else null
            val crossed = last != null && last <= 10 && left == null && now.dayOfYear == 1
            last = left
            if (SeasonChoice.usable == "off") text = null
            else if (crossed) { greeting = true; text = "${now.year}"; delay(10_000); greeting = false; text = null }
            else text = left?.takeIf { it <= 10 }?.toString()
            delay(if (left == null) 1000 else if (left > 15) 1000 else 100)
        }
    }
    val t = text ?: return
    val style = TextStyle(color = Color(0xFFFFE39A), fontWeight = FontWeight.Bold, textAlign = TextAlign.Center, shadow = Shadow(Color.Black, blurRadius = 24f))
    Column(Modifier.matchParentSize().then(if (greeting) Modifier.background(Color(0xB8080A20)) else Modifier), Arrangement.Center, Alignment.CenterHorizontally) {
        Text(t, fontSize = if (greeting) 104.sp else 180.sp, style = style)
        if (greeting) Text("あけましておめでとうございます", Modifier.padding(top = 8.dp), fontSize = 21.sp, style = style)
    }
}

/** トークの背景。空と景色 */
@Composable
fun SeasonBackground(s: Season, modifier: Modifier = Modifier) {
    val scene = ImageBitmap.imageResource(s.scene)
    Spacer(modifier.drawBehind {
        drawRect(Brush.verticalGradient(*s.sky.toTypedArray()))
        if (s == Season.HALLOWEEN) {
            val c = Offset(size.width * 0.82f, size.height * 0.16f)
            drawCircle(Color(0x40FFE9A6), 52.dp.toPx(), c)
            drawCircle(Color(0xFFFFE9A6), 34.dp.toPx(), c)
        }
        if (s == Season.NEWYEAR) {
            val c = Offset(size.width / 2, size.height - 118.dp.toPx())
            val r = 90.dp.toPx()
            drawCircle(Brush.radialGradient(0f to Color(0xFFFFCF4A), 0.5f to Color(0xFFFFCF4A), 1f to Color(0x00FFCF4A), center = c, radius = r), r, c)
            drawCircle(Color(0xFFFFF6C2), 38.dp.toPx(), c)
        }
        val w = 360.dp.toPx()
        val h = 140.dp.toPx()
        var x = 0f
        while (x < size.width) { picture(scene, x, size.height - h, w, h); x += w }
    })
}

/** 降る雪・飛ぶコウモリ・花びら・花火。メッセージの後ろに置く(絵は一度だけ描き、重ねた板を動かす) */
@Composable
fun SeasonFall(s: Season, modifier: Modifier = Modifier) {
    val image = ImageBitmap.imageResource(s.fall)
    val move = rememberInfiniteTransition(label = "fall")
    val period = when (s) { Season.HALLOWEEN -> 22_000; Season.NEWYEAR -> 18_000; Season.COUNTDOWN -> 1200; Season.CHRISTMAS -> 14_000 }
    val t = move.animateFloat(0f, 1f, infiniteRepeatable(tween(period, easing = LinearEasing), if (s == Season.COUNTDOWN) RepeatMode.Reverse else RepeatMode.Restart), label = "fall")
    Box(modifier.clipToBounds()) {
        Spacer(Modifier.layout { m, c ->
            val tile = 400.dp.roundToPx()
            val p = m.measure(Constraints.fixed(c.maxWidth + tile, c.maxHeight + tile))
            layout(c.maxWidth, c.maxHeight) { p.place(-tile, -tile) }
        }.graphicsLayer {
            val tile = 400.dp.toPx()
            when (s) {
                Season.COUNTDOWN -> alpha = 0.5f + 0.5f * t.value
                Season.HALLOWEEN -> { translationX = tile * t.value; translationY = 24.dp.toPx() * (1 - kotlin.math.abs(2 * t.value - 1)) }
                else -> translationY = tile * t.value
            }
        }.drawBehind {
            val tile = 400.dp.toPx()
            var y = 0f
            while (y < size.height) { var x = 0f; while (x < size.width) { picture(image, x, y, tile, tile); x += tile }; y += tile }
        })
    }
}

/** アイコンにかぶせる帽子 */
@Composable
fun Hatted(content: @Composable () -> Unit) {
    val hat = SeasonChoice.active?.hat
    Box {
        content()
        if (hat != null) Image(painterResource(hat), null, Modifier.offset((-7).dp, (-11).dp).size(30.dp, 24.dp).rotate(-18f))
    }
}
