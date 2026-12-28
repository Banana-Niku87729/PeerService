# ディレクトリ構成

> このファイルは自動で作られます。直接編集しても、次の更新で消えます。
> 使い方は [README.md](README.md) の「AIで編集する人へ」を見てください。

## AIへの指示

あなたは、このプロジェクトの変更を手伝います。ユーザーは、まだコードの中身を渡していません。次の順番で進めてください。

1. ユーザーが変えたい内容を読み、**必要なファイルを、下の一覧にあるパスのまま**挙げる。関係のないファイルは求めない
2. 「大きいファイルの中身」に載っているファイルは、全部ではなく、必要な部分を「`src/hub.js` の 100-250行」のように行の範囲で求めてよい
3. コードを受け取るまでは、中身を推測して実装しない。足りないファイルに気づいたら、追加で求める
4. 実装するときは、ファイルごとに「変更前」と「変更後」のコードを、そのまま検索して置き換えられる形で示す。変えていない部分を省略した「ファイル全体」は出さない
5. 最後に、変更したファイルと変更内容を、1行ずつまとめる(history.txt に貼るため)

## プロジェクトの概要

- **PeerLINE**: LINEのようなチャットアプリ。サーバーは `src/`(Cloudflare Workers + Durable Objects の SQLite + R2)、Web版の画面は `public/`(フレームワークなしのJavaScript)
- **PeerVIDEO**: ショート動画のサイト。`peervideo/` にあり、PeerLINEとは別のWorkerで動く。ログインの確認などにPeerLINEを使う
- **Windows版**: `desktop/`(C#)。Web版の画面をそのまま表示する
- **Android版**: `android/`(Kotlin + Jetpack Compose)。Web版とは別に作った画面なので、機能を増やすときは両方の変更が必要になることが多い

## 変えたい内容と、見るファイルの目安

| 変えたい内容 | 主なファイル |
| --- | --- |
| PeerLINEのWeb版の見た目 | `public/style.css` `public/extras.css` `public/index.html` |
| PeerLINEのWeb版の動き | `public/app.js` `public/index.html` |
| PeerLINEに機能を増やす | `src/hub.js` `public/app.js` `public/index.html` `public/style.css` |
| 季節のテーマの期間 | `src/hub.js` `public/extras.js` `android/app/src/main/java/com/rec877/peerline/Season.kt` の3つとも |
| Android版の画面 | `android/app/src/main/java/com/rec877/peerline/` の中 |
| Windows版のウィンドウや通知 | `desktop/PeerLINE/MainForm.cs` |
| PeerVIDEO | `peervideo/src/hub.js` `peervideo/public/app.js` `peervideo/public/style.css` |

## 変更するときの注意

- `public/app.js` の `openRoom` `startCall` `acceptCall` `openSettings` `call` `state` は、Android版の `Web.kt` からも使う。名前を変えるときは両方直す
- 画面に出す文字は `textContent` で入れる。ユーザーが書いた内容を `innerHTML` に入れない
- APIキーや秘密鍵を、コードに書かない

## 全体の構成

```text
.github/
  scripts/
    structure.mjs (166行) … AIに見せるための STRUCTURE.md を作る。GitHub Actions が自動で実行する
  workflows/
    structure.yml (31行) … main が変わるたびに、AIに見せるための STRUCTURE.md を作り直す
  structure-notes.json (70行)
android/
  app/
    src/
      debug/
        AndroidManifest.xml (4行)
      main/
        java/com/rec877/peerline/
          Api.kt (118行) … サーバーとの通信
          App.kt (51行) … アプリ全体の初期化
          Bubble.kt (227行) … メッセージの吹き出し
          Chat.kt (585行) … トーク画面と入力欄
          Home.kt (321行) … 友だち・トークの一覧画面
          Login.kt (116行) … ログイン・登録画面
          MainActivity.kt (234行) … 最初に開く画面と、画面の切り替え
          Media.kt (222行) … 画像・ファイルの準備と保存、効果音
          Models.kt (125行) … サーバーから受け取るデータの形
          Panels.kt (371行) … メッセージのメニュー・スタンプ・プロフィールなど、下から出る画面
          Push.kt (195行) … 通知の登録・受信・表示
          Season.kt (281行) … 季節のテーマ
          Settings.kt (228行) … 設定画面
          Store.kt (616行) … アプリの状態の管理と、サーバーとの同期
          Ui.kt (273行) … 色・文字・アイコンなど、共通の部品
          Update.kt (375行) … アプリの自動更新
          Viewer.kt (216行) … 写真・動画の全画面表示
          Web.kt (377行) … 通話や管理者メニューなど、Web版の画面をアプリ内で開く処理
        res/
          drawable-nodpi/
            [画像 17個: badge_eugenol.png, logo.png, season_christmas_fall.webp, season_christmas_garland.webp, season_christmas_hat.webp, season_christmas_scene.webp, season_countdown_fall.webp, season_countdown_garland.webp, season_countdown_hat.webp, season_countdown_scene.webp, season_halloween_fall.webp, season_halloween_garland.webp, season_halloween_hat.webp, season_halloween_scene.webp, season_newyear_fall.webp, season_newyear_garland.webp, season_newyear_scene.webp]
          drawable/
            badge_xmas2026.xml (20行)
            ic_mark.xml (5行)
            ic_monochrome.xml (5行)
          mipmap-anydpi-v26/
            ic_launcher.xml (5行)
          mipmap-hdpi/
            [画像 1個: ic_foreground.png]
          mipmap-mdpi/
            [画像 1個: ic_foreground.png]
          mipmap-xhdpi/
            [画像 1個: ic_foreground.png]
          mipmap-xxhdpi/
            [画像 1個: ic_foreground.png]
          mipmap-xxxhdpi/
            [画像 1個: ic_foreground.png]
          raw/
            [音 3個: peer_notification.ogg, peer_receive.ogg, peer_send.ogg]
          values-night/
            themes.xml (7行)
          values/
            strings.xml (1行)
            themes.xml (8行)
          xml/
            file_paths.xml (4行)
            no_backup.xml (4行)
        AndroidManifest.xml (86行) … Android版の権限・画面・サービスの宣言
    build.gradle.kts (85行) … Android版のビルド設定・バージョン・使うライブラリ
    proguard-rules.pro (3行)
  gradle/wrapper/
    gradle-wrapper.properties (7行)
    [gradle-wrapper.jar]
  tools/
    release.mjs (45行) … Android版の新しいバージョンを配る準備
    season-images.mjs (20行) … 季節のテーマの絵を、Web版からAndroid用に変換する
  .gitignore (5行)
  build.gradle.kts (4行)
  gradle.properties (4行)
  gradlew (249行)
  gradlew.bat (92行)
  settings.gradle.kts (7行)
desktop/
  PeerLINE/
    App.config (7行)
    MainForm.cs (395行) … Windows版のウィンドウ。Web版を表示し、タスクトレイに常駐する
    Native.cs (117行) … Windowsの機能(タイトルバー・通知など)の呼び出し
    PeerLINE.csproj (17行)
    Program.cs (56行) … Windows版の起動処理
    Settings.cs (66行) … Windows版の端末ごとの設定の保存
    Uninstaller.cs (41行) … Windows版のアンインストール
    app.manifest (13行)
    [画像 1個: PeerLINE.ico]
  Setup/
    Setup.cs (113行) … Windows版のセットアップ(インストーラー)
    Setup.csproj (14行)
  Directory.Build.props (21行) … Windows版の共通設定とバージョン番号
  build.ps1 (20行) … Windows版をビルドするスクリプト
peervideo/
  dev/
    router.js (6行) … ローカル確認専用。PeerLINEとPeerVIDEOを1つのアドレスで開く
    wrangler.toml (8行) … ローカル確認専用の設定
  public/
    _headers (6行) … PeerVIDEOを配信するときのHTTPヘッダー
    app.js (1236行) … PeerVIDEOの画面の動作
    index.html (66行) … PeerVIDEOの画面(HTML)
    manifest.webmanifest (15行) … PeerVIDEOのPWAの設定
    style.css (212行) … PeerVIDEOの見た目
    sw.js (40行) … PeerVIDEOのDMの通知(Service Worker)
    verify.svg (1行)
    [画像 3個: peervideo-192.png, peervideo-512.png, peervideo.png]
  src/
    hub.js (934行) … PeerVIDEOのサーバー本体。投稿・いいね・フォロー・DM・クレジット・管理者とデータベース
    index.js (91行) … PeerVIDEOのWorkerの入口。動画・画像の配信
    util.js (37行) … PeerVIDEOのサーバーで共通に使う小さな処理
  README.md (50行) … PeerVIDEOの仕様とデプロイ手順
  peervideo.svg (8行)
  wrangler.toml (39行) … PeerVIDEOのCloudflare Workersの設定
  [画像 1個: peervideo.png]
public/
  newyearcountdown/
    [画像 3個: peerline-countdown-192.png, peerline-countdown-512.png, peerline-countdown.png]
  xmas/
    [画像 3個: peerline-xmas-192.png, peerline-xmas-512.png, peerline-xmas.png]
  _headers (13行) … 配信するときのHTTPヘッダー
  app.js (5492行) … PeerLINEのWeb版の動作。画面の処理のほとんど
  badge-xmas2026.svg (2行)
  embeds.js (309行) … リンクのカード、YouTube・Spotifyの再生、送られたHTMLの表示
  extras.css (295行) … 季節のテーマとダークテーマの見た目
  extras.js (499行) … 表示設定(ダークテーマ・季節のテーマ)、演出、カウントダウン
  forgot.html (111行) … ID・パスワードを忘れた人のページ(HTML)
  forgot.js (226行) … ID・パスワードを忘れた人のページの動作
  index.html (838行) … PeerLINEのWeb版の画面(HTML)。設定画面や各ダイアログもここ
  manifest.webmanifest (14行) … PWA(ホーム画面に追加)の設定
  peerline.svg (6行)
  plaza.css (193行) … オンライン広場の見た目
  plaza.html (91行) … オンライン広場(3D)のページ(HTML)
  plaza.js (733行) … オンライン広場の動作。3Dの表示・操作・通信(サーバー側はsrc/hub.jsの「オンライン広場」)
  style.css (1333行) … PeerLINEのWeb版の見た目
  sw.js (56行) … 通知の受信(Service Worker)
  verify.svg (1行)
  [画像 7個: eugenol.png, peerline-192.png, peerline-512.png, peerline-countdown.png, peerline-monochrome.png, peerline.png, peerline_xmas.png]
  [音 3個: peer_notification.wav, peer_receive.wav, peer_send.wav]
src/
  cards.js (127行) … 広場のカードゲーム「カラーカード」のルール(通信と持ち時間はsrc/hub.jsの「カラーカード」)
  hub.js (4645行) … PeerLINEのサーバー本体。認証・トーク・メッセージ・ファイル・通知・通話・管理者機能とデータベース
  index.js (55行) … Workerの入口。URLを見て、APIをhub.jsへ渡し、画面のファイルを配信する
  links.js (180行) … リンクのプレビュー(OGP)と、送られたHTMLを安全に開くための処理
.gitattributes (3行)
.gitignore (14行)
LICENSE (661行) … ライセンス(AGPL-3.0)
README-PeerLINE.md (236行) … PeerLINEの仕様・デプロイ手順・注意点
README.md (26行) … このリポジトリの説明
history.txt (5行) … 変更した人が書く、変更の記録
package-lock.json (2078行) … ツールの正確なバージョン(自動生成。AIに渡す必要はない)
package.json (13行) … バージョン番号と、使っているツール
wrangler.toml (41行) … PeerLINEのCloudflare Workersの設定(ドメイン・データベース・管理者など)
```

## 大きいファイルの中身

200行以上のファイルの、どこに何があるかです。

### android/app/src/main/java/com/rec877/peerline/Bubble.kt

メッセージの吹き出し。全227行、約14千文字

```text
1-68行: 先頭部分(見出しなし)
69-74行: fun Modifier.press
75-84行: fun findLinks
85-89行: fun openLink
90-107行: fun rich
108-117行: fun bigEmoji
118-153行: fun Bubble
154-170行: fun QuoteBox
171-194行: fun FileView
195-208行: fun FileLine
209-227行: fun LinkPreview
```

### android/app/src/main/java/com/rec877/peerline/Chat.kt

トーク画面と入力欄。全585行、約36千文字

```text
1-128行: 先頭部分(見出しなし)
129-135行: class Row
136-153行: fun rowsOf
154-163行: fun ChatScreen
164-309行: fun ChatBody
310-318行: fun Center
319-374行: fun MessageRow
375-377行: fun Modifier.seasonLabel
378-391行: fun Meta
392-417行: fun Reactions
418-441行: fun SendingRow
442-457行: class Composer
458-555行: fun ComposerBar
556-568行: fun TopStrip
569-585行: fun MentionList
```

### android/app/src/main/java/com/rec877/peerline/Home.kt

友だち・トークの一覧画面。全321行、約19千文字

```text
1-89行: 先頭部分(見出しなし)
90-92行: fun sortedRooms
93-124行: fun HomeScreen
125-134行: fun SearchField
135-144行: fun TabTitle
145-187行: fun RoomsTab
188-197行: fun ConnectionBar
198-235行: fun RoomRow
236-254行: fun RoomMenu
255-284行: fun NewTalkSheet
285-321行: fun FriendsTab
```

### android/app/src/main/java/com/rec877/peerline/MainActivity.kt

最初に開く画面と、画面の切り替え。全234行、約12千文字

```text
1-56行: 先頭部分(見出しなし)
57-68行: class Screen
69-92行: object Nav
93-131行: class MainActivity
132-151行: fun Root
152-190行: fun Active
191-211行: fun BannerHost
212-233行: fun Notices
234-234行: fun penaltyText
```

### android/app/src/main/java/com/rec877/peerline/Media.kt

画像・ファイルの準備と保存、効果音。全222行、約11千文字

```text
1-34行: 先頭部分(見出しなし)
35-197行: object Media
198-217行: object Sounds
218-222行: fun sizeText
```

### android/app/src/main/java/com/rec877/peerline/Panels.kt

メッセージのメニュー・スタンプ・プロフィールなど、下から出る画面。全371行、約24千文字

```text
1-97行: 先頭部分(見出しなし)
98-147行: メッセージのメニュー
148-186行: スタンプ
187-220行: プロフィール
221-276行: トークの情報
277-371行: 相手を選ぶ画面
```

### android/app/src/main/java/com/rec877/peerline/Season.kt

季節のテーマ。全281行、約14千文字

```text
1-66行: 先頭部分(見出しなし)
67-69行: class Stripes
70-107行: class Season
108-139行: object SeasonChoice
140-147行: fun DrawScope.stripes
148-149行: fun Modifier.stripes
150-154行: fun DrawScope.picture
155-166行: fun Garland
167-179行: fun SeasonHead
180-190行: fun Countdown
191-197行: fun secondsToNewYear
198-223行: fun BoxScope.NewYearOverlay
224-247行: fun SeasonBackground
248-274行: fun SeasonFall
275-281行: fun Hatted
```

### android/app/src/main/java/com/rec877/peerline/Settings.kt

設定画面。全228行、約16千文字

```text
1-67行: 先頭部分(見出しなし)
68-100行: fun SettingsTab
101-105行: fun Body
106-108行: fun Note
109-134行: fun SettingsPage
135-159行: fun ProfilePage
160-172行: fun NotifyPage
173-183行: fun PrivacyPage
184-198行: fun SecurityPage
199-211行: fun StandingPage
212-228行: fun AccountsPage
```

### android/app/src/main/java/com/rec877/peerline/Store.kt

アプリの状態の管理と、サーバーとの同期。全616行、約33千文字

```text
1-93行: 先頭部分(見出しなし)
94-104行: 表示に使う名前など
105-162行: ログイン
163-234行: 初期データ
235-388行: リアルタイム受信
389-441行: メッセージの読み込み
442-504行: 送信
505-519行: メッセージの操作
520-530行: トークと友だち
531-576行: 設定
577-589行: 共通
590-616行: 端末への保存
```

### android/app/src/main/java/com/rec877/peerline/Ui.kt

色・文字・アイコンなど、共通の部品。全273行、約15千文字

```text
1-73行: 先頭部分(見出しなし)
74-94行: class ChatColors
95-100行: object ThemeChoice
101-109行: fun PeerTheme
110-114行: fun fmt
115-115行: fun at
116-116行: fun timeText
117-127行: fun dayText
128-137行: fun listTime
138-138行: fun fullTime
139-156行: fun presenceText
157-168行: fun Avatar
169-172行: fun UserAvatar
173-177行: fun RoomAvatar
178-191行: fun NameText
192-202行: fun Page
203-217行: fun Line
218-229行: fun UserLine
230-232行: fun SectionTitle
233-240行: fun CountBadge
241-249行: fun Empty
250-251行: class Confirm
252-257行: object Dialogs
258-264行: fun ConfirmHost
265-267行: fun Context.toast
268-273行: fun Context.run
```

### android/app/src/main/java/com/rec877/peerline/Update.kt

アプリの自動更新。全375行、約19千文字

```text
1-55行: 先頭部分(見出しなし)
56-57行: class Release
58-72行: class UpdateState
73-297行: object Updater
298-307行: class UpdateJob
308-319行: class UpdateReceiver
320-328行: fun rememberAllowed
329-347行: fun UpdateCard
348-358行: fun updateText
359-375行: fun UpdatePage
```

### android/app/src/main/java/com/rec877/peerline/Viewer.kt

写真・動画の全画面表示。全216行、約11千文字

```text
1-75行: 先頭部分(見出しなし)
76-78行: class ViewerRequest
79-85行: fun player
86-113行: fun ViewerHost
114-153行: fun ZoomImage
154-169行: fun VideoView
170-200行: object Audio
201-216行: fun AudioBar
```

### android/app/src/main/java/com/rec877/peerline/Web.kt

通話や管理者メニューなど、Web版の画面をアプリ内で開く処理。全377行、約21千文字

```text
1-70行: 先頭部分(見出しなし)
71-72行: object CallState
73-82行: fun startCall
83-248行: class WebActivity
249-263行: class CallService
264-288行: fun IncomingCallHost
289-299行: fun CallButton
300-377行: class PageActivity
```

### desktop/PeerLINE/MainForm.cs

Windows版のウィンドウ。Web版を表示し、タスクトレイに常駐する。全395行、約16千文字

```text
1-35行: 先頭部分(見出しなし)
36-74行: MainForm(Uri home, string suffix, bool startHidden)
75-80行: void SetVisibleCore(bool value)
81-85行: void Post(Action action)
86-96行: void Open()
97-106行: void Quit()
107-199行: Task StartAsync()
200-227行: void OpenInBrowser(string text)
228-237行: Task NotifyAsync(string title, string body, string? roomId, string? icon)
238-332行: Task<Bitmap> LoadAvatarAsync(string? url)
333-339行: void OnShown(EventArgs e)
340-345行: void OnVisibleChanged(EventArgs e)
346-351行: void OnResize(EventArgs e)
352-357行: void OnActivated(EventArgs e)
358-379行: void OnFormClosing(FormClosingEventArgs e)
380-395行: void Dispose(bool disposing)
```

### peervideo/public/app.js

PeerVIDEOの画面の動作。全1236行、約62千文字

```text
1-5行: 先頭部分(見出しなし)
6-135行: 部品
136-236行: 下から出る画面
237-503行: 動画の再生画面
504-536行: ホーム
537-593行: 一覧などの画面
594-664行: DMの通知
665-819行: DM
820-887行: プロフィール
888-1081行: 投稿
1082-1130行: 管理者
1131-1175行: 画面の切り替え
1176-1236行: 起動
```

### peervideo/src/hub.js

PeerVIDEOのサーバー本体。投稿・いいね・フォロー・DM・クレジット・管理者とデータベース。全934行、約53千文字

```text
1-3行: 先頭部分(見出しなし)
4-117行: 設定
118-183行: ログインと利用権
184-214行: クレジット
215-246行: 保存量
247-276行: Workerから直接呼ばれる処理
277-486行: API
487-555行: 一覧
556-622行: 反応
623-717行: DM
718-756行: 通知
757-796行: プロフィール
797-901行: 投稿
902-934行: 管理者
```

### public/app.js

PeerLINEのWeb版の動作。画面の処理のほとんど。全5492行、約205千文字

```text
1-115行: 先頭部分(見出しなし)
116-145行: API
146-212行: 小さなヘルパー
213-308行: オンライン状態
309-343行: 画面切り替え
344-419行: 認証
420-524行: アカウントの切り替え(PWAだけ)
525-607行: 起動・同期
608-718行: WebSocket(リアルタイム受信)
719-876行: 通知
877-914行: メンション(@ID)
915-1084行: ルーム一覧
1085-1306行: トークルーム
1307-1344行: 既読表示
1345-1514行: メッセージの長押しメニュー(リアクション・コピー・編集・削除)
1515-1589行: 返信
1590-1665行: 編集
1666-1777行: リアクション
1778-1814行: 動画
1815-2055行: 音声
2056-2112行: メッセージ受信
2113-2239行: 送信
2240-2351行: ＋ボタンのメニュー
2352-2441行: @を入力したときの候補
2442-2601行: スタンプ
2602-2631行: 友だち追加
2632-2689行: グループ
2690-2797行: メンバー追加
2798-2828行: メンバー一覧
2829-2864行: 既読した人・リアクションした人の一覧
2865-2965行: 転送
2966-3168行: 公式アカウントからの送信(管理者)
3169-3242行: ユーザー情報
3243-3393行: プロフィール
3394-3533行: 2段階認証
3534-3623行: 有効にする前の警告
3624-3653行: バックアップコードの表示(この画面でしか見られない)
3654-3673行: PeerVIDEO(別のシステム)
3674-3716行: 管理者設定
3717-3724行: クリスマス限定バッジ2026(権限や特典はない)
3725-3738行: Eugenolとの連携
3739-3747行: スターメンバー(付与は管理者だけ。付与されても通知やバッジは出さず、ここで確認する)
3748-3817行: 招待コード(発行できる人だけに出る)
3818-4000行: アカウントのステータス
4001-4025行: 管理者による閲覧のお知らせ
4026-4199行: 管理者用のトーク閲覧(読み取り専用)
4200-4378行: アカウント再設定の申請(管理者用)
4379-4400行: 自分のアカウントの再設定が承認されたとき
4401-4694行: ペナルティ・アカウント停止(管理者用)
4695-5359行: 通話(1対1・グループ)
5360-5474行: 通話の安全確認(管理者用)
5475-5492行: 初期化
```

### public/embeds.js

リンクのカード、YouTube・Spotifyの再生、送られたHTMLの表示。全309行、約11千文字

```text
1-4行: 先頭部分(見出しなし)
5-133行: リンク
134-168行: つかんで動かす
169-192行: YouTube・Spotify
193-309行: 送られたHTML
```

### public/extras.css

季節のテーマとダークテーマの見た目。全295行、約55千文字

```text
1-66行: 先頭部分(見出しなし)
67-168行: 季節のテーマ(配色と装飾)
169-233行: カウントダウン
234-295行: ダークテーマの視認性の改善
```

### public/extras.js

表示設定(ダークテーマ・季節のテーマ)、演出、カウントダウン。全499行、約19千文字

```text
1-8行: 先頭部分(見出しなし)
9-29行: function renderEggRooms
30-57行: function handleEggCommand
58-67行: function closeEggGame
68-85行: function openEggGame
86-94行: function gameControls
95-176行: function mount2048
177-286行: function mountBreakout
287-364行: function startGravityEgg
365-367行: function readAppearance
368-383行: function saveAppearance
384-394行: function seasonOf
395-400行: function seasonChoice
401-421行: function renderSeasonSelect
422-444行: function applyAppearance
445-460行: function updateCountdown
461-499行: function tickCountdown
```

### public/forgot.js

ID・パスワードを忘れた人のページの動作。全226行、約9千文字

```text
1-12行: 先頭部分(見出しなし)
13-32行: async function api
33-48行: function addMessageField
49-96行: function initForm
97-109行: async function loadStatus
110-137行: function renderStatus
138-160行: async function enablePush
161-180行: function initReceive
181-226行: async function initReset
```

### public/index.html

PeerLINEのWeb版の画面(HTML)。設定画面や各ダイアログもここ。全838行、約47千文字

```text
1-19行: 先頭部分(見出しなし)
20-22行: 年越しの瞬間の演出(操作の邪魔はしない)
23-50行: ログイン / アカウント作成画面
51-59行: 音声プレーヤー(トークを移動しても再生を続ける)
60-68行: YouTube・Spotifyのプレーヤー(上の部分をつかんで動かせる)
69-71行: 最小化したHTMLのファビコンを並べる場所
72-206行: メイン画面
207-458行: 設定
459-474行: グループ作成モーダル
475-496行: 管理者用のトーク閲覧モーダル
497-520行: 動画の再生
521-552行: 公式アカウントからの送信(管理者用)
553-565行: アカウント再設定の申請(管理者用)
566-578行: 通話の安全確認(管理者用)
579-591行: ペナルティ・アカウント停止(管理者用)
592-604行: アカウントに警告が行われたことを知らせる
605-617行: 自分のアカウントの再設定が承認されたことを知らせる
618-638行: 通話。応答するまでは大きく、つながったあとは上に小さく表示する
639-659行: マイクが許可されていないとき、その場で案内する
660-677行: 通話モードのルール(はじめて通話するときに表示)
678-691行: グループ情報(メンバー一覧)モーダル
692-706行: メンバー追加モーダル
707-716行: 既読した人の一覧モーダル
717-731行: メッセージの転送先を選ぶモーダル
732-740行: リアクションの絵文字を選ぶモーダル
741-766行: スタンプモーダル
767-787行: ユーザー情報モーダル
788-801行: アカウントの切り替え(PWAだけ)
802-821行: 2段階認証を有効にする前の警告
822-838行: バックアップコード
```

### public/plaza.js

オンライン広場の動作。3Dの表示・操作・通信(サーバー側はsrc/hub.jsの「オンライン広場」)。全733行、約27千文字

```text
1-25行: 先頭部分(見出しなし)
26-87行: 画面の部品
88-401行: 3D
402-483行: 通信
484-626行: ミニゲームの店(カラーカード)
627-733行: 操作
```

### public/style.css

PeerLINEのWeb版の見た目。全1333行、約57千文字

```text
1-18行: 先頭部分(見出しなし)
19-61行: ログイン画面
62-74行: メインアプリ枠
75-140行: 左端ナビゲーションバー
141-205行: サイドバー（トーク一覧）
206-273行: 共通アバタースタイル
274-337行: 右側チャットエリア（LINE風トーク背景）
338-349行: メッセージ履歴エリア
350-471行: LINE風吹き出しレイアウト
472-516行: 下部入力フォーム
517-561行: モーダル
562-619行: 画面上部から降りてくるLINE風ポップアップバナー
620-692行: v2 追加分
693-754行: オンライン状態・ユーザー情報・メンバー一覧
755-829行: 編集・リアクション
830-841行: 管理者・認証マーク・ピン留め
842-868行: 管理者用のトーク閲覧
869-892行: ＋ボタン
893-896行: 転送
897-903行: 公式アカウントからの送信(管理者)
904-929行: 返信
930-945行: スタンプ
946-949行: 名前・ID
950-973行: ID・パスワードを忘れた人のページ
974-995行: アカウント再設定の申請(管理者用)
996-1006行: 動画
1007-1028行: 音声
1029-1105行: 設定
1106-1251行: アカウントのステータス・ペナルティ
1252-1262行: メンション
1263-1276行: 2段階認証
1277-1283行: アカウントの切り替え
1284-1300行: リンク
1301-1314行: YouTube・Spotifyのプレーヤー
1315-1333行: 送られたHTML
```

### src/hub.js

PeerLINEのサーバー本体。認証・トーク・メッセージ・ファイル・通知・通話・管理者機能とデータベース。全4645行、約224千文字

```text
1-5行: 先頭部分(見出しなし)
6-56行: 設定
57-92行: アカウントのステータス(ペナルティ)
93-168行: 通話・公式Bot
169-301行: ユーティリティ
302-307行: アカウントの切り替え(画面ではPWAだけで使える)
308-556行: 2段階認証(TOTP: RFC 6238 / SHA-1・6桁・30秒)
557-717行: Durable Object 本体
718-898行: ルーティング
899-908行: 認証
909-1026行: PeerVIDEO(別のWorker)から呼ばれる処理。画面からは呼べない
1027-1194行: 招待コード
1195-1264行: アカウントの切り替え
1265-1417行: 2段階認証
1418-1600行: 初期データ
1601-1635行: WebSocket
1636-1805行: オンライン広場
1806-1917行: カラーカード(広場のミニゲームの店)
1918-2123行: オンライン状態
2124-2158行: ブロック
2159-2365行: 友だち(DM)・グループ
2366-2497行: スタンプ
2498-2511行: スターメンバー・ファイルの上限
2512-2524行: Eugenolとの連携
2525-2632行: 記念のバッジ
2633-2744行: 大きい添付ファイル
2745-2989行: 管理者
2990-3167行: アカウントのステータス・ペナルティ
3168-3186行: 公式Bot
3187-3347行: 公式アカウントからの送信(管理者)
3348-3354行: 通話(1対1の音声通話)
3355-3845行: 通話できる時間帯(管理者が変えられる)
3846-4150行: ID・パスワードを忘れた人の再設定
4151-4539行: メッセージ
4540-4645行: リンクのプレビュー
```
