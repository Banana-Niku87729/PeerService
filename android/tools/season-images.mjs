// 季節のテーマの絵を、Web版(public/extras.css)のSVGからAndroid用の画像に変換する
// Web版の絵を変えたら、プロジェクトのフォルダで: node android/tools/season-images.mjs
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const root = new URL("../../", import.meta.url);
const css = readFileSync(new URL("public/extras.css", root), "utf8");
// 描く大きさ(dp)と倍率。画面側(Season.kt)の大きさと合わせる
const PARTS = { scene: [360, 3], fall: [400, 2], garland: [96, 4], hat: [40, 4] };

for (const [, season, body] of css.matchAll(/:root\[data-season="(\w+)"\] \{([\s\S]*?)\n\}/g))
  for (const [part, [width, scale]] of Object.entries(PARTS)) {
    const found = body.match(new RegExp(`--x-${part}: url\\("data:image/svg\\+xml,([^"]+)"\\)`));
    if (!found) { console.log(`${season} に ${part} はありません`); continue; }
    const file = `android/app/src/main/res/drawable-nodpi/season_${season}_${part}.webp`;
    const info = await sharp(Buffer.from(decodeURIComponent(found[1])), { density: 72 * scale })
      .resize({ width: width * scale }).webp({ lossless: true, effort: 6 }).toFile(fileURLToPath(new URL(file, root)));
    console.log(file, `${info.width}x${info.height}`, info.size);
  }
