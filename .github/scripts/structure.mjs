// AIに見せるための STRUCTURE.md を作る。GitHub Actions が自動で実行する
// 手元で試すとき(リポジトリのフォルダで): node .github/scripts/structure.mjs
// ファイルの説明は .github/structure-notes.json に書く。書いていないファイルは、先頭のコメントを使う
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";

const OUT = "STRUCTURE.md";
const BIG = 200; // この行数以上のファイルは、中の区切りも載せる
const BINARY = /\.(png|jpe?g|webp|gif|ico|wav|ogg|mp3|jar|otf|ttf|woff2?|zip)$/i;
const notes = JSON.parse(readFileSync(".github/structure-notes.json", "utf8"));

const files = execFileSync("git", ["-c", "core.quotepath=off", "ls-files", "-z", "--cached", "--others", "--exclude-standard"], { encoding: "utf8" })
  .split("\0").filter((f) => f && f !== OUT && existsSync(f)).sort();

const info = new Map();
for (const file of files) {
  if (BINARY.test(file)) continue;
  const text = readFileSync(file, "utf8").replaceAll("\r\n", "\n");
  const lines = text.split("\n");
  if (lines.at(-1) === "") lines.pop();
  info.set(file, { lines, chars: text.length, note: notes[file] || firstComment(file, lines) });
}

