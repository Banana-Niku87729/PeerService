import { DurableObject } from "cloudflare:workers";
import { cleanText, cookie, err, json, newId } from "./util.js";

// ===== 設定 =====
const MAX_VIDEO = 100 * 1024 * 1024; // 動画の上限(100MB)
const MAX_SECONDS = 180; // ショート動画の長さの上限(3分)
const PART_SIZE = 10 * 1024 * 1024; // 1回に送る大きさ
const MAX_THUMB = 400 * 1024;
const MAX_AVATAR = 1024 * 1024;

const MAX_CREDITS = 300; // クレジットの上限
const CREDITS_PER_HOUR = 4; // 1時間に回復する量(0から満タンまで約3日)
const REFILL_MS = 7 * 24 * 3600 * 1000; // 全回復ボタンを、次に押せるようになるまで(1週間)
const MIN_COST = 5; // 小さい動画でも必要な量
const costOf = (size) => Math.max(MIN_COST, Math.ceil(size / 1048576)); // 1MBあたり1クレジット

const UPLOAD_KEEP_MS = 2 * 3600 * 1000; // 途中で止まった投稿を片付けるまで
const SESSION_CACHE_MS = 15 * 1000; // 読み取りだけの操作で、PeerLINEへのログイン確認を使い回す時間
const MAX_CAPTION = 300;
const MAX_COMMENT = 300;
const MAX_DM = 500;
const DM_PAGE = 40;
const DM_REQUEST_MAX = 3; // 相手が返信もフォローもしていない間に送れるメッセージの数
const MAX_NAME = 20;
const MAX_BIO = 160;
const FEED_PAGE = 8;
const LIST_PAGE = 30;
const HOUR = 3600 * 1000;
const REPORT_REASONS = ["性的な内容", "暴力的・危険な内容", "嫌がらせ・個人情報", "著作権の侵害", "その他"];

