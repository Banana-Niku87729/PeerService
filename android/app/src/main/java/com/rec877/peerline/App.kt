package com.rec877.peerline

import android.app.Application
import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import android.webkit.WebView
import androidx.lifecycle.DefaultLifecycleObserver
import androidx.lifecycle.LifecycleOwner
import androidx.lifecycle.ProcessLifecycleOwner
import coil3.ImageLoader
import coil3.PlatformContext
import coil3.SingletonImageLoader
import coil3.disk.DiskCache
import coil3.gif.AnimatedImageDecoder
import coil3.network.okhttp.OkHttpNetworkFetcherFactory
import coil3.request.crossfade
import kotlinx.coroutines.launch
import okio.Path.Companion.toOkioPath

class App : Application(), SingletonImageLoader.Factory {
    override fun onCreate() {
        super.onCreate()
        // 送られたHTMLを開くプロセス。ログイン情報は読み込まず、WebViewの保存場所も分ける
        if (getProcessName().endsWith(":page")) {
            WebView.setDataDirectorySuffix("page")
            return
        }
        Api.init(this)
        Notify.init(this)
        Store.init(this)
        Updater.init(this)
        ProcessLifecycleOwner.get().lifecycle.addObserver(object : DefaultLifecycleObserver {
            override fun onStart(owner: LifecycleOwner) { Store.onForeground(); Updater.onForeground(this@App) }
            override fun onStop(owner: LifecycleOwner) { Store.onBackground(); Updater.onBackground(this@App) }
        })
        (getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager).registerDefaultNetworkCallback(object : ConnectivityManager.NetworkCallback() {
            override fun onAvailable(network: Network) { Store.scope.launch { Store.onNetworkBack() } }
        })
    }

    // アイコンや写真も、APIと同じログイン情報で読み込む。IDごとに中身は変わらないので、端末に保存して使い回す
    override fun newImageLoader(context: PlatformContext) = ImageLoader.Builder(context)
        .components {
            add(OkHttpNetworkFetcherFactory(callFactory = { Api.http }))
            add(AnimatedImageDecoder.Factory())
        }
        .diskCache { DiskCache.Builder().directory(cacheDir.resolve("images").toOkioPath()).maxSizeBytes(256L shl 20).build() }
        .crossfade(true)
        .build()
}