// 先頭の2行までにある1行コメント
function firstComment(file, lines) {
  if (!/\.(m?js|kts?|cs|css|html|ps1|toml|ya?ml)$/.test(file)) return "";
  for (const line of lines.slice(0, 2)) {
    const m = line.replace(/^\uFEFF/, "").match(/^\s*(?:\/\/|\/\*+|#|<!--)\s*(.+?)\s*(?:\*\/|-->)?$/);
    if (m) return m[1];
  }
  return "";
}

// ファイルの中の区切り: [行番号, 見出し]
function sections(file, lines) {
  const found = [];
  const match = (re) => lines.forEach((line, i) => { const m = line.match(re); if (m) found.push([i + 1, m[1].trim()]); });
  if (file.endsWith(".html")) match(/^ {0,2}<!--\s*(.+?)\s*-->/);
  else match(/^\s*(?:\/\/|\/\*|#)\s*(?:={3,}|-{3,})\s*(.+?)\s*(?:={3,}|-{3,}).*$/);
  // 区切りのコメントが少ないファイルは、関数やクラスの名前を使う
  if (found.length < 4 && /\.(m?js|kt|cs)$/.test(file)) {
    found.length = 0;
    if (file.endsWith(".kt")) match(/^(?:(?:private|internal|public|data|enum|sealed|suspend|inline|open|abstract) )*((?:fun|class|object|interface) (?:<[^>]+> )?[\w.]+)/);
    else if (file.endsWith(".cs")) match(/^ {4,8}(?:(?:public|private|protected|internal|static|override|async|sealed|partial|readonly|extern) )+(?!const|readonly)(.*?\w+ ?\([^)]*\)?|(?:class|enum|struct) \w+)(?!.*;\s*$)/);
    else match(/^(?:export )?((?:async )?function \w+|class \w+)/);
  }
  // 最初の見出しより前の部分。CSSで長いときは、行頭のコメントを見出しの代わりにする
  if (found.length && found[0][0] > 1) {
    const before = lines.slice(0, found[0][0] - 1);
    const extra = file.endsWith(".css") && before.length >= BIG
      ? before.flatMap((line, i) => { const m = line.match(/^\/\*\s*(.+?)\s*\*\/\s*$/); return m ? [[i + 1, m[1]]] : []; }) : [];
    if (extra[0]?.[0] !== 1) extra.unshift([1, "先頭部分(見出しなし)"]);
    found.unshift(...extra);
  }
  return found;
}

// 「画像 3個」のように、文字ではないファイルはまとめる
function binaries(list) {
  const kinds = { 画像: /\.(png|jpe?g|webp|gif|ico)$/i, 音: /\.(wav|ogg|mp3)$/i };
  const parts = [];
  let rest = list;
  for (const [name, re] of Object.entries(kinds)) {
    const hit = rest.filter((f) => re.test(f));
    rest = rest.filter((f) => !re.test(f));
    if (hit.length) parts.push(`${name} ${hit.length}個: ${hit.join(", ")}`);
  }
  if (rest.length) parts.push(rest.join(", "));
  return parts;
}

const tree = {};
for (const file of files) {
  const parts = file.split("/");
  const name = parts.pop();
  let dir = tree;
  for (const part of parts) dir = dir[part + "/"] ??= {};
  dir[name] = file;
}
const out = [];
function draw(dir, indent) {
  const entries = Object.entries(dir);
  for (let [name, value] of entries.filter(([, v]) => typeof v === "object")) {
    // 中にフォルダが1つしかないときは、1行にまとめる
    for (let only = Object.entries(value); only.length === 1 && typeof only[0][1] === "object"; only = Object.entries(value)) {
      name += only[0][0];
      value = only[0][1];
    }
    out.push(`${indent}${name}`);
    draw(value, indent + "  ");
  }
  const own = entries.filter(([, v]) => typeof v === "string");
  for (const [name, file] of own) {
    const i = info.get(file);
    if (i) out.push(`${indent}${name} (${i.lines.length}行)${i.note ? " … " + i.note : ""}`);
  }
  for (const text of binaries(own.filter(([, f]) => !info.has(f)).map(([n]) => n))) out.push(`${indent}[${text}]`);
}
draw(tree, "");

const details = [];
for (const [file, { lines, chars, note }] of info) {
  if (lines.length < BIG) continue;
  const list = sections(file, lines);
  if (!list.length) continue;
  details.push(`### ${file}`, "", `${note ? note + "。" : ""}全${lines.length}行、約${Math.max(1, Math.round(chars / 1000))}千文字`, "", "```text");
  list.forEach(([line, title], n) => {
    const end = (list[n + 1]?.[0] ?? lines.length + 1) - 1;
    details.push(`${line}-${end}行: ${title}`);
  });
  details.push("```", "");
}

writeFileSync(OUT, `# ディレクトリ構成

> このファイルは自動で作られます。直接編集しても、次の更新で消えます。
> 使い方は [README.md](README.md) の「AIで編集する人へ」を見てください。

## AIへの指示

あなたは、このプロジェクトの変更を手伝います。ユーザーは、まだコードの中身を渡していません。次の順番で進めてください。

1. ユーザーが変えたい内容を読み、**必要なファイルを、下の一覧にあるパスのまま**挙げる。関係のないファイルは求めない
2. 「大きいファイルの中身」に載っているファイルは、全部ではなく、必要な部分を「\`src/hub.js\` の 100-250行」のように行の範囲で求めてよい
3. コードを受け取るまでは、中身を推測して実装しない。足りないファイルに気づいたら、追加で求める
4. 実装するときは、ファイルごとに「変更前」と「変更後」のコードを、そのまま検索して置き換えられる形で示す。変えていない部分を省略した「ファイル全体」は出さない
5. 最後に、変更したファイルと変更内容を、1行ずつまとめる(history.txt に貼るため)

## プロジェクトの概要

- **PeerLINE**: LINEのようなチャットアプリ。サーバーは \`src/\`(Cloudflare Workers + Durable Objects の SQLite + R2)、Web版の画面は \`public/\`(フレームワークなしのJavaScript)
- **PeerVIDEO**: ショート動画のサイト。\`peervideo/\` にあり、PeerLINEとは別のWorkerで動く。ログインの確認などにPeerLINEを使う
- **Windows版**: \`desktop/\`(C#)。Web版の画面をそのまま表示する
- **Android版**: \`android/\`(Kotlin + Jetpack Compose)。Web版とは別に作った画面なので、機能を増やすときは両方の変更が必要になることが多い

## 変えたい内容と、見るファイルの目安

| 変えたい内容 | 主なファイル |
| --- | --- |
| PeerLINEのWeb版の見た目 | \`public/style.css\` \`public/extras.css\` \`public/index.html\` |
| PeerLINEのWeb版の動き | \`public/app.js\` \`public/index.html\` |
| PeerLINEに機能を増やす | \`src/hub.js\` \`public/app.js\` \`public/index.html\` \`public/style.css\` |
| 季節のテーマの期間 | \`src/hub.js\` \`public/extras.js\` \`android/app/src/main/java/com/rec877/peerline/Season.kt\` の3つとも |
| Android版の画面 | \`android/app/src/main/java/com/rec877/peerline/\` の中 |
| Windows版のウィンドウや通知 | \`desktop/PeerLINE/MainForm.cs\` |
| PeerVIDEO | \`peervideo/src/hub.js\` \`peervideo/public/app.js\` \`peervideo/public/style.css\` |

## 変更するときの注意

- \`public/app.js\` の \`openRoom\` \`startCall\` \`acceptCall\` \`openSettings\` \`call\` \`state\` は、Android版の \`Web.kt\` からも使う。名前を変えるときは両方直す
- 画面に出す文字は \`textContent\` で入れる。ユーザーが書いた内容を \`innerHTML\` に入れない
- APIキーや秘密鍵を、コードに書かない

## 全体の構成

\`\`\`text
${out.join("\n")}
\`\`\`

## 大きいファイルの中身

${BIG}行以上のファイルの、どこに何があるかです。

${details.join("\n").trimEnd()}
`);
console.log(`${OUT}: ${files.length} ファイル`);
