# PeerVIDEO

ショート動画の投稿・視聴サイト(`https://rec877.com/peervideo`)。PeerLINEとは別のWorker・別のデータベース・別のR2バケットで動きます。
PeerLINEとつながっているのは、ログインの確認、管理者の判定、アイコンの画像チェック、通知の送信だけです。

## デプロイ手順 (PowerShell)

`peerline` フォルダ(1つ上のフォルダ)で、**この順番で**実行します。PeerVIDEOはPeerLINEに追加した処理を呼ぶため、PeerLINEが先です。

```powershell
npx wrangler r2 bucket create peervideo-files        # 初回のみ
npx wrangler deploy                                  # PeerLINE
npx wrangler deploy -c peervideo/wrangler.toml       # PeerVIDEO
```

管理者でPeerVIDEOを開き、「プロフィール」→「管理者メニュー」→「利用できる人」にPeerLINEのIDを追加します。追加された人のPeerLINEに、PeerVIDEOへのボタンが出ます(PeerLINEを開き直すと反映)。

全員に公開するときは、管理者メニューの「決めた人だけ使える」をオフにします(初期設定はオン)。オフの間は、PeerLINEのアカウントがある人全員が使えます。ログインしていない人も、動画・コメント・プロフィール・検索を見るだけならできます(保存・いいね・投稿などはログインが必要。視聴回数にも数えない)。オンの間は、未ログインでは何も見られません。

## ローカル確認

```powershell
npx wrangler dev -c peervideo/dev/wrangler.toml -c wrangler.toml -c peervideo/wrangler.toml
```

`http://localhost:8787/peerline/` と `http://localhost:8787/peervideo/` の両方が開けます。

## 仕様

- 動画: MP4・MOV・WebM、100MB・3分まで。10MBずつ分けて送り、途中で切れた部分だけ送り直す。変換はしないので、再生できるかは見る側の端末による(iPhoneのHEVCなど)
- クレジット: 上限300。1MBにつき1(最低5)。1時間に4回復(0から満タンまで約3日)。取り消し・失敗では返却、投稿後の削除では返却しない
- 全回復ボタン: 投稿画面から、1人につき1週間に1回だけ満タンにできる(間隔は `src/hub.js` の `REFILL_MS`)
- 保存容量: 合計8GBに達すると新しい投稿を断る。R2の無料枠10GBは**アカウント全体**で共有なので、PeerLINEの添付ファイルが2GBを超えると無料枠を超えうる。見る・保存する通信量は、R2では無料
- DM: 1対1で、文字(500文字まで)とPeerVIDEOの動画を送れる。PeerLINEのトークとは別。フォローも返信もしていない相手には3件までで、受け取った側では「リクエスト」に出る。送信取り消し・ブロック(DMだけ)・通報ができる
- DMは暗号化せずに保存する。管理者の画面に出るのは、通報されたメッセージだけ
- DMの新着は、トークを開いている間は約5秒ごと(3分動きがなければ20秒ごと)、それ以外は2分ごとに確認する
- DMの通知: DMの画面(プロフィールの「DM」)で端末ごとにオンにする。PeerLINEの通知とは別の登録で、送信にはPeerLINEの `VAPID_PRIVATE_KEY` を使う(送る処理は `src/hub.js` の `peervideoPush`)。PeerLINEからログアウトした端末には送らない。iPhoneはホーム画面に追加したときだけ使える
- ホームのタブ: フォロー中 / おすすめ(未視聴・新しさ・反応の多さ) / 新着(全員の動画を新しい順) / ランダム(全部見終わるまで同じ動画は出ない)
- いいねとブックマークの一覧は本人だけに見える。ブックマーク数といいね数は全員に見える
- 管理者は、利用者の追加・削除、クレジットの変更、通報の確認、すべての動画とコメントの削除ができる
- 動画とサムネイルの中身は自動チェックしない(通報と管理者の削除で対応する)。アイコンだけはPeerLINEと同じGroqのチェックを通す

## 数字を変える場所

| 変えたいもの | 場所 |
| --- | --- |
| 保存容量の上限 | `wrangler.toml` の `MAX_STORAGE_GB` |
| クレジットの上限・回復量・必要量 | `src/hub.js` の先頭(必要量は `public/app.js` の `costOf` も同じ式にする) |
| DMの文字数・相手が受け入れる前に送れる件数 | `src/hub.js` の `MAX_DM` `DM_REQUEST_MAX`(件数は `public/app.js` の案内文にも書いてある) |
| 動画の大きさ・長さ | `src/hub.js` の `MAX_VIDEO` `MAX_SECONDS` |
