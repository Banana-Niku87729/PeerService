// Android版の公開の準備。ビルドして、自動更新で配る場所(public/app)と dist に置く
// 使い方(プロジェクトのフォルダで): node android/tools/release.mjs "変わったことの短い説明"
// このあと PeerLINE をデプロイすると、使っている人のアプリが自動で新しくなる
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
const android = join(root, "android");
const stop = (text) => { console.error(text); process.exit(1); };
if (!existsSync(join(android, "keystore.properties"))) stop("署名鍵(keystore.properties)がありません。違う鍵で作ると、今のアプリを更新できません");

const env = { ...process.env };
const jbr = "C:/Program Files/Android/Android Studio/jbr";
if (existsSync(jbr)) env.JAVA_HOME = jbr;
execFileSync("cmd", ["/c", ".\\gradlew.bat", "assembleRelease", "--console=plain", "-q"], { cwd: android, env, stdio: "inherit" });

const out = join(android, "app/build/outputs/apk/release");
const built = join(out, "app-release.apk");
const { versionCode, versionName } = JSON.parse(readFileSync(join(out, "output-metadata.json"), "utf8")).elements[0];

// 前に配ったものと、同じ鍵で署名されているか
const sdk = env.ANDROID_HOME || join(homedir(), "AppData/Local/Android/Sdk");
const tools = join(sdk, "build-tools", readdirSync(join(sdk, "build-tools")).sort((a, b) => a.localeCompare(b, "en", { numeric: true })).at(-1));
const signer = (apk) => execFileSync(join(env.JAVA_HOME || "", env.JAVA_HOME ? "bin/java" : "java"), ["-jar", join(tools, "lib/apksigner.jar"), "verify", "--print-certs", apk], { encoding: "utf8" }).match(/SHA-256 digest: (\w+)/)[1];
const dist = join(root, "dist/PeerLINE.apk");
if (existsSync(dist) && signer(dist) !== signer(built)) stop("前に配ったアプリと署名鍵が違います。このままでは更新できません");

const data = readFileSync(built);
const sha256 = createHash("sha256").update(data).digest("hex");
const folder = join(root, "public/app");
const info = join(folder, "android.json");
if (existsSync(info)) {
  const before = JSON.parse(readFileSync(info, "utf8"));
  if (versionCode < before.versionCode || (versionCode === before.versionCode && process.argv[3] !== "--redo"))
    stop(`versionCode が ${versionCode} のままです。android/app/build.gradle.kts で ${before.versionCode + 1} 以上にしてください(まだデプロイしていないなら、最後に --redo を付けると作り直せます)`);
}
mkdirSync(folder, { recursive: true });
copyFileSync(built, join(folder, "PeerLINE.apk"));
copyFileSync(built, dist);
writeFileSync(info, JSON.stringify({ versionCode, versionName, sha256, size: data.length, notes: process.argv[2] || "" }, null, 2) + "\n");
console.log(`${versionName} (${versionCode}) を public/app と dist に置きました。${data.length} バイト`);