const isJpeg = (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;

// 先頭のデータから動画の形式を調べる(送信者が申告した種類は信用しない)
function sniffVideo(b) {
  if (b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return "video/webm";
  const box = String.fromCharCode(...b.slice(4, 8));
  return ["ftyp", "moov", "mdat", "wide", "free", "skip"].includes(box) ? "video/mp4" : null;
}

async function readJson(request) {
  try {
    const body = await request.json();
    return body && typeof body === "object" ? body : {};
  } catch {
    return {};
  }
}

export class VideoHub extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sessions = new Map(); // token → { at, user }
    this.hits = new Map(); // 連続操作の制限
    ctx.blockConcurrencyWhile(async () => this.migrate());
  }

  migrate() {
    for (const q of [
      `CREATE TABLE IF NOT EXISTS profiles(
        username TEXT PRIMARY KEY, name TEXT, bio TEXT NOT NULL DEFAULT '', avatar TEXT,
        line_name TEXT NOT NULL, line_avatar TEXT,
        credits REAL NOT NULL, credits_at INTEGER NOT NULL, notices_seen INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL)`,
      `CREATE TABLE IF NOT EXISTS access(username TEXT PRIMARY KEY, added_by TEXT NOT NULL, created_at INTEGER NOT NULL)`,
      `CREATE TABLE IF NOT EXISTS videos(
        id TEXT PRIMARY KEY, username TEXT NOT NULL, caption TEXT NOT NULL, type TEXT NOT NULL, size INTEGER NOT NULL, thumb_size INTEGER NOT NULL,
        duration REAL NOT NULL, width INTEGER NOT NULL, height INTEGER NOT NULL, created_at INTEGER NOT NULL)`,
      `CREATE INDEX IF NOT EXISTS idx_videos_user ON videos(username, created_at)`,
      `CREATE INDEX IF NOT EXISTS idx_videos_time ON videos(created_at)`,
      `CREATE TABLE IF NOT EXISTS uploads(
        id TEXT PRIMARY KEY, username TEXT NOT NULL, r2_id TEXT, size INTEGER NOT NULL, thumb_size INTEGER NOT NULL DEFAULT 0, cost INTEGER NOT NULL,
        duration REAL NOT NULL, width INTEGER NOT NULL, height INTEGER NOT NULL, finishing INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL)`,
      `CREATE TABLE IF NOT EXISTS upload_parts(upload_id TEXT NOT NULL, n INTEGER NOT NULL, etag TEXT NOT NULL, PRIMARY KEY(upload_id, n))`,
      `CREATE TABLE IF NOT EXISTS likes(video_id TEXT NOT NULL, username TEXT NOT NULL, created_at INTEGER NOT NULL, PRIMARY KEY(video_id, username))`,
      `CREATE INDEX IF NOT EXISTS idx_likes_user ON likes(username, created_at)`,
      `CREATE TABLE IF NOT EXISTS bookmarks(video_id TEXT NOT NULL, username TEXT NOT NULL, created_at INTEGER NOT NULL, PRIMARY KEY(video_id, username))`,
      `CREATE INDEX IF NOT EXISTS idx_bookmarks_user ON bookmarks(username, created_at)`,
      `CREATE TABLE IF NOT EXISTS views(video_id TEXT NOT NULL, username TEXT NOT NULL, created_at INTEGER NOT NULL, PRIMARY KEY(video_id, username))`,
      `CREATE TABLE IF NOT EXISTS follows(follower TEXT NOT NULL, followee TEXT NOT NULL, created_at INTEGER NOT NULL, PRIMARY KEY(follower, followee))`,
      `CREATE INDEX IF NOT EXISTS idx_follows_followee ON follows(followee)`,
      `CREATE TABLE IF NOT EXISTS comments(id INTEGER PRIMARY KEY AUTOINCREMENT, video_id TEXT NOT NULL, username TEXT NOT NULL, body TEXT NOT NULL, created_at INTEGER NOT NULL)`,
      `CREATE INDEX IF NOT EXISTS idx_comments_video ON comments(video_id, id)`,
      `CREATE TABLE IF NOT EXISTS notices(
        id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT NOT NULL, kind TEXT NOT NULL, actor TEXT NOT NULL, video_id TEXT, body TEXT, created_at INTEGER NOT NULL)`,
      `CREATE INDEX IF NOT EXISTS idx_notices_user ON notices(username, id)`,
      `CREATE TABLE IF NOT EXISTS reports(
        id INTEGER PRIMARY KEY AUTOINCREMENT, video_id TEXT NOT NULL, comment_id INTEGER, username TEXT NOT NULL, reason TEXT NOT NULL, created_at INTEGER NOT NULL)`,
      `CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY, value TEXT NOT NULL)`,
      `CREATE TABLE IF NOT EXISTS dms(
        id INTEGER PRIMARY KEY AUTOINCREMENT, sender TEXT NOT NULL, recipient TEXT NOT NULL, body TEXT NOT NULL, video_id TEXT, created_at INTEGER NOT NULL)`,
      `CREATE INDEX IF NOT EXISTS idx_dms_sender ON dms(sender, recipient, id)`,
      `CREATE INDEX IF NOT EXISTS idx_dms_recipient ON dms(recipient, sender, id)`,
      `CREATE TABLE IF NOT EXISTS dm_reads(username TEXT NOT NULL, peer TEXT NOT NULL, read_id INTEGER NOT NULL, PRIMARY KEY(username, peer))`,
      `CREATE TABLE IF NOT EXISTS dm_blocks(username TEXT NOT NULL, target TEXT NOT NULL, created_at INTEGER NOT NULL, PRIMARY KEY(username, target))`,
      // 送信を取り消されても確認できるよう、通報されたメッセージだけ写しを残す
      `CREATE TABLE IF NOT EXISTS dm_reports(
        id INTEGER PRIMARY KEY AUTOINCREMENT, dm_id INTEGER NOT NULL, username TEXT NOT NULL, sender TEXT NOT NULL, body TEXT NOT NULL, video_id TEXT,
        reason TEXT NOT NULL, created_at INTEGER NOT NULL)`,
      `CREATE TABLE IF NOT EXISTS push_subs(
        endpoint TEXT PRIMARY KEY, username TEXT NOT NULL, p256dh TEXT NOT NULL, auth TEXT NOT NULL, session TEXT NOT NULL, created_at INTEGER NOT NULL)`,
      `CREATE INDEX IF NOT EXISTS idx_push_subs_user ON push_subs(username, created_at)`,
      // R2から消す予定のファイル。消し終わるまでは保存量に数える
      `CREATE TABLE IF NOT EXISTS trash(key TEXT PRIMARY KEY, size INTEGER NOT NULL)`,
    ]) this.sql.exec(q);
    // 後から追加した列
    if (!this.rows("PRAGMA table_info(profiles)").some((c) => c.name === "refilled_at"))
      this.sql.exec("ALTER TABLE profiles ADD COLUMN refilled_at INTEGER NOT NULL DEFAULT 0");
  }

  rows(query, ...args) {
    return this.sql.exec(query, ...args).toArray();
  }

  row(query, ...args) {
    return this.rows(query, ...args)[0];
  }

  // ===== ログインと利用権 =====
  // PeerLINEのセッションを確かめる。allowedでない人には、ログイン済みでも中身を見せない
  async session(token, fresh = false) {
    if (!token || token.length > 100) return null;
    const now = Date.now();
    let hit = this.sessions.get(token);
    if (!hit || fresh || now - hit.at > SESSION_CACHE_MS) {
      const user = await this.env.PEERLINE.get(this.env.PEERLINE.idFromName("main")).peervideoSession(token);
      hit = { at: Date.now(), user };
      if (this.sessions.size > 500) this.sessions.clear();
      this.sessions.set(token, hit);
      if (user) this.syncProfile(user);
    }
    if (!hit.user) return null;
    return { ...hit.user, allowed: hit.user.admin || !this.inviteOnly() || !!this.row("SELECT 1 FROM access WHERE username=?", hit.user.username) };
  }

  // 未ログインで見ている人。全員に公開している間だけ、閲覧だけができる
  async guest() {
    if (this.inviteOnly()) return null;
    if (!this.guestVerified || Date.now() - this.guestVerified.at > 60 * 1000) {
      const list = await this.env.PEERLINE.get(this.env.PEERLINE.idFromName("main")).peervideoVerified();
      this.guestVerified = { at: Date.now(), list };
    }
    return { username: "", admin: false, guest: true, verified: this.guestVerified.list };
  }

  // 決めた人だけが使えるか。管理者が切り替えるまではオン
  inviteOnly() {
    return this.row("SELECT value FROM settings WHERE key='invite_only'")?.value !== "0";
  }

  syncProfile(user) {
    const old = user.previous.filter((id) => this.row("SELECT 1 FROM profiles WHERE username=? UNION ALL SELECT 1 FROM access WHERE username=?", id, id));
    if (old.length) this.ctx.storage.transactionSync(() => old.forEach((id) => this.renameUser(id, user.username)));
    this.sql.exec("UPDATE profiles SET line_name=?, line_avatar=? WHERE username=?", user.name, user.avatar, user.username);
  }

  // PeerLINEの「IDを忘れた」の再設定でIDが変わった人のデータを引き継ぐ
  renameUser(old, id) {
    const columns = {
      profiles: ["username"], access: ["username", "added_by"], videos: ["username"], uploads: ["username"], likes: ["username"], bookmarks: ["username"],
      views: ["username"], follows: ["follower", "followee"], comments: ["username"], notices: ["username", "actor"], reports: ["username"],
      dms: ["sender", "recipient"], dm_reads: ["username", "peer"], dm_blocks: ["username", "target"], dm_reports: ["username", "sender"], push_subs: ["username"],
    };
    for (const [table, names] of Object.entries(columns))
      for (const c of names) this.sql.exec(`UPDATE OR REPLACE ${table} SET ${c}=? WHERE ${c}=?`, id, old);
  }

  ensureProfile(user) {
    this.sql.exec(
      "INSERT OR IGNORE INTO profiles(username, line_name, line_avatar, credits, credits_at, created_at) VALUES (?,?,?,?,?,?)",
      user.username, user.name, user.avatar, MAX_CREDITS, Date.now(), Date.now()
    );
  }

  tooMany(key, max, windowMs) {
    const now = Date.now();
    if (this.hits.size > 2000) this.hits.clear();
    const recent = (this.hits.get(key) || []).filter((t) => now - t < windowMs);
    if (recent.length >= max) return true;
    recent.push(now);
    this.hits.set(key, recent);
    return false;
  }

  // ===== クレジット =====
  // 前回からの経過時間で回復した分を足して返す
  credits(username) {
    const p = this.row("SELECT credits, credits_at AS at FROM profiles WHERE username=?", username);
    return Math.min(MAX_CREDITS, p.credits + ((Date.now() - p.at) / HOUR) * CREDITS_PER_HOUR);
  }

  addCredits(username, delta) {
    if (!this.row("SELECT 1 FROM profiles WHERE username=?", username)) return;
    this.setCredits(username, this.credits(username) + delta);
  }

  setCredits(username, value) {
    this.sql.exec("UPDATE profiles SET credits=?, credits_at=? WHERE username=?", Math.max(0, Math.min(MAX_CREDITS, value)), Date.now(), username);
  }

  creditInfo(username) {
    const { at } = this.row("SELECT refilled_at AS at FROM profiles WHERE username=?", username);
    return { credits: Math.floor(this.credits(username)), max: MAX_CREDITS, perHour: CREDITS_PER_HOUR, minCost: MIN_COST, refillAt: at ? at + REFILL_MS : 0 };
  }

  // 週1回の全回復。満タンのときは、押しても使ったことにしない
  refill(username) {
    const info = this.creditInfo(username);
    if (info.refillAt > Date.now()) return json({ error: "全回復は1週間に1回です。", ...info }, 429);
    if (info.credits >= MAX_CREDITS) return json({ error: "クレジットは満タンです。", ...info }, 409);
    this.setCredits(username, MAX_CREDITS);
    this.sql.exec("UPDATE profiles SET refilled_at=? WHERE username=?", Date.now(), username);
    return json({ credit: this.creditInfo(username) });
  }

  // ===== 保存量 =====
  storage() {
    const { used } = this.row(`SELECT (SELECT COALESCE(SUM(size + thumb_size), 0) FROM videos)
      + (SELECT COALESCE(SUM(size + thumb_size), 0) FROM uploads) + (SELECT COALESCE(SUM(size), 0) FROM trash) AS used`);
    const gb = Number(this.env.MAX_STORAGE_GB);
    return { used, max: (gb > 0 ? gb : 8) * 1e9 };
  }

  async emptyTrash() {
    const keys = this.rows("SELECT key FROM trash LIMIT 1000").map((r) => r.key);
    if (!keys.length) return;
    try {
      await this.env.VIDEOS.delete(keys);
      this.sql.exec("DELETE FROM trash WHERE key IN (SELECT value FROM json_each(?))", JSON.stringify(keys));
    } catch (e) {
      console.error("r2 delete failed", e?.message || e);
      await this.schedule(10 * 60 * 1000); // 後でもう一度試す
    }
  }

  async schedule(delay) {
    const at = Date.now() + delay;
    const current = await this.ctx.storage.getAlarm();
    if (current === null || current > at) await this.ctx.storage.setAlarm(at);
  }

  async alarm() {
    for (const u of this.rows("SELECT * FROM uploads WHERE created_at < ?", Date.now() - UPLOAD_KEEP_MS)) await this.dropUpload(u);
    await this.emptyTrash();
    if (this.row("SELECT 1 FROM uploads")) await this.schedule(30 * 60 * 1000);
  }

  // ===== Workerから直接呼ばれる処理 =====
  async media(token, kind, id, download) {
    const me = await this.session(token);
    if (!me && (download || this.inviteOnly())) return { status: 401, error: "ログインが必要です。" };
    if (me && !me.allowed) return { status: 403, error: "PeerVIDEOを利用できません。" };
    if (kind === "avatar") {
      const head = this.row("SELECT 1 FROM profiles WHERE avatar=?", id) && (await this.env.VIDEOS.head(`avatar/${id}`));
      return head ? { key: `avatar/${id}`, size: head.size, type: "image/jpeg" } : { status: 404, error: "画像が見つかりません。" };
    }
    const v = this.row("SELECT type, size, thumb_size AS thumbSize FROM videos WHERE id=?", id);
    if (!v || (kind === "thumb" && !v.thumbSize)) return { status: 404, error: "動画が見つかりません。" };
    return kind === "thumb" ? { key: `thumb/${id}`, size: v.thumbSize, type: "image/jpeg" } : { key: `video/${id}`, size: v.size, type: v.type };
  }

  async partTarget(token, id, n, length) {
    const me = await this.session(token);
    if (!me?.allowed) return { status: 401, error: "ログインが必要です。" };
    const u = this.row("SELECT * FROM uploads WHERE id=? AND username=? AND finishing=0", id, me.username);
    if (!u?.r2_id) return { status: 404, error: "この投稿は取り消されたか、時間切れになりました。もう一度お試しください。" };
    // 申告した大きさ(=支払ったクレジット)より多く送れないよう、1つずつ長さを確かめる
    const count = Math.ceil(u.size / PART_SIZE);
    const expected = n < count ? PART_SIZE : u.size - PART_SIZE * (count - 1);
    if (n < 1 || n > count || length !== expected) return { status: 400, error: "動画の大きさが正しくありません。" };
    return { key: `video/${id}`, r2Id: u.r2_id };
  }

  partDone(id, n, etag) {
    if (this.row("SELECT 1 FROM uploads WHERE id=?", id)) this.sql.exec("INSERT OR REPLACE INTO upload_parts(upload_id, n, etag) VALUES (?,?,?)", id, n, etag);
  }

  // ===== API =====
  async fetch(request) {
    const url = new URL(request.url);
    try {
      return await this.route(request, url, request.method, url.pathname.slice("/api".length));
    } catch (e) {
      console.error("api error", url.pathname, e?.stack || e);
      return err(500, "サーバーでエラーが発生しました。");
    }
  }

  async route(request, url, method, path) {
    const user = await this.session(cookie(request, "session"), method !== "GET");
    // PeerLINEが、移動ボタンを出すかどうかを決めるために使う
    if (method === "GET" && path === "/access") return json({ allowed: !!user?.allowed });
    if (!user) return this.guestRoute(request, url, method, path);
    if (!user.allowed) return json({ error: "PeerVIDEOは先行リリース中のため、招待された人だけが利用できます。", notInvited: true }, 403);
    const expected = request.headers.get("X-Account");
    if (expected && expected !== user.username) return json({ error: "アカウントが切り替わりました。", switched: true }, 409);
    this.ensureProfile(user);
    const me = user.username;
    const route = `${method} ${path}`;

    if (route === "GET /me") return json(this.bootstrap(user));
    if (route === "PUT /me") return this.saveProfile(request, user);
    if (route === "PUT /me/avatar") return this.saveAvatar(request, user);
    if (route === "DELETE /me/avatar") return this.setAvatar(user, null);
    if (route === "POST /me/refill") return this.refill(me);
    if (route === "POST /me/push" || route === "DELETE /me/push") return this.savePush(request, user, method === "POST");
    if (route === "POST /feed") return this.feed(request, user);
    if (route === "GET /search") return this.search(url, user);
    if (route === "GET /notices") return this.notices(user);
    if (route === "POST /uploads") return this.startUpload(request, me);

    let m = path.match(/^\/uploads\/([A-Za-z0-9_-]{16})(\/thumb|\/complete)?$/);
    if (m) {
      const u = this.row("SELECT * FROM uploads WHERE id=? AND username=? AND finishing=0", m[1], me);
      if (!u) return err(404, "この投稿は取り消されたか、時間切れになりました。もう一度お試しください。");
      if (method === "PUT" && m[2] === "/thumb") return this.saveThumb(request, u);
      if (method === "POST" && m[2] === "/complete") return this.finishUpload(request, u, user);
      if (method === "DELETE" && !m[2]) {
        await this.dropUpload(u);
        return json({ ok: true, ...this.creditInfo(me) });
      }
    }

    m = path.match(/^\/users\/([a-z0-9_-]{3,20})(\/follow|\/videos)?$/);
    if (m) {
      const target = this.row("SELECT username FROM profiles WHERE username=?", m[1])?.username;
      if (!target) return err(404, "ユーザーが見つかりません。");
      if (method === "GET" && !m[2]) return json({ user: this.userPage(target, user) });
      if (method === "GET" && m[2] === "/videos") return this.userVideos(url, target, user);
      if ((method === "PUT" || method === "DELETE") && m[2] === "/follow") return this.follow(target, me, method === "PUT");
    }

    m = path.match(/^\/videos\/([A-Za-z0-9_-]{16})(?:\/(like|bookmark|view|comments|report))?$/);
    if (m) {
      const v = this.row("SELECT * FROM videos WHERE id=?", m[1]);
      if (!v) return err(404, "この動画は削除されたか、見つかりません。");
      const on = method === "PUT";
      if (!m[2]) {
        if (method === "GET") return json({ video: this.shape([v.id], user)[0] });
        if (v.username !== me && !(user.admin && method === "DELETE")) return err(403, "自分の動画だけ変更できます。");
        if (method === "PUT") {
          const caption = cleanText((await readJson(request)).caption, true);
          if (caption.length > MAX_CAPTION) return err(400, `説明は${MAX_CAPTION}文字までです。`);
          this.sql.exec("UPDATE videos SET caption=? WHERE id=?", caption, v.id);
          return json({ caption });
        }
        if (method === "DELETE") return this.deleteVideo(v);
      }
      if ((on || method === "DELETE") && (m[2] === "like" || m[2] === "bookmark")) return this.mark(m[2], v, me, on);
      if (method === "POST" && m[2] === "view") {
        this.sql.exec("INSERT OR IGNORE INTO views(video_id, username, created_at) VALUES (?,?,?)", v.id, me, Date.now());
        return json({ ok: true });
      }
      if (method === "GET" && m[2] === "comments") return this.listComments(v, url, user);
      if (method === "POST" && m[2] === "comments") return this.addComment(request, v, user);
      if (method === "POST" && m[2] === "report") return this.report(request, v, me);
    }

    if (route === "GET /dm") return this.dmThreads(user);
    if (route === "GET /dm-targets") return this.dmTargets(user);
    m = path.match(/^\/dm\/([a-z0-9_-]{3,20})(\/block)?$/);
    if (m) {
      const peer = this.row("SELECT username FROM profiles WHERE username=?", m[1])?.username;
      if (!peer || peer === me) return err(404, "ユーザーが見つかりません。");
      if (method === "GET" && !m[2]) return this.dmThread(url, peer, user);
      if (method === "POST" && !m[2]) return this.sendDm(request, peer, user);
      if ((method === "PUT" || method === "DELETE") && m[2]) {
        if (method === "PUT") this.sql.exec("INSERT OR IGNORE INTO dm_blocks(username, target, created_at) VALUES (?,?,?)", me, peer, Date.now());
        else this.sql.exec("DELETE FROM dm_blocks WHERE username=? AND target=?", me, peer);
        return json({ blocked: method === "PUT" });
      }
    }
    m = path.match(/^\/dm-messages\/(\d{1,15})(\/report)?$/);
    if (m) {
      // 自分が送ったものは取り消し、受け取ったものは通報だけができる
      if (method === "DELETE" && !m[2]) {
        const gone = this.rows("DELETE FROM dms WHERE id=? AND sender=? RETURNING id", Number(m[1]), me).length;
        return gone ? json({ ok: true }) : err(404, "メッセージが見つかりません。");
      }
      if (method === "POST" && m[2]) return this.reportDm(request, Number(m[1]), me);
    }

    m = path.match(/^\/comments\/(\d{1,15})$/);
    if (m && method === "DELETE") {
      const c = this.row("SELECT c.id, c.username, v.username AS owner FROM comments c JOIN videos v ON v.id=c.video_id WHERE c.id=?", Number(m[1]));
      if (!c) return err(404, "コメントが見つかりません。");
      if (c.username !== me && c.owner !== me && !user.admin) return err(403, "このコメントは削除できません。");
      this.sql.exec("DELETE FROM comments WHERE id=?", c.id);
      this.sql.exec("DELETE FROM reports WHERE comment_id=?", c.id);
      return json({ ok: true });
    }

    if (path.startsWith("/admin")) {
      if (!user.admin) return err(403, "管理者だけが利用できます。");
      if (route === "GET /admin") return json(this.adminView(user));
      if (route === "POST /admin/access") return this.setAccess(request, user);
      if (route === "POST /admin/invite-only") {
        const { on } = await readJson(request);
        if (typeof on !== "boolean") return err(400, "設定を変更できませんでした。");
        this.sql.exec("INSERT OR REPLACE INTO settings(key, value) VALUES ('invite_only', ?)", on ? "1" : "0");
        return json(this.adminView(user));
      }
      if (route === "POST /admin/credits") return this.grantCredits(request, user);
      m = path.match(/^\/admin\/(reports|dm-reports)\/(\d{1,15})$/);
      if (m && method === "DELETE") {
        this.sql.exec(`DELETE FROM ${m[1] === "reports" ? "reports" : "dm_reports"} WHERE id=?`, Number(m[2]));
        return json(this.adminView(user));
      }
    }
    return err(404, "not found");
  }

  async guestRoute(request, url, method, path) {
    // X-Accountは、ログイン中の画面から付いてくる。途中でログアウトしたことを知らせる
    const guest = request.headers.get("X-Account") ? null : await this.guest();
    const login = () => err(401, "ログインが必要です。");
    if (!guest) return login();
    if (this.tooMany(`guest:${request.headers.get("CF-Connecting-IP")}`, 120, 60 * 1000)) return err(429, "アクセスが多すぎます。少し待ってからお試しください。");
    const route = `${method} ${path}`;
    if (route === "GET /me") return json({ guest: true });
    if (route === "POST /feed") return this.feed(request, guest);
    if (method !== "GET") return login();
    if (path === "/search") return this.search(url, guest);
    let m = path.match(/^\/users\/([a-z0-9_-]{3,20})(\/videos)?$/);
    if (m) {
      const target = this.row("SELECT username FROM profiles WHERE username=?", m[1])?.username;
      if (!target) return err(404, "ユーザーが見つかりません。");
      return m[2] ? this.userVideos(url, target, guest) : json({ user: this.userPage(target, guest) });
    }
    m = path.match(/^\/videos\/([A-Za-z0-9_-]{16})(\/comments)?$/);
    if (m) {
      const v = this.row("SELECT * FROM videos WHERE id=?", m[1]);
      if (!v) return err(404, "この動画は削除されたか、見つかりません。");
      return m[2] ? this.listComments(v, url, guest) : json({ video: this.shape([v.id], guest)[0] });
    }
    return login();
  }

  bootstrap(user) {
    const seen = this.row("SELECT notices_seen AS id FROM profiles WHERE username=?", user.username).id;
    return {
      me: { ...this.people([user.username], user)[user.username], bio: this.row("SELECT bio FROM profiles WHERE username=?", user.username).bio, admin: user.admin },
      credit: this.creditInfo(user.username),
      unread: this.row("SELECT COUNT(*) AS n FROM notices WHERE username=? AND id > ?", user.username, seen).n,
      dmUnread: this.dmUnread(user.username),
      reports: user.admin ? this.row("SELECT (SELECT COUNT(*) FROM reports) + (SELECT COUNT(*) FROM dm_reports) AS n").n : 0,
      limits: { maxVideo: MAX_VIDEO, maxSeconds: MAX_SECONDS, partSize: PART_SIZE, caption: MAX_CAPTION, comment: MAX_COMMENT, dm: MAX_DM, name: MAX_NAME, bio: MAX_BIO },
      reportReasons: REPORT_REASONS,
    };
  }

  // 画面に出すユーザー情報をまとめて作る
  people(usernames, viewer) {
    const list = this.rows(
      `SELECT username, name, avatar, line_name AS lineName, line_avatar AS lineAvatar,
        EXISTS(SELECT 1 FROM follows WHERE follower=? AND followee=profiles.username) AS following
       FROM profiles WHERE username IN (SELECT value FROM json_each(?))`,
      viewer.username, JSON.stringify([...new Set(usernames)])
    );
    return Object.fromEntries(list.map((p) => [p.username, {
      username: p.username,
      name: p.name || p.lineName || p.username,
      avatar: p.avatar ? `/peervideo/media/avatar/${p.avatar}` : viewer.guest ? null : p.lineAvatar, // PeerLINEのアイコンはログインした人だけが見られる
      verified: viewer.verified.includes(p.username),
      following: !!p.following,
      mine: p.username === viewer.username,
    }]));
  }

  // 動画のIDの並びを、そのままの順番で画面用の形にする
  shape(ids, viewer) {
    const me = viewer.username;
    const list = this.rows(
      `SELECT v.id, v.username, v.caption, v.duration, v.width, v.height, v.size, v.thumb_size AS thumbSize, v.created_at AS createdAt,
        (SELECT COUNT(*) FROM likes WHERE video_id=v.id) AS likes, (SELECT COUNT(*) FROM comments WHERE video_id=v.id) AS comments,
        (SELECT COUNT(*) FROM bookmarks WHERE video_id=v.id) AS bookmarks, (SELECT COUNT(*) FROM views WHERE video_id=v.id) AS views,
        EXISTS(SELECT 1 FROM likes WHERE video_id=v.id AND username=?) AS liked,
        EXISTS(SELECT 1 FROM bookmarks WHERE video_id=v.id AND username=?) AS bookmarked
       FROM videos v WHERE v.id IN (SELECT value FROM json_each(?))`,
      me, me, JSON.stringify(ids)
    );
    const people = this.people(list.map((v) => v.username), viewer);
    const byId = new Map(list.map(({ username, thumbSize, ...v }) =>
      [v.id, { ...v, thumb: thumbSize > 0, liked: !!v.liked, bookmarked: !!v.bookmarked, user: people[username] }]));
    return ids.map((id) => byId.get(id)).filter((v) => v?.user);
  }

  // ===== 一覧 =====
  async feed(request, user) {
    const body = await readJson(request);
    const shown = new Set(Array.isArray(body.shown) ? body.shown.slice(0, 2000).map(String) : []);
    if (body.tab === "latest" || body.tab === "random") {
      const seen = JSON.stringify([...shown]);
      // 新着は、見ている間に増えた動画が途中に混ざらないよう、最後に見た動画より古いものだけを続ける
      const ids = (body.tab === "random"
        ? this.rows("SELECT id FROM videos WHERE id NOT IN (SELECT value FROM json_each(?)) ORDER BY RANDOM() LIMIT ?", seen, FEED_PAGE + 1)
        : this.rows(`SELECT id FROM videos WHERE id NOT IN (SELECT value FROM json_each(?1))
            AND created_at <= COALESCE((SELECT MIN(created_at) FROM videos WHERE id IN (SELECT value FROM json_each(?1))), created_at)
            ORDER BY created_at DESC, id LIMIT ?2`, seen, FEED_PAGE + 1)
      ).map((r) => r.id);
      return json({ videos: this.shape(ids.slice(0, FEED_PAGE), user), more: ids.length > FEED_PAGE });
    }
    const following = body.tab === "following";
    const list = this.rows(
      `SELECT v.id, v.created_at AS at, EXISTS(SELECT 1 FROM views WHERE video_id=v.id AND username=?1) AS seen,
        (SELECT COUNT(*) FROM likes WHERE video_id=v.id) * 3 + (SELECT COUNT(*) FROM comments WHERE video_id=v.id) * 2
          + (SELECT COUNT(*) FROM views WHERE video_id=v.id) AS heat
       FROM videos v ${following ? "WHERE v.username IN (SELECT followee FROM follows WHERE follower=?1)" : ""} ORDER BY v.created_at DESC LIMIT 1000`,
      user.username
    ).filter((v) => !shown.has(v.id));
    if (!following) {
      // まだ見ていない動画を優先し、新しさと反応の多さで並べる
      const now = Date.now();
      const score = (v) => (v.seen ? 0 : 1000) + (v.heat + 3) / Math.pow((now - v.at) / HOUR + 6, 0.6);
      list.sort((a, b) => score(b) - score(a));
    }
    return json({ videos: this.shape(list.slice(0, FEED_PAGE).map((v) => v.id), user), more: list.length > FEED_PAGE });
  }

  search(url, user) {
    const q = cleanText(url.searchParams.get("q")).slice(0, 50);
    const offset = Math.min(10000, Number.parseInt(url.searchParams.get("offset"), 10) || 0);
    const like = `%${q.replace(/[\\%_]/g, "\\$&")}%`;
    const name = `%${q.replace(/^@/, "").replace(/[\\%_]/g, "\\$&")}%`;
    const users = q && !offset
      ? this.rows(`SELECT username FROM profiles WHERE username LIKE ? ESCAPE '\\' OR COALESCE(name, line_name) LIKE ? ESCAPE '\\' ORDER BY username LIMIT 200`, name, name)
        .filter((r) => !user.guest || this.row("SELECT 1 FROM videos WHERE username=?", r.username)).slice(0, 20) // 未ログインの人には、投稿したことのある人だけを出す
        .map((r) => r.username)
      : [];
    const ids = this.rows("SELECT id FROM videos WHERE caption LIKE ? ESCAPE '\\' ORDER BY created_at DESC LIMIT ? OFFSET ?", like, LIST_PAGE + 1, Math.max(0, offset)).map((r) => r.id);
    const people = this.people(users, user);
    return json({ users: users.map((u) => people[u]), videos: this.shape(ids.slice(0, LIST_PAGE), user), more: ids.length > LIST_PAGE });
  }

  userPage(target, viewer) {
    const counts = this.row(
      `SELECT (SELECT COUNT(*) FROM follows WHERE follower=?1) AS following, (SELECT COUNT(*) FROM follows WHERE followee=?1) AS followers,
        (SELECT COUNT(*) FROM likes l JOIN videos v ON v.id=l.video_id WHERE v.username=?1) AS likes, (SELECT COUNT(*) FROM videos WHERE username=?1) AS videos`,
      target
    );
    return { ...this.people([target], viewer)[target], bio: this.row("SELECT bio FROM profiles WHERE username=?", target).bio, counts };
  }

  userVideos(url, target, user) {
    const tab = url.searchParams.get("tab") || "videos";
    const offset = Math.max(0, Math.min(10000, Number.parseInt(url.searchParams.get("offset"), 10) || 0));
    // いいねとブックマークの一覧は本人だけ
    if (tab !== "videos" && target !== user.username) return err(403, "この一覧は本人だけが見られます。");
    const table = { likes: "likes", bookmarks: "bookmarks" }[tab];
    const ids = (table
      ? this.rows(`SELECT video_id AS id FROM ${table} WHERE username=? ORDER BY created_at DESC LIMIT ? OFFSET ?`, target, LIST_PAGE + 1, offset)
      : this.rows("SELECT id FROM videos WHERE username=? ORDER BY created_at DESC LIMIT ? OFFSET ?", target, LIST_PAGE + 1, offset)
    ).map((r) => r.id);
    return json({ videos: this.shape(ids.slice(0, LIST_PAGE), user), more: ids.length > LIST_PAGE });
  }

  // ===== 反応 =====
  mark(kind, v, me, on) {
    const table = kind === "like" ? "likes" : "bookmarks";
    if (on) this.sql.exec(`INSERT OR IGNORE INTO ${table}(video_id, username, created_at) VALUES (?,?,?)`, v.id, me, Date.now());
    else this.sql.exec(`DELETE FROM ${table} WHERE video_id=? AND username=?`, v.id, me);
    if (kind === "like" && on) this.notify(v.username, "like", me, v.id);
    return json({ on, count: this.row(`SELECT COUNT(*) AS n FROM ${table} WHERE video_id=?`, v.id).n });
  }

  follow(target, me, on) {
    if (target === me) return err(400, "自分はフォローできません。");
    if (on) {
      this.sql.exec("INSERT OR IGNORE INTO follows(follower, followee, created_at) VALUES (?,?,?)", me, target, Date.now());
      this.notify(target, "follow", me);
    } else this.sql.exec("DELETE FROM follows WHERE follower=? AND followee=?", me, target);
    return json({ following: on, followers: this.row("SELECT COUNT(*) AS n FROM follows WHERE followee=?", target).n });
  }

  // いいねとフォローは、付け外しを繰り返しても1回しか知らせない
  notify(to, kind, actor, videoId = null, body = null) {
    if (to === actor) return;
    if (kind !== "comment" && this.row("SELECT 1 FROM notices WHERE username=? AND kind=? AND actor=? AND video_id IS ?", to, kind, actor, videoId)) return;
    this.sql.exec("INSERT INTO notices(username, kind, actor, video_id, body, created_at) VALUES (?,?,?,?,?,?)", to, kind, actor, videoId, body, Date.now());
    this.sql.exec("DELETE FROM notices WHERE username=?1 AND id <= (SELECT id FROM notices WHERE username=?1 ORDER BY id DESC LIMIT 1 OFFSET 200)", to);
  }

  notices(user) {
    const list = this.rows("SELECT id, kind, actor, video_id AS videoId, body, created_at AS createdAt FROM notices WHERE username=? ORDER BY id DESC LIMIT 100", user.username);
    const people = this.people(list.map((n) => n.actor), user);
    const seen = this.row("SELECT notices_seen AS id FROM profiles WHERE username=?", user.username).id;
    if (list.length) this.sql.exec("UPDATE profiles SET notices_seen=? WHERE username=?", list[0].id, user.username);
    return json({ notices: list.filter((n) => people[n.actor]).map(({ actor, ...n }) => ({ ...n, unread: n.id > seen, user: people[actor] })) });
  }

  listComments(v, url, user) {
    const before = Number.parseInt(url.searchParams.get("before"), 10) || Number.MAX_SAFE_INTEGER;
    const list = this.rows("SELECT id, username, body, created_at AS createdAt FROM comments WHERE video_id=? AND id < ? ORDER BY id DESC LIMIT ?", v.id, before, LIST_PAGE + 1);
    const people = this.people(list.map((c) => c.username), user);
    return json({
      comments: list.slice(0, LIST_PAGE).map(({ username, ...c }) => ({ ...c, user: people[username], canDelete: username === user.username || v.username === user.username || user.admin })),
      more: list.length > LIST_PAGE,
    });
  }

  async addComment(request, v, user) {
    const me = user.username;
    const body = cleanText((await readJson(request)).body, true);
    if (!body) return err(400, "コメントを入力してください。");
    if (body.length > MAX_COMMENT) return err(400, `コメントは${MAX_COMMENT}文字までです。`);
    if (this.tooMany(`comment:${me}`, 20, 5 * 60 * 1000)) return err(429, "コメントの回数が多すぎます。少し待ってからお試しください。");
    if (!this.row("SELECT 1 FROM videos WHERE id=?", v.id)) return err(404, "この動画は削除されました。");
    const c = this.row("INSERT INTO comments(video_id, username, body, created_at) VALUES (?,?,?,?) RETURNING id, body, created_at AS createdAt", v.id, me, body, Date.now());
    this.notify(v.username, "comment", me, v.id, body.slice(0, 80));
    return json({ comment: { ...c, user: this.people([me], user)[me], canDelete: true }, count: this.row("SELECT COUNT(*) AS n FROM comments WHERE video_id=?", v.id).n });
  }

  async report(request, v, me) {
    const body = await readJson(request);
    if (!REPORT_REASONS.includes(body.reason)) return err(400, "理由を選んでください。");
    const commentId = body.commentId ? Number(body.commentId) : null;
    if (commentId !== null && !this.row("SELECT 1 FROM comments WHERE id=? AND video_id=?", commentId, v.id)) return err(404, "コメントが見つかりません。");
    if (this.row("SELECT 1 FROM reports WHERE video_id=? AND username=? AND comment_id IS ?", v.id, me, commentId)) return json({ ok: true });
    if (this.tooMany(`report:${me}`, 20, HOUR)) return err(429, "通報の回数が多すぎます。しばらくしてからお試しください。");
    this.sql.exec("INSERT INTO reports(video_id, comment_id, username, reason, created_at) VALUES (?,?,?,?,?)", v.id, commentId, me, body.reason, Date.now());
    return json({ ok: true });
  }

  // ===== DM =====
  dmUnread(me) {
    return this.row(`SELECT COUNT(*) AS n FROM dms d LEFT JOIN dm_reads r ON r.username=d.recipient AND r.peer=d.sender
      WHERE d.recipient=? AND d.id > COALESCE(r.read_id, 0)`, me).n;
  }

  // ownerがpeerを受け入れているか(フォローしているか、メッセージを送ったことがある)。まだなら「リクエスト」として扱う
  dmAccepted(owner, peer) {
    return !!this.row("SELECT 1 FROM follows WHERE follower=?1 AND followee=?2 UNION ALL SELECT 1 FROM dms WHERE sender=?1 AND recipient=?2 LIMIT 1", owner, peer);
  }

  dmBlocked(owner, target) {
    return !!this.row("SELECT 1 FROM dm_blocks WHERE username=? AND target=?", owner, target);
  }

  // 新しいやり取りの順の、相手と最後のメッセージ
  dmLatest(me) {
    return this.rows(
      `SELECT peer, MAX(id) AS id FROM (
        SELECT recipient AS peer, MAX(id) AS id FROM dms WHERE sender=?1 GROUP BY recipient
        UNION ALL SELECT sender, MAX(id) FROM dms WHERE recipient=?1 GROUP BY sender) GROUP BY peer ORDER BY id DESC LIMIT 200`, me);
  }

  dmThreads(user) {
    const me = user.username;
    const latest = this.dmLatest(me);
    const people = this.people(latest.map((t) => t.peer), user);
    const threads = latest.filter((t) => people[t.peer]).map(({ peer, id }) => {
      const last = this.row("SELECT sender, body, video_id AS videoId, created_at AS createdAt FROM dms WHERE id=?", id);
      const unread = this.row("SELECT COUNT(*) AS n FROM dms WHERE recipient=?1 AND sender=?2 AND id > COALESCE((SELECT read_id FROM dm_reads WHERE username=?1 AND peer=?2), 0)", me, peer).n;
      return { user: people[peer], body: last.body.slice(0, 80), video: !!last.videoId, mine: last.sender === me, createdAt: last.createdAt, unread, request: !this.dmAccepted(me, peer) };
    });
    return json({ threads, dmUnread: this.dmUnread(me) });
  }

  // 動画を送る相手の候補(最近やり取りした人、フォロー中の人の順)
  dmTargets(user) {
    const me = user.username;
    const follows = this.rows("SELECT followee AS peer FROM follows WHERE follower=? ORDER BY created_at DESC LIMIT 100", me);
    const ids = [...new Set([...this.dmLatest(me).filter((t) => this.dmAccepted(me, t.peer)), ...follows].map((t) => t.peer))].filter((id) => !this.dmBlocked(me, id)).slice(0, 100);
    const people = this.people(ids, user);
    return json({ users: ids.map((id) => people[id]).filter(Boolean) });
  }

  dmThread(url, peer, user) {
    const me = user.username;
    const before = Number.parseInt(url.searchParams.get("before"), 10) || Number.MAX_SAFE_INTEGER;
    const list = this.rows(
      `SELECT * FROM (SELECT * FROM dms WHERE sender=?1 AND recipient=?2 AND id < ?3 ORDER BY id DESC LIMIT ?4)
       UNION ALL SELECT * FROM (SELECT * FROM dms WHERE sender=?2 AND recipient=?1 AND id < ?3 ORDER BY id DESC LIMIT ?4) ORDER BY id DESC LIMIT ?4`,
      me, peer, before, DM_PAGE + 1
    );
    const more = list.length > DM_PAGE;
    const messages = list.slice(0, DM_PAGE).reverse();
    const received = messages.findLast((d) => d.sender === peer);
    if (received) {
      this.sql.exec(`INSERT INTO dm_reads(username, peer, read_id) VALUES (?,?,?)
        ON CONFLICT(username, peer) DO UPDATE SET read_id=excluded.read_id WHERE excluded.read_id > dm_reads.read_id`, me, peer, received.id);
    }
    const videos = new Map(this.shape([...new Set(messages.map((d) => d.video_id).filter(Boolean))], user).map((v) => [v.id, v]));
    const video = (id) => {
      const v = videos.get(id);
      return v ? { id, thumb: v.thumb, caption: v.caption.slice(0, 60), name: v.user.name } : { deleted: true };
    };
    return json({
      user: this.people([peer], user)[peer],
      messages: messages.map((d) => ({ id: d.id, mine: d.sender === me, body: d.body, video: d.video_id ? video(d.video_id) : null, createdAt: d.created_at })),
      more,
      // 受け入れる前の人には、読んだことを知らせない
      readId: this.dmAccepted(peer, me) ? this.row("SELECT read_id AS id FROM dm_reads WHERE username=? AND peer=?", peer, me)?.id || 0 : 0,
      request: !this.dmAccepted(me, peer) && messages.length > 0,
      waiting: !this.dmAccepted(peer, me),
      blocked: this.dmBlocked(me, peer),
      dmUnread: this.dmUnread(me),
    });
  }

  async sendDm(request, peer, user) {
    const me = user.username;
    const input = await readJson(request);
    const body = cleanText(input.body, true);
    const videoId = input.videoId ? String(input.videoId) : null;
    if (!body && !videoId) return err(400, "メッセージを入力してください。");
    if (body.length > MAX_DM) return err(400, `メッセージは${MAX_DM}文字までです。`);
    if (videoId && !this.row("SELECT 1 FROM videos WHERE id=?", videoId)) return err(404, "この動画は削除されたか、見つかりません。");
    if (this.dmBlocked(me, peer)) return err(403, "ブロックを解除すると送れます。");
    if (this.dmBlocked(peer, me)) return err(403, "この人にはメッセージを送れません。");
    if (!this.dmAccepted(peer, me) && this.row("SELECT COUNT(*) AS n FROM dms WHERE sender=? AND recipient=?", me, peer).n >= DM_REQUEST_MAX)
      return err(403, `相手が返信するか、あなたをフォローするまで、送れるのは${DM_REQUEST_MAX}件までです。`);
    if (this.tooMany(`dm:${me}`, 30, 60 * 1000)) return err(429, "送信の回数が多すぎます。少し待ってからお試しください。");
    const { id } = this.row("INSERT INTO dms(sender, recipient, body, video_id, created_at) VALUES (?,?,?,?,?) RETURNING id", me, peer, body, videoId, Date.now());
    this.ctx.waitUntil(this.pushDm(peer, user, body).catch((e) => console.warn("dm push failed", e?.message || e)));
    return json({ id });
  }

  // ===== 通知 =====
  async savePush(request, user, on) {
    const body = await readJson(request);
    const endpoint = String(body.endpoint || "");
    if (!on) {
      this.sql.exec("DELETE FROM push_subs WHERE endpoint=? AND username=?", endpoint, user.username);
      return json({ ok: true });
    }
    const p256dh = String(body.keys?.p256dh || "");
    const auth = String(body.keys?.auth || "");
    // 送り先として正しいかは、送るときにPeerLINE側で確かめる
    if (!endpoint.startsWith("https://") || endpoint.length > 2048 || !p256dh || p256dh.length > 200 || !auth || auth.length > 100) return err(400, "通知の登録情報が正しくありません。");
    this.sql.exec("INSERT OR REPLACE INTO push_subs(endpoint, username, p256dh, auth, session, created_at) VALUES (?,?,?,?,?,?)", endpoint, user.username, p256dh, auth, user.session, Date.now());
    this.sql.exec("DELETE FROM push_subs WHERE username=?1 AND endpoint NOT IN (SELECT endpoint FROM push_subs WHERE username=?1 ORDER BY created_at DESC LIMIT 10)", user.username);
    return json({ ok: true });
  }

  async pushDm(peer, user, body) {
    if (this.inviteOnly() && !user.verified.includes(peer) && !this.row("SELECT 1 FROM access WHERE username=?", peer)) return;
    const subs = this.rows("SELECT endpoint, p256dh, auth, session FROM push_subs WHERE username=?", peer);
    if (!subs.length) return;
    const gone = await this.env.PEERLINE.get(this.env.PEERLINE.idFromName("main")).peervideoPush(peer, subs, {
      title: this.people([user.username], user)[user.username].name, body: body.slice(0, 120) || "動画を送りました", tag: `dm-${user.username}`, url: `/peervideo/#/dm/${user.username}`,
    });
    // 送っている間に登録し直された端末は消さない
    for (const s of subs) if (gone.includes(s.endpoint)) this.sql.exec("DELETE FROM push_subs WHERE endpoint=? AND session=?", s.endpoint, s.session);
  }

  async reportDm(request, id, me) {
    const { reason } = await readJson(request);
    if (!REPORT_REASONS.includes(reason)) return err(400, "理由を選んでください。");
    const d = this.row("SELECT * FROM dms WHERE id=? AND recipient=?", id, me);
    if (!d) return err(404, "メッセージが見つかりません。");
    if (this.row("SELECT 1 FROM dm_reports WHERE dm_id=? AND username=?", id, me)) return json({ ok: true });
    if (this.tooMany(`report:${me}`, 20, HOUR)) return err(429, "通報の回数が多すぎます。しばらくしてからお試しください。");
    this.sql.exec("INSERT INTO dm_reports(dm_id, username, sender, body, video_id, reason, created_at) VALUES (?,?,?,?,?,?,?)", id, me, d.sender, d.body, d.video_id, reason, Date.now());
    return json({ ok: true });
  }

  // ===== プロフィール =====
  async saveProfile(request, user) {
    const body = await readJson(request);
    const name = cleanText(body.name);
    const bio = cleanText(body.bio, true);
    if ([...name].length > MAX_NAME) return err(400, `名前は${MAX_NAME}文字までです。`);
    if (name && !/[\p{L}\p{N}\p{P}\p{S}]/u.test(name)) return err(400, "見えない文字だけの名前は使えません。");
    if (bio.length > MAX_BIO) return err(400, `自己紹介は${MAX_BIO}文字までです。`);
    const asId = name.toLowerCase();
    if (asId !== user.username && /^[a-z0-9_-]{3,20}$/.test(asId) && (await this.lookup(asId))) return err(409, "ほかの人のIDと同じ名前は使えません。");
    this.sql.exec("UPDATE profiles SET name=?, bio=? WHERE username=?", name || null, bio, user.username);
    return json({ me: this.bootstrap(user).me });
  }

  lookup(username) {
    return this.env.PEERLINE.get(this.env.PEERLINE.idFromName("main")).peervideoLookup(username);
  }

  async saveAvatar(request, user) {
    if (Number(request.headers.get("Content-Length") || 0) > MAX_AVATAR) return err(413, "画像が大きすぎます。");
    const bytes = new Uint8Array(await request.arrayBuffer());
    if (bytes.length > MAX_AVATAR || !isJpeg(bytes)) return err(400, "画像の形式が正しくありません。");
    // PeerLINEのアイコンと同じ自動チェックを通す
    const refused = await this.env.PEERLINE.get(this.env.PEERLINE.idFromName("main")).peervideoCheckIcon(bytes, user.username);
    if (refused) return err(422, refused);
    const id = newId();
    await this.env.VIDEOS.put(`avatar/${id}`, bytes, { httpMetadata: { contentType: "image/jpeg" } });
    return this.setAvatar(user, id);
  }

  async setAvatar(user, id) {
    const old = this.row("SELECT avatar FROM profiles WHERE username=?", user.username).avatar;
    this.sql.exec("UPDATE profiles SET avatar=? WHERE username=?", id, user.username);
    if (old) {
      this.sql.exec("INSERT OR IGNORE INTO trash(key, size) VALUES (?,0)", `avatar/${old}`);
      await this.emptyTrash();
    }
    return json({ me: this.bootstrap(user).me });
  }

  // ===== 投稿 =====
  async startUpload(request, me) {
    const body = await readJson(request);
    const size = Number(body.size);
    const duration = Number(body.duration);
    const side = (v) => (Number.isInteger(v) && v > 0 && v <= 16384 ? v : 0);
    if (!Number.isSafeInteger(size) || size <= 0) return err(400, "動画を読み込めませんでした。");
    if (size > MAX_VIDEO) return err(413, `動画は${MAX_VIDEO / 1048576}MB以下にしてください。`);
    if (!(duration > 0)) return err(400, "動画の長さを読み取れませんでした。");
    if (duration > MAX_SECONDS + 1) return err(400, `動画は${MAX_SECONDS / 60}分以内にしてください。`);
    if (this.tooMany(`upload:${me}`, 20, HOUR)) return err(429, "投稿の回数が多すぎます。しばらくしてからお試しください。");
    // 同時に送れるのは1本。前に途中でやめた投稿が残っていれば取り消して返却する
    for (const u of this.rows("SELECT * FROM uploads WHERE username=? AND finishing=0", me)) await this.dropUpload(u);

    // ここから先は await を挟まずに、残高の確認・支払い・容量の予約までを済ませる(同時に送られても二重に使えない)
    const cost = costOf(size);
    const credits = this.credits(me);
    if (credits < cost) {
      const hours = Math.ceil((cost - credits) / CREDITS_PER_HOUR);
      return json({ error: `クレジットが足りません(必要 ${cost} / 残り ${Math.floor(credits)})。約${hours}時間後に投稿できます。`, ...this.creditInfo(me) }, 402);
    }
    const { used, max } = this.storage();
    if (used + size + MAX_THUMB > max) return err(507, "サーバーの保存容量がいっぱいです。管理者に連絡してください。");
    const id = newId();
    this.setCredits(me, credits - cost);
    this.sql.exec(
      "INSERT INTO uploads(id, username, size, cost, duration, width, height, created_at) VALUES (?,?,?,?,?,?,?,?)",
      id, me, size, cost, duration, side(body.width), side(body.height), Date.now()
    );
    try {
      const upload = await this.env.VIDEOS.createMultipartUpload(`video/${id}`, { httpMetadata: { contentType: "application/octet-stream" } });
      this.sql.exec("UPDATE uploads SET r2_id=? WHERE id=?", upload.uploadId, id);
      await this.schedule(UPLOAD_KEEP_MS + 60 * 1000);
    } catch (e) {
      console.error("upload start failed", e?.message || e);
      await this.dropUpload(this.row("SELECT * FROM uploads WHERE id=?", id));
      return err(500, "投稿を始められませんでした。時間をおいてお試しください。");
    }
    return json({ id, cost, partSize: PART_SIZE, ...this.creditInfo(me) });
  }

  // 投稿を取り消して、使ったクレジットを返す
  async dropUpload(u) {
    if (!u || !this.sql.exec("DELETE FROM uploads WHERE id=? RETURNING id", u.id).toArray().length) return;
    this.sql.exec("DELETE FROM upload_parts WHERE upload_id=?", u.id);
    this.addCredits(u.username, u.cost);
    for (const key of [`video/${u.id}`, `thumb/${u.id}`]) this.sql.exec("INSERT OR IGNORE INTO trash(key, size) VALUES (?,0)", key);
    if (u.r2_id) await this.env.VIDEOS.resumeMultipartUpload(`video/${u.id}`, u.r2_id).abort().catch(() => {}); // 完了済みなら失敗するが、下で消える
    await this.emptyTrash();
  }

  async saveThumb(request, u) {
    if (Number(request.headers.get("Content-Length") || 0) > MAX_THUMB) return err(413, "サムネイルが大きすぎます。");
    const bytes = new Uint8Array(await request.arrayBuffer());
    if (bytes.length > MAX_THUMB || !isJpeg(bytes)) return err(400, "サムネイルの形式が正しくありません。");
    await this.env.VIDEOS.put(`thumb/${u.id}`, bytes, { httpMetadata: { contentType: "image/jpeg" } });
    this.sql.exec("UPDATE uploads SET thumb_size=? WHERE id=?", bytes.length, u.id);
    return json({ ok: true });
  }

  async finishUpload(request, u, user) {
    const caption = cleanText((await readJson(request)).caption, true);
    if (caption.length > MAX_CAPTION) return err(400, `説明は${MAX_CAPTION}文字までです。`);
    const parts = this.rows("SELECT n AS partNumber, etag FROM upload_parts WHERE upload_id=? ORDER BY n", u.id);
    if (parts.length !== Math.ceil(u.size / PART_SIZE)) return err(409, "動画の送信が終わっていません。");
    // 二重に押されても1回だけ処理する
    if (!this.rows("UPDATE uploads SET finishing=1 WHERE id=? AND finishing=0 RETURNING id", u.id).length) return err(409, "処理中です。");
    const key = `video/${u.id}`;
    let type = null;
    try {
      const obj = await this.env.VIDEOS.resumeMultipartUpload(key, u.r2_id).complete(parts);
      const head = await this.env.VIDEOS.get(key, { range: { offset: 0, length: Math.min(16, u.size) } });
      if (obj.size === u.size && head) type = sniffVideo(new Uint8Array(await head.arrayBuffer()));
    } catch (e) {
      console.error("upload finish failed", e?.message || e);
      await this.dropUpload(u);
      return err(500, "動画を保存できませんでした。クレジットは返却しました。");
    }
    if (!type) {
      await this.dropUpload(u);
      return err(415, "対応していない形式です。MP4・MOV・WebMの動画を選んでください。クレジットは返却しました。");
    }
    this.ctx.storage.transactionSync(() => {
      this.sql.exec(
        `INSERT INTO videos(id, username, caption, type, size, thumb_size, duration, width, height, created_at)
         SELECT id, username, ?, ?, size, thumb_size, duration, width, height, ? FROM uploads WHERE id=?`,
        caption, type, Date.now(), u.id
      );
      this.sql.exec("DELETE FROM uploads WHERE id=?", u.id);
      this.sql.exec("DELETE FROM upload_parts WHERE upload_id=?", u.id);
    });
    return json({ video: this.shape([u.id], user)[0], credit: this.creditInfo(user.username) });
  }

  // クレジットは返さない(投稿と削除の繰り返しを防ぐため)
  async deleteVideo(v) {
    this.ctx.storage.transactionSync(() => {
      this.sql.exec("INSERT OR IGNORE INTO trash(key, size) VALUES (?,?), (?,?)", `video/${v.id}`, v.size, `thumb/${v.id}`, v.thumb_size);
      this.sql.exec("DELETE FROM videos WHERE id=?", v.id);
      for (const table of ["likes", "bookmarks", "views", "comments", "notices", "reports"]) this.sql.exec(`DELETE FROM ${table} WHERE video_id=?`, v.id);
    });
    await this.emptyTrash();
    return json({ ok: true });
  }

  // ===== 管理者 =====
  adminView(user) {
    const access = this.rows("SELECT a.username, p.username IS NOT NULL AS joined FROM access a LEFT JOIN profiles p ON p.username=a.username ORDER BY a.created_at DESC");
    // 追加していないが使ったことのある人(管理者と、全員に公開している間に来た人)も、クレジットの調整用に出す
    const others = this.rows("SELECT username FROM profiles WHERE username NOT IN (SELECT username FROM access) ORDER BY created_at DESC LIMIT 500");
    const people = this.people([...access, ...others].map((a) => a.username), user);
    const entry = (a, invited) => ({ ...(people[a.username] || { username: a.username, name: a.username, avatar: null }), joined: !!people[a.username], invited, admin: user.verified.includes(a.username), credits: people[a.username] ? Math.floor(this.credits(a.username)) : null });
    const reports = this.rows(`SELECT r.id, r.video_id AS videoId, r.comment_id AS commentId, r.reason, r.username AS reporter, r.created_at AS createdAt, v.username AS owner, v.caption, c.body AS comment, c.username AS commenter
      FROM reports r JOIN videos v ON v.id=r.video_id LEFT JOIN comments c ON c.id=r.comment_id ORDER BY r.id DESC LIMIT 200`);
    const dmReports = this.rows("SELECT id, reason, username AS reporter, sender, body, video_id AS videoId, created_at AS createdAt FROM dm_reports ORDER BY id DESC LIMIT 200");
    return { dmReports, inviteOnly: this.inviteOnly(), users: [...access.map((a) => entry(a, true)), ...others.map((a) => entry(a, false))], reports, storage: this.storage(), videos: this.row("SELECT COUNT(*) AS n FROM videos").n, maxCredits: MAX_CREDITS };
  }

  async setAccess(request, user) {
    const body = await readJson(request);
    const username = cleanText(body.username).replace(/^@/, "").toLowerCase();
    if (body.allow) {
      const found = /^[a-z0-9_-]{3,20}$/.test(username) && (await this.lookup(username));
      if (!found) return err(404, "このIDのPeerLINEアカウントが見つかりません。");
      this.sql.exec("INSERT OR IGNORE INTO access(username, added_by, created_at) VALUES (?,?,?)", username, user.username, Date.now());
    } else this.sql.exec("DELETE FROM access WHERE username=?", username);
    return json(this.adminView(user));
  }

  async grantCredits(request, user) {
    const body = await readJson(request);
    const credits = Number(body.credits);
    if (!Number.isInteger(credits) || credits < 0 || credits > MAX_CREDITS) return err(400, `クレジットは0〜${MAX_CREDITS}で指定してください。`);
    if (!this.row("SELECT 1 FROM profiles WHERE username=?", String(body.username))) return err(404, "この人はまだPeerVIDEOを開いていません。");
    this.setCredits(String(body.username), credits);
    return json(this.adminView(user));
  }
}
