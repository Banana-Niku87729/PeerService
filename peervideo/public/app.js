const $ = (id) => document.getElementById(id);
const API = "/peervideo/api";
const MB = 1048576;
const state = { me: null, guest: false, dmUnread: 0, reports: 0, credit: null, limits: null, reasons: [], muted: false };

// ===== 部品 =====
const PATHS = {
  home: '<path d="M3 11 12 3l9 8v10h-6v-6H9v6H3z"/>', search: '<circle cx="11" cy="11" r="7"/><path d="m16.5 16.5 5 5"/>', plus: '<path d="M12 5v14M5 12h14"/>',
  bell: '<path d="M6 9a6 6 0 0 1 12 0c0 7 3 8 3 8H3s3-1 3-8M10 21h4"/>', user: '<circle cx="12" cy="8" r="4.5"/><path d="M3.5 21c1-5 4-7 8.500-7s7.500 2 8.500 7"/>',
  back: '<path d="m15 4-8 8 8 8"/>', up: '<path d="m5 15 7-7 7 7"/>', down: '<path d="m5 9 7 7 7-7"/>', close: '<path d="M6 6l12 12M18 6 6 18"/>',
  heart: '<path d="M12 21C5 15.500 2.500 12 2.500 8.500A5 5 0 0 1 12 6a5 5 0 0 1 9.500 2.500C21.500 12 19 15.500 12 21z"/>', comment: '<path d="M4 4h16a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1h-8l-5 4v-4H4a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1z"/>',
  save: '<path d="M6 3h12v18l-6-5-6 5z"/>', download: '<path d="M12 3v12m-5-5 5 5 5-5M4 20h16"/>', more: '<path d="M5 12h.01M12 12h.01M19 12h.01" stroke-width="4"/>',
  play: '<path d="M7 4v16l13-8z"/>', sound: '<path d="M4 9v6h4l5 4V5L8 9zM16.500 9a4 4 0 0 1 0 6M19 6.500a8 8 0 0 1 0 11"/>', muted: '<path d="M4 9v6h4l5 4V5L8 9zM17 9.500l5 5M22 9.500l-5 5"/>',
  mail: '<path d="M3 5h18v14H3z"/><path d="m3 7 9 6 9-6"/>', send: '<path d="M4 12 3 4l19 8-19 8 1-8zm0 0h9"/>',
  link: '<path d="M10 14a4 4 0 0 0 6 0l4-4a4 4 0 0 0-6-6l-1 1M14 10a4 4 0 0 0-6 0l-4 4a4 4 0 0 0 6 6l1-1"/>', edit: '<path d="M4 20h4L20 8l-4-4L4 16z"/>', trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 14h10l1-14"/>', flag: '<path d="M5 21V4h13l-3 4 3 4H5"/>',
};
function icon(name, solid = false) {
  const span = document.createElement("span");
  span.className = "icon";
  span.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"${solid ? ' class="solid"' : ""}>${PATHS[name]}</svg>`; // 中身は上の固定の文字列だけ
  return span;
}

// 要素を作る。文字は必ずテキストとして入れるので、投稿の内容がHTMLとして動くことはない
function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith("on")) node.addEventListener(k.slice(2), v);
    else if (k === "class") node.className = v;
    else if (k in node && !k.startsWith("aria")) node[k] = v;
    else node.setAttribute(k, v);
  }
  node.append(...children.flat().filter((c) => c !== null && c !== undefined && c !== false));
  return node;
}

class ApiError extends Error {}
class LoginNeeded extends ApiError {}
async function api(method, path, body) {
  if (state.guest && method !== "GET" && path !== "/feed") {
    loginSheet();
    throw new LoginNeeded("ログインが必要です。");
  }
  const headers = {};
  if (state.me) headers["X-Account"] = state.me.username;
  const raw = body instanceof Blob;
  if (body !== undefined && !raw) headers["Content-Type"] = "application/json";
  let res;
  try {
    res = await fetch(API + path, { method, headers, body: body === undefined || raw ? body : JSON.stringify(body) });
  } catch {
    throw new ApiError("通信できませんでした。接続を確認してください。");
  }
  const data = res.status === 204 ? {} : await res.json().catch(() => ({}));
  if (res.ok) return data;
  if (state.me && (res.status === 401 || data.switched || data.notInvited)) location.reload();
  throw Object.assign(new ApiError(data.error || "エラーが発生しました。"), { status: res.status, data });
}

let toastTimer;
function toast(text) {
  $("toast").textContent = text;
  // モーダルのdialogより手前に出す
  ($("sheet").open ? $("sheet") : document.body).append($("toast"));
  $("toast").hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => ($("toast").hidden = true), 3200);
}
const attempt = (fn) => async (...args) => {
  try {
    return await fn(...args);
  } catch (e) {
    if (e instanceof LoginNeeded) return;
    if (!(e instanceof ApiError)) console.error(e);
    toast(e instanceof ApiError ? e.message : "エラーが発生しました。");
  }
};

const short = (n) => (n >= 10000 ? `${Math.floor(n / 1000) / 10}万` : String(n));
const mb = (n) => `${(n / MB).toFixed(1)}MB`;
function ago(t) {
  const m = Math.floor((Date.now() - t) / 60000);
  if (m < 1) return "たった今";
  if (m < 60) return `${m}分前`;
  if (m < 1440) return `${Math.floor(m / 60)}時間前`;
  if (m < 10080) return `${Math.floor(m / 1440)}日前`;
  return new Date(t).toLocaleDateString("ja-JP");
}

function avatar(user, big = false) {
  const box = el("span", { class: big ? "avatar big" : "avatar" }, [...user.name][0] || "?");
  if (user.avatar) {
    const img = el("img", { alt: "", src: user.avatar });
    img.addEventListener("load", () => box.replaceChildren(img), { once: true });
  }
  return box;
}
function nameOf(user) {
  const node = el("span", { class: "name" }, el("span", {}, user.name));
  if (user.verified) node.append(el("img", { class: "verify", src: "verify.svg", alt: "認証済み", title: "PeerLINEの管理者" }));
  return node;
}
const userLink = (user, ...children) => el("a", { href: `#/u/${user.username}` }, ...children);

function captionNodes(text) {
  return text.split(/([#＃][\p{L}\p{N}_ー]+)/u).filter(Boolean).map((part) =>
    /^[#＃]./u.test(part) ? el("a", { class: "tag", href: `#/search/${encodeURIComponent(part)}`, onclick: (e) => e.stopPropagation() }, part) : part);
}

function followButton(user, onChange) {
  if (user.mine) return null;
  const button = el("button", { type: "button" });
  const draw = () => {
    button.className = `${user.following ? "ghost" : "primary"} small`;
    button.textContent = user.following ? "フォロー中" : "フォロー";
  };
  button.addEventListener("click", attempt(async () => {
    button.disabled = true;
    try {
      const r = await api(user.following ? "DELETE" : "PUT", `/users/${user.username}/follow`);
      // 同じ人のほかの動画にも反映する
      for (const s of reel.slides) if (s.video?.user.username === user.username) { s.video.user.following = r.following; s.drawFollow?.(); }
      user.following = r.following;
      onChange?.(r);
    } finally {
      button.disabled = false;
      draw();
    }
  }));
  draw();
  button.draw = draw;
  return button;
}

// ===== 下から出る画面 =====
function openSheet(title, ...body) {
  $("sheet-title").textContent = title;
  $("sheet-body").replaceChildren(...body.flat().filter(Boolean));
  if (!$("sheet").open) $("sheet").showModal();
}
const closeSheet = () => $("sheet").open && $("sheet").close();
$("sheet-close").addEventListener("click", closeSheet);
$("sheet").addEventListener("click", (e) => { if (e.target === $("sheet")) closeSheet(); });

// 未ログインの人が、ログインの要る操作をしたとき
const openLogin = () => { closeSheet(); reel.current?.media?.pause(); gate("", { login: true, back: true }); };
const loginSheet = () => openSheet("ログインが必要です", el("p", {}, "いいね・コメント・フォロー・投稿などには、PeerLINEのアカウントでのログインが必要です。"),
  el("div", { class: "buttons" }, el("button", { type: "button", class: "primary", onclick: openLogin }, "ログインする"), el("button", { type: "button", class: "ghost", onclick: closeSheet }, "このまま見る")));

function confirmSheet(title, text, label, action) {
  const button = el("button", { type: "button", class: "danger" }, label);
  button.addEventListener("click", attempt(async () => {
    button.disabled = true;
    try { await action(); closeSheet(); } finally { button.disabled = false; }
  }));
  openSheet(title, el("p", {}, text), el("div", { class: "buttons" }, button, el("button", { type: "button", class: "ghost", onclick: closeSheet }, "やめる")));
}

function reasonSheet(path, extra = {}, note = null) {
  openSheet("通報する理由", note && el("p", { class: "sub" }, note), el("div", { class: "menu" }, state.reasons.map((reason) =>
    el("button", { type: "button", onclick: attempt(async () => { await api("POST", path, { reason, ...extra }); closeSheet(); toast("通報しました。管理者が確認します。"); }) }, reason))));
}
const reportSheet = (video, commentId = null) => reasonSheet(`/videos/${video.id}/report`, { commentId });

const shareUrl = (video) => `${location.origin}/peervideo/#/v/${video.id}`;
async function share(video) {
  const url = shareUrl(video);
  if (navigator.share && matchMedia("(pointer: coarse)").matches) return navigator.share({ title: "PeerVIDEO", url }).catch(() => {});
  await navigator.clipboard.writeText(url).then(() => toast("リンクをコピーしました。"), () => toast(url));
}

function menuSheet(slide) {
  const { video } = slide;
  const item = (name, label, onclick, warn) => el("button", { type: "button", class: warn ? "warn" : "", onclick }, icon(name), label);
  openSheet("メニュー", el("div", { class: "menu" },
    state.me && item("send", "DMで送る", attempt(() => sendVideoSheet(video))),
    item("link", "リンクを共有", () => { closeSheet(); share(video); }),
    video.user.mine && item("edit", "説明を編集", () => editSheet(slide)),
    state.me && !video.user.mine && item("flag", "通報する", () => reportSheet(video)),
    (video.user.mine || state.me?.admin) && item("trash", "動画を削除", () => confirmSheet("動画を削除", "この動画を削除しますか？ 元に戻せません。使ったクレジットも戻りません。", "削除する", async () => {
      await api("DELETE", `/videos/${video.id}`);
      reel.remove(video.id);
      toast("削除しました。");
    }), true)));
}

function editSheet(slide) {
  const input = el("textarea", { rows: 4, maxLength: state.limits.caption, value: slide.video.caption, "aria-label": "説明" });
  openSheet("説明を編集", input, el("div", { class: "buttons" }, el("button", { type: "button", class: "primary", onclick: attempt(async () => {
    slide.video.caption = (await api("PUT", `/videos/${slide.video.id}`, { caption: input.value })).caption;
    slide.drawCaption();
    closeSheet();
  }) }, "保存")));
}

async function commentsSheet(slide) {
  const { video } = slide;
  const list = el("div");
  const more = el("button", { type: "button", class: "ghost small more", hidden: true }, "もっと見る");
  const input = el("input", { type: "text", placeholder: "コメントを書く…", "aria-label": "コメント", maxLength: state.limits.comment });
  const send = el("button", { type: "submit", class: "primary" }, "送信");
  const setCount = (n) => { video.comments = n; slide.drawCounts(); };
  const line = (c) => {
    const row = el("div", { class: "comment" }, userLink(c.user, avatar(c.user)), el("div", {},
      userLink(c.user, nameOf(c.user)), " ", el("span", { class: "sub" }, ago(c.createdAt)), el("div", { class: "body" }, c.body),
      c.canDelete && el("button", { type: "button", class: "link", onclick: attempt(async () => { await api("DELETE", `/comments/${c.id}`); row.remove(); setCount(Math.max(0, video.comments - 1)); }) }, "削除"),
      state.me && !c.user.mine && el("button", { type: "button", class: "link", onclick: () => reportSheet(video, c.id) }, "通報")));
    return row;
  };
  let last = "";
  const load = attempt(async () => {
    const r = await api("GET", `/videos/${video.id}/comments?before=${last}`);
    last = r.comments.at(-1)?.id ?? last;
    list.append(...r.comments.map(line));
    more.hidden = !r.more;
    if (!list.children.length) list.append(el("p", { class: "empty" }, "まだコメントはありません。"));
  });
  more.addEventListener("click", load);
  const form = el("form", { class: "comment-form" }, input, send);
  form.addEventListener("submit", attempt(async (e) => {
    e.preventDefault();
    if (!input.value.trim() || send.disabled) return;
    send.disabled = true;
    try {
      const r = await api("POST", `/videos/${video.id}/comments`, { body: input.value });
      input.value = "";
      list.querySelector(".empty")?.remove();
      list.prepend(line(r.comment));
      setCount(r.count);
    } finally { send.disabled = false; }
  }));
  openSheet("コメント", list, more, state.me ? form : el("div", { class: "buttons" }, el("button", { type: "button", class: "primary", onclick: openLogin }, "ログインしてコメントする")));
  await load();
}

// ===== 動画の再生画面 =====
class Slide {
  constructor(video) {
    this.video = video;
    this.stage = el("div", { class: "stage" });
    if (video.thumb) this.stage.style.backgroundImage = `url("/peervideo/media/thumb/${video.id}")`;
    this.seek = el("input", { type: "range", class: "seek", min: 0, max: 1000, value: 0, "aria-label": "再生位置" });
    this.seek.addEventListener("input", () => {
      if (this.media?.duration) this.media.currentTime = (this.seek.value / 1000) * this.media.duration;
      this.seek.style.setProperty("--p", `${this.seek.value / 10}%`);
    });
    const tap = el("button", { type: "button", class: "tap", "aria-label": "再生・一時停止" });
    tap.addEventListener("click", (e) => this.onTap(e));
    this.caption = el("p", { class: "caption", onclick: () => this.caption.classList.toggle("open") });
    this.follow = followButton(video.user);
    this.info = el("div", { class: "info" },
      el("div", { class: "who" }, userLink(video.user, nameOf(video.user)), this.follow),
      this.caption, el("p", { class: "sub" }, `@${video.user.username}・${ago(video.createdAt)}・${short(video.views)}回視聴`));
    const action = (name, cls, label, onclick) => el("button", { type: "button", class: cls, "aria-label": label, onclick }, icon(name), el("span"));
    this.like = action("heart", "on-like", "いいね", () => this.toggle("like"));
    this.comment = action("comment", "", "コメント", attempt(() => commentsSheet(this)));
    this.save = action("save", "on-save", "ブックマーク", () => this.toggle("bookmark"));
    const download = el("a", { href: `/peervideo/media/video/${video.id}?download=1`, download: "", "aria-label": "ダウンロード" }, icon("download"), el("span", {}, "保存"));
    download.addEventListener("click", (e) => { if (state.guest) { e.preventDefault(); loginSheet(); } });
    this.stage.append(tap, el("div", { class: "shade" }), el("div", { class: "paused-mark" }, icon("play", true)), this.info,
      el("div", { class: "actions" }, userLink(video.user, avatar(video.user)), this.like, this.comment, this.save, download, action("more", "", "メニュー", () => menuSheet(this))), this.seek);
    this.node = el("article", { class: "slide" }, this.stage);
    this.drawCaption();
    this.drawCounts();
  }

  drawFollow() { this.follow?.draw(); }
  drawCaption() { this.caption.replaceChildren(...captionNodes(this.video.caption)); }
  drawCounts() {
    const v = this.video;
    this.like.setAttribute("aria-pressed", v.liked);
    this.like.lastChild.textContent = short(v.likes);
    this.comment.lastChild.textContent = short(v.comments);
    this.save.setAttribute("aria-pressed", v.bookmarked);
    this.save.lastChild.textContent = short(v.bookmarks);
  }

  toggle = attempt(async (kind, force) => {
    const v = this.video;
    const [flag, count] = kind === "like" ? ["liked", "likes"] : ["bookmarked", "bookmarks"];
    if (this.busy || (force && v[flag])) return;
    this.busy = true;
    const before = { [flag]: v[flag], [count]: v[count] };
    v[flag] = !v[flag];
    v[count] += v[flag] ? 1 : -1;
    this.drawCounts();
    try {
      const r = await api(v[flag] ? "PUT" : "DELETE", `/videos/${v.id}/${kind}`);
      v[count] = r.count;
      if (kind === "bookmark") toast(r.on ? "ブックマークに追加しました。" : "ブックマークから外しました。");
    } catch (e) {
      Object.assign(v, before);
      throw e;
    } finally {
      this.busy = false;
      this.drawCounts();
    }
  });

  // 1回押すと再生・停止、すばやく2回押すといいね
  onTap(e) {
    if (e.detail === 0) return this.playPause();
    if (this.tapTimer) {
      clearTimeout(this.tapTimer);
      this.tapTimer = null;
      const box = this.stage.getBoundingClientRect();
      const heart = el("div", { class: "heart" }, icon("heart", true));
      heart.style.left = `${e.clientX - box.left}px`;
      heart.style.top = `${e.clientY - box.top}px`;
      heart.addEventListener("animationend", () => heart.remove());
      this.stage.append(heart);
      this.toggle("like", true);
      return;
    }
    this.tapTimer = setTimeout(() => { this.tapTimer = null; this.playPause(); }, 230);
  }

  playPause() {
    if (!this.media) return;
    if (this.media.paused) this.play();
    else { this.media.pause(); this.node.classList.add("is-paused"); }
  }

  // 前後の動画だけを読み込む(通信量とR2へのアクセスを抑える)
  attach() {
    if (this.media) return;
    const v = (this.media = el("video", { playsInline: true, loop: true, preload: "metadata", src: `/peervideo/media/video/${this.video.id}` }));
    v.setAttribute("playsinline", "");
    v.muted = state.muted;
    v.addEventListener("timeupdate", () => {
      if (!v.duration) return;
      const p = v.currentTime / v.duration;
      this.seek.value = p * 1000;
      this.seek.style.setProperty("--p", `${p * 100}%`);
      if (!this.viewed && v.currentTime >= Math.min(2, v.duration * 0.8)) {
        this.viewed = true;
        if (state.me) api("POST", `/videos/${this.video.id}/view`).catch(() => {});
      }
    });
    v.addEventListener("error", () => {
      if (this.media !== v) return;
      this.errorNote ||= el("p", { class: "video-error" }, "動画を再生できませんでした。この端末が対応していない形式か、削除された可能性があります。");
      this.stage.append(this.errorNote);
    });
    this.stage.prepend(v);
  }

  detach() {
    if (!this.media) return;
    const v = this.media;
    this.media = null;
    v.pause();
    v.removeAttribute("src");
    v.load();
    v.remove();
    this.errorNote?.remove();
  }

  async play() {
    this.attach();
    const v = this.media;
    this.node.classList.remove("is-paused");
    v.muted = state.muted;
    try {
      await v.play();
    } catch (e) {
      if (e.name !== "NotAllowedError" || this.media !== v) return;
      // 音ありの自動再生が禁止されているときは、消音で始める
      setMuted(true);
      await v.play().catch(() => this.node.classList.add("is-paused"));
    }
  }
}

const reel = {
  slides: [], index: 0, load: null, more: false, loading: false, active: false, key: "",

  // load(slides) は { videos, more } を返す
  async open(key, load, first = null) {
    this.clear();
    this.key = key;
    this.load = load;
    this.more = true;
    if (first) {
      this.add(first.videos);
      this.more = first.more;
      this.go(first.index, "instant");
    }
    if (!first) await this.fetchMore();
    if (this.key === key) this.update(true);
  },

  clear() {
    this.slides.forEach((s) => s.detach());
    this.slides = [];
    this.index = 0;
    $("reel").replaceChildren();
  },

  add(videos) {
    const known = new Set(this.slides.map((s) => s.video.id));
    const fresh = videos.filter((v) => !known.has(v.id)).map((v) => new Slide(v));
    this.slides.push(...fresh);
    $("reel").append(...fresh.map((s) => s.node));
  },

  async fetchMore() {
    if (this.loading === this.key || !this.more || !this.load) return;
    const key = this.key;
    this.loading = key;
    try {
      const r = await this.load(this.slides.map((s) => s.video));
      if (this.key !== key) return;
      this.more = r.more;
      this.add(r.videos);
      if (!r.more) this.end();
    } catch (e) {
      if (this.key !== key) return;
      this.more = false;
      $("reel").append(el("div", { class: "slide note" }, el("p", {}, e.message), el("button", { type: "button", class: "ghost", onclick: () => showHome(true) }, "もう一度読み込む")));
    } finally {
      if (this.loading === key) this.loading = false;
    }
  },

  end() {
    const following = this.key === "feed:following";
    const empty = !this.slides.length;
    $("reel").append(el("div", { class: "slide note" },
      el("p", {}, empty ? (following ? "フォロー中の人の動画がここに表示されます。" : "まだ動画がありません。最初の1本を投稿しませんか？") : "すべての動画を見終わりました。"),
      empty && !following ? el("a", { class: "primary", href: "#/upload" }, "投稿する") : el("button", { type: "button", class: "ghost", onclick: () => showHome(true) }, this.key === "feed:random" ? "もう一度シャッフル" : "最初から見る")));
  },

  update(force = false) {
    const box = $("reel");
    if (!box.clientHeight) return;
    const i = Math.round(box.scrollTop / box.clientHeight);
    if (i === this.index && !force) return;
    this.index = i;
    this.slides.forEach((s, n) => {
      if (Math.abs(n - i) > 1) s.detach();
      else if (n !== i) { s.attach(); s.media.pause(); s.media.currentTime = 0; }
    });
    if (this.active && !document.hidden) this.slides[i]?.play();
    if (i >= this.slides.length - 3) this.fetchMore();
  },

  go(i, behavior = "smooth") {
    const box = $("reel");
    box.scrollTo({ top: Math.max(0, i) * box.clientHeight, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : behavior });
  },

  remove(id) {
    const i = this.slides.findIndex((s) => s.video.id === id);
    if (i < 0) return;
    const [slide] = this.slides.splice(i, 1);
    slide.detach();
    slide.node.remove();
    if (!this.slides.length && this.key.startsWith("list")) location.hash = "#/me";
    else this.update(true);
  },

  setActive(on) {
    this.active = on;
    $("player").hidden = !on;
    if (!on) this.slides.forEach((s) => s.media?.pause());
  },
  get current() { return this.slides[this.index]; },
};

let scrollTimer;
$("reel").addEventListener("scroll", () => {
  clearTimeout(scrollTimer);
  scrollTimer = setTimeout(() => reel.update(), 60);
});
new ResizeObserver(() => { if (reel.active) reel.go(reel.index, "instant"); }).observe($("reel"));
document.addEventListener("visibilitychange", () => {
  if (document.hidden) reel.current?.media?.pause();
  else if (reel.active && !reel.current?.node.classList.contains("is-paused")) reel.current?.play();
});
$("prev").addEventListener("click", () => reel.go(reel.index - 1));
$("next").addEventListener("click", () => reel.go(reel.index + 1));

function setMuted(on) {
  state.muted = on;
  $("mute").replaceChildren(icon(on ? "muted" : "sound"));
  $("mute").setAttribute("aria-label", on ? "音を出す" : "消音にする");
  reel.slides.forEach((s) => s.media && (s.media.muted = on));
}
$("mute").addEventListener("click", () => setMuted(!state.muted));

document.addEventListener("keydown", (e) => {
  if (!reel.active || $("sheet").open || e.ctrlKey || e.metaKey || e.altKey || e.target.closest("input, textarea")) return;
  if (e.key === "ArrowDown") reel.go(reel.index + 1);
  else if (e.key === "ArrowUp") reel.go(reel.index - 1);
  else if (e.key === " " && !e.target.closest("button, a")) reel.current?.playPause();
  else if (e.key === "m") setMuted(!state.muted);
  else if (e.key === "l") reel.current?.toggle("like");
  else return;
  e.preventDefault();
});

// ===== ホーム =====
let feedTab = "all";
function showHome(reload = false) {
  reel.setActive(true);
  $("feed-tabs").hidden = false;
  $("feed-tabs").querySelector('[data-feed="following"]').hidden = state.guest;
  $("player-back").hidden = true;
  for (const b of $("feed-tabs").children) b.setAttribute("aria-pressed", b.dataset.feed === feedTab);
  const key = `feed:${feedTab}`;
  if (reel.key === key && !reload) return reel.current?.play();
  return reel.open(key, (shown) => api("POST", "/feed", { tab: feedTab, shown: shown.map((v) => v.id) }));
}
$("feed-tabs").addEventListener("click", (e) => {
  const tab = e.target.dataset.feed;
  if (!tab) return;
  const reload = tab === feedTab;
  feedTab = tab;
  showHome(reload);
});
$("player-back").addEventListener("click", () => (routed > 1 ? history.back() : (location.hash = "#/")));

// 一覧から動画を開く。同じ一覧の前後の動画へもスワイプで移れる
let listContext = null;
async function showVideo(id) {
  const context = listContext?.videos.some((v) => v.id === id) ? listContext : null;
  const videos = context ? context.videos : [(await api("GET", `/videos/${id}`)).video];
  if (location.hash !== `#/v/${id}`) return;
  reel.setActive(true);
  $("feed-tabs").hidden = true;
  $("player-back").hidden = false;
  await reel.open(`list:${id}`, context?.load || null, { videos, more: !!context?.more, index: videos.findIndex((v) => v.id === id) });
}

// ===== 一覧などの画面 =====
function showPage(...nodes) {
  reel.setActive(false);
  $("page").hidden = false;
  $("page").replaceChildren(el("div", { class: "inner" }, ...nodes.flat(3).filter(Boolean)));
  $("page").scrollTop = 0;
}

function videoGrid(load, emptyText) {
  const grid = el("div", { class: "grid" });
  const note = el("p", { class: "empty", hidden: true }, emptyText);
  const more = el("button", { type: "button", class: "ghost more", hidden: true }, "もっと見る");
  const context = { videos: [], more: false };
  context.load = async () => {
    const r = await load(context.videos.length);
    context.more = r.more;
    context.videos.push(...r.videos);
    grid.append(...r.videos.map((v) => el("a", { class: "cell", href: `#/v/${v.id}`, "aria-label": v.caption || `${v.user.name}の動画`, onclick: () => (listContext = context) },
      v.thumb && el("img", { src: `/peervideo/media/thumb/${v.id}`, alt: "", loading: "lazy" }), el("span", {}, icon("play", true), short(v.views)))));
    more.hidden = !r.more;
    note.hidden = context.videos.length > 0;
    return r;
  };
  const run = attempt(context.load);
  more.addEventListener("click", run);
  run();
  return el("div", {}, grid, note, more);
}

function userRow(user, ...extra) {
  return el("div", { class: "row" }, userLink(user, avatar(user)), el("div", { class: "grow" }, userLink(user, nameOf(user), el("p", { class: "sub" }, `@${user.username}`))), ...extra);
}

function showSearch(q) {
  const input = el("input", { type: "search", value: q, placeholder: "動画・ユーザー・#タグを検索", "aria-label": "検索", maxLength: 50, enterKeyHint: "search" });
  const form = el("form", { class: "search", role: "search" }, input, el("button", { type: "submit", class: "primary" }, "検索"));
  form.addEventListener("submit", (e) => { e.preventDefault(); location.hash = `#/search/${encodeURIComponent(input.value.trim())}`; });
  const users = el("div");
  showPage(form, users, el("h2", {}, q ? "動画" : "新着の動画"), videoGrid(async (offset) => {
    const r = await api("GET", `/search?q=${encodeURIComponent(q)}&offset=${offset}`);
    if (!offset && r.users.length) users.replaceChildren(el("h2", {}, "ユーザー"), ...r.users.map((u) => userRow(u, followButton(u))));
    return r;
  }, "動画が見つかりませんでした。"));
}

async function showNotices() {
  const r = await api("GET", "/notices");
  if (location.hash !== "#/notices") return;
  setBadge("notice-badge", 0);
  const text = { like: "さんが動画にいいねしました", follow: "さんがあなたをフォローしました", comment: "さんがコメントしました" };
  showPage(el("h1", {}, "お知らせ"), r.notices.length ? r.notices.map((n) => el("div", { class: `row${n.unread ? " unread" : ""}` },
    userLink(n.user, avatar(n.user)),
    el("a", { class: "grow", href: n.videoId ? `#/v/${n.videoId}` : `#/u/${n.user.username}`, onclick: () => (listContext = null) },
      el("p", {}, nameOf(n.user), text[n.kind]), n.body && el("p", {}, `「${n.body}」`), el("p", { class: "sub" }, ago(n.createdAt))),
    n.videoId && el("img", { class: "thumb", src: `/peervideo/media/thumb/${n.videoId}`, alt: "" }))) : el("p", { class: "empty" }, "お知らせはまだありません。"));
}

// ===== DMの通知 =====
const VAPID_PUBLIC_KEY = "BJiZEEy-L6CgxcJ6OCTXh4sdrPnD-OoqI-9ICAKsaWfHRqYGAVTFxeXPnEfLRNQr160-lAE1es0QhMO0KmRvyoc"; // PeerLINEと同じ鍵
const push = {
  supported: "serviceWorker" in navigator && "PushManager" in window && "Notification" in window,
  registration: () => navigator.serviceWorker.getRegistration("/peervideo/"),
  subscription: async () => (await push.registration())?.pushManager.getSubscription() ?? null,
  async isOn() { return push.supported && Notification.permission === "granted" && !!(await push.subscription()); },

  async on() {
    if ((await Notification.requestPermission()) !== "granted") throw new ApiError("通知が許可されていません。ブラウザの設定で、このサイトの通知を許可してください。");
    await navigator.serviceWorker.register("/peervideo/sw.js", { updateViaCache: "none" });
    const registration = await navigator.serviceWorker.ready;
    const key = Uint8Array.from(atob(VAPID_PUBLIC_KEY.replace(/-/g, "+").replace(/_/g, "/") + "="), (c) => c.charCodeAt(0));
    let subscription;
    try {
      subscription = (await registration.pushManager.getSubscription()) || (await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key }));
    } catch {
      throw new ApiError("このブラウザでは通知を登録できませんでした。");
    }
    try {
      await api("POST", "/me/push", subscription.toJSON());
    } catch (e) {
      await subscription.unsubscribe().catch(() => {});
      throw e;
    }
  },

  async off() {
    const subscription = await push.subscription();
    if (!subscription) return;
    await api("DELETE", "/me/push", { endpoint: subscription.endpoint });
    await subscription.unsubscribe();
  },

  // ログインし直した後も届くよう、開くたびに登録し直す
  async sync() {
    if (!(await push.isOn())) return;
    await navigator.serviceWorker.register("/peervideo/sw.js", { updateViaCache: "none" });
    await api("POST", "/me/push", (await push.subscription()).toJSON());
  },

  async card() {
    const iphone = /iPhone|iPad/.test(navigator.userAgent) && !navigator.standalone;
    if (!push.supported) return el("p", { class: "card sub" }, iphone ? "通知を受け取るには、共有ボタンから「ホーム画面に追加」し、追加したアイコンから開いてください。" : "このブラウザはDMの通知に対応していません。");
    const toggle = el("input", { type: "checkbox", role: "switch", class: "switch", checked: await push.isOn() });
    toggle.addEventListener("change", attempt(async () => {
      const on = toggle.checked;
      toggle.disabled = true;
      try {
        await (on ? push.on() : push.off());
        toast(on ? "この端末に通知が届くようになりました。" : "通知をオフにしました。");
      } finally {
        toggle.checked = await push.isOn();
        toggle.disabled = false;
      }
    }));
    return el("label", { class: "card setting" }, el("span", { class: "grow" }, el("b", {}, "DMの通知"), el("span", { class: "sub" }, "閉じている間も、この端末に届きます。")), toggle);
  },
};
let openChat = null; // 開いているトークの { hash, refresh }
if (push.supported) navigator.serviceWorker.addEventListener("message", ({ data }) => {
  if (!state.me || !data?.url) return;
  const { hash } = new URL(data.url, location.href);
  if (data.type === "open") return void (location.hash = hash);
  if (data.type !== "dm") return;
  if (openChat?.hash === hash && location.hash === hash) return void openChat.refresh().catch(() => {});
  toast(`${data.title}: ${data.body}`);
  if (location.hash === "#/dm") return void route();
  updateBadges();
});

// ===== DM =====
async function showThreads() {
  const [r, card] = await Promise.all([api("GET", "/dm"), push.card()]);
  if (location.hash !== "#/dm") return;
  setMeBadge({ dmUnread: r.dmUnread });
  const line = (t) => el("a", { class: `row${t.unread ? " unread" : ""}`, href: `#/dm/${t.user.username}` }, avatar(t.user),
    el("div", { class: "grow" }, el("div", { class: "between" }, nameOf(t.user), el("span", { class: "sub nowrap" }, ago(t.createdAt))),
      el("p", { class: "sub one-line" }, `${t.mine ? "あなた: " : ""}${t.body || (t.video ? "動画を送りました" : "")}`)),
    t.unread > 0 && el("b", { class: "badge" }, t.unread > 99 ? "99+" : t.unread));
  const requests = r.threads.filter((t) => t.request);
  const normal = r.threads.filter((t) => !t.request);
  showPage(el("header", { class: "dm-head" }, el("a", { class: "round", href: "#/me", "aria-label": "プロフィールへ戻る" }, icon("back")), el("h1", {}, "DM"), el("a", { class: "ghost small", href: "#/search" }, "相手を探す")), card,
    requests.length > 0 && [el("h2", {}, `リクエスト (${requests.length})`), el("p", { class: "sub" }, "フォローしていない人からのメッセージです。返信するまで、読んだことは相手に伝わりません。"), requests.map(line), normal.length > 0 && el("h2", {}, "メッセージ")],
    normal.map(line), !r.threads.length && el("p", { class: "empty" }, "まだメッセージはありません。相手のプロフィールの「メッセージ」から送れます。"));
}

async function showChat(username, hash) {
  const path = `/dm/${username}`;
  let data = await api("GET", path);
  if (location.hash !== hash) return;
  let older = data.more;
  let drawn = "";
  const list = el("div", { class: "messages", role: "log", "aria-label": "メッセージ" });
  const more = el("button", { type: "button", class: "ghost small more" }, "前のメッセージ");
  const note = el("p", { class: "sub chat-note" });
  const input = el("textarea", { rows: 1, placeholder: "メッセージを入力", "aria-label": "メッセージ", maxLength: state.limits.dm });
  const send = el("button", { type: "submit", class: "primary" }, "送信");
  const form = el("form", { class: "chat-form" }, input, send);
  const bottom = () => ($("page").scrollTop = $("page").scrollHeight);
  const clock = (t) => new Date(t).toLocaleTimeString("ja-JP", { hour: "numeric", minute: "2-digit" });
  const day = (t) => new Date(t).toLocaleDateString("ja-JP", { month: "long", day: "numeric", weekday: "short" });

  const video = (v) => v.deleted ? el("span", { class: "sub" }, "この動画は削除されました")
    : el("a", { class: "chat-video", href: `#/v/${v.id}`, onclick: () => (listContext = null) }, v.thumb && el("img", { src: `/peervideo/media/thumb/${v.id}`, alt: "" }), el("span", {}, el("b", {}, v.name), el("span", {}, v.caption || "動画を見る")));
  const message = (m, read) => el("div", { class: `message${m.mine ? " mine" : ""}` },
    el("div", { class: "bubble" }, m.video && video(m.video), m.body && el("span", {}, m.body)),
    el("div", { class: "meta" }, read && el("span", {}, "既読"), el("span", {}, clock(m.createdAt)),
      el("button", { type: "button", class: "link", onclick: () => m.mine
        ? confirmSheet("送信を取り消す", "相手の画面からも消えます。すでに読まれている場合があります。", "取り消す", async () => {
          await api("DELETE", `/dm-messages/${m.id}`);
          data.messages = data.messages.filter((x) => x.id !== m.id);
          draw();
        })
        : reasonSheet(`/dm-messages/${m.id}/report`, {}, "通報すると、このメッセージの内容が管理者に見えます。") }, m.mine ? "取り消す" : "通報")));

  function draw() {
    more.hidden = !older;
    input.disabled = send.disabled = data.blocked;
    note.textContent = data.blocked ? "この人をブロックしています。右上のメニューから解除できます。"
      : data.request ? "フォローしていない人からのメッセージです。返信すると、読んだことが相手に伝わるようになります。"
        : data.waiting ? "相手が返信するか、あなたをフォローするまで、送れるのは3件までです。" : "";
    note.hidden = !note.textContent;
    const now = JSON.stringify([data.messages, data.readId]);
    if (now === drawn) return;
    drawn = now;
    const lastRead = data.messages.findLast((m) => m.mine && m.id <= data.readId)?.id;
    let date = "";
    list.replaceChildren(...data.messages.flatMap((m) => {
      const d = day(m.createdAt);
      const head = d === date ? [] : [el("p", { class: "sub chat-day" }, d)];
      date = d;
      return [...head, message(m, m.id === lastRead)];
    }));
  }

  // 最新の1ページを取り直して、読み込み済みの古い分とつなげる(取り消された分も反映される)
  async function refresh() {
    const next = await api("GET", path);
    const first = next.messages[0]?.id ?? 0;
    const page = $("page");
    const atEnd = page.scrollHeight - page.scrollTop - page.clientHeight < 80;
    const lastId = data.messages.at(-1)?.id ?? 0;
    const kept = next.more ? data.messages.filter((m) => m.id < first) : [];
    if (!next.more) older = false;
    data = { ...next, messages: [...kept, ...next.messages] };
    if (location.hash !== hash || !list.isConnected) return false;
    setMeBadge({ dmUnread: data.dmUnread });
    draw();
    const fresh = (data.messages.at(-1)?.id ?? 0) > lastId;
    if (fresh && atEnd) bottom();
    return fresh;
  }

  more.addEventListener("click", attempt(async () => {
    more.disabled = true;
    try {
      const r = await api("GET", `${path}?before=${data.messages[0].id}`);
      const page = $("page");
      const from = page.scrollHeight - page.scrollTop;
      older = r.more;
      data.messages = [...r.messages, ...data.messages];
      draw();
      page.scrollTop = page.scrollHeight - from;
    } finally { more.disabled = false; }
  }));
  let sending = false;
  form.addEventListener("submit", attempt(async (e) => {
    e.preventDefault();
    if (sending || !input.value.trim()) return;
    sending = true;
    try {
      const text = input.value;
      await api("POST", path, { body: text });
      if (input.value === text) input.value = "";
      quietSince = Date.now();
      await refresh();
      bottom();
    } finally { sending = false; }
  }));
  input.addEventListener("keydown", (e) => {
    // 変換を確定するEnterでは送らない。スマホのEnterは改行
    if (e.key !== "Enter" || e.shiftKey || e.isComposing || e.keyCode === 229 || matchMedia("(pointer: coarse)").matches) return;
    e.preventDefault();
    form.requestSubmit();
  });

  const menu = () => openSheet("メニュー", el("div", { class: "menu" }, el("button", { type: "button", class: "warn", onclick: attempt(async () => {
    data.blocked = (await api(data.blocked ? "DELETE" : "PUT", `${path}/block`)).blocked;
    closeSheet();
    draw();
    toast(data.blocked ? "ブロックしました。" : "ブロックを解除しました。");
  }) }, icon("close"), data.blocked ? "DMのブロックを解除" : "DMをブロック")));
  showPage(el("header", { class: "chat-head" }, el("a", { class: "round", href: "#/dm", "aria-label": "DMの一覧へ戻る" }, icon("back")), userLink(data.user, avatar(data.user)),
    el("div", { class: "grow" }, userLink(data.user, nameOf(data.user))), el("button", { type: "button", class: "round", "aria-label": "メニュー", onclick: menu }, icon("more"))),
  more, list, el("div", { class: "chat-foot" }, note, form));
  $("page").firstChild.classList.add("chat");
  setMeBadge({ dmUnread: data.dmUnread });
  draw();
  bottom();

  // 開いている間だけ新着を確認する。3分動きがなければ間隔をあける
  openChat = { hash, refresh };
  let quietSince = Date.now();
  let checked = Date.now();
  const timer = setInterval(async () => {
    if (location.hash !== hash || !list.isConnected) return clearInterval(timer);
    if (document.hidden || sending || Date.now() - checked < (Date.now() - quietSince > 180000 ? 20000 : 4500)) return;
    checked = Date.now();
    if (await refresh().catch(() => false)) quietSince = Date.now();
  }, 1000);
}

async function sendVideoSheet(video) {
  const { users } = await api("GET", "/dm-targets");
  openSheet("DMで送る", users.length ? users.map((u) => {
    const button = el("button", { type: "button", class: "primary small" }, "送る");
    button.addEventListener("click", attempt(async () => {
      button.disabled = true;
      try { await api("POST", `/dm/${u.username}`, { videoId: video.id }); } catch (e) { button.disabled = false; throw e; }
      button.textContent = "送りました";
    }));
    return el("div", { class: "row" }, avatar(u), el("div", { class: "grow" }, nameOf(u), el("p", { class: "sub" }, `@${u.username}`)), button);
  }) : el("p", { class: "empty" }, "フォロー中の人と、DMをした人がここに出ます。"));
}

// ===== プロフィール =====
async function showUser(username, hash) {
  const { user } = await api("GET", `/users/${username}`);
  if (location.hash !== hash) return;
  const followers = el("b", {}, short(user.counts.followers));
  const lists = el("div");
  const tabs = el("div", { class: "segments" });
  const open = (tab) => {
    for (const b of tabs.children) b.setAttribute("aria-pressed", b.dataset.tab === tab);
    lists.replaceChildren(videoGrid((offset) => api("GET", `/users/${username}/videos?tab=${tab}&offset=${offset}`),
      { videos: "まだ投稿がありません。", likes: "いいねした動画がここに表示されます(自分だけに見えます)。", bookmarks: "ブックマークした動画がここに表示されます(自分だけに見えます)。" }[tab]));
  };
  for (const [tab, label] of user.mine ? [["videos", "投稿"], ["likes", "いいね"], ["bookmarks", "ブックマーク"]] : [["videos", "投稿"]])
    tabs.append(el("button", { type: "button", "data-tab": tab, onclick: () => open(tab) }, label));
  showPage(
    el("div", { class: "profile-head" }, avatar(user, true), el("div", { class: "grow" }, nameOf(user), el("p", { class: "sub" }, `@${user.username}`))),
    el("div", { class: "counts" }, el("span", {}, el("b", {}, short(user.counts.following)), " フォロー中"), el("span", {}, followers, " フォロワー"), el("span", {}, el("b", {}, short(user.counts.likes)), " いいね")),
    user.bio && el("p", { class: "bio" }, user.bio),
    el("div", { class: "buttons" },
      user.mine && el("a", { class: "primary with-badge", href: "#/dm" }, icon("mail"), "DM", el("b", { class: "badge", id: "dm-badge", hidden: !state.dmUnread }, state.dmUnread > 99 ? "99+" : state.dmUnread)),
      user.mine ? el("button", { type: "button", class: "ghost", onclick: profileSheet }, "プロフィールを編集") : followButton(user, (r) => (followers.textContent = short(r.followers))),
      !user.mine && el("a", { class: "ghost small", href: `#/dm/${user.username}` }, "メッセージ"),
      user.mine && state.me.admin && el("a", { class: "ghost with-badge", href: "#/admin" }, "管理者メニュー", state.reports > 0 && el("b", { class: "badge" }, state.reports > 99 ? "99+" : state.reports)),
      user.mine && el("a", { class: "ghost", href: "/peerline/" }, "PeerLINEへ")),
    tabs, lists);
  open("videos");
}

// 正方形に切り抜いて小さくしたJPEGにする
async function squareJpeg(file) {
  const bitmap = await createImageBitmap(file).catch(() => null);
  if (!bitmap) throw new ApiError("画像を読み込めませんでした。");
  const side = Math.min(bitmap.width, bitmap.height);
  const canvas = el("canvas", { width: 400, height: 400 });
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, 400, 400);
  ctx.drawImage(bitmap, (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side, 0, 0, 400, 400);
  return new Promise((done) => canvas.toBlob(done, "image/jpeg", 0.88));
}

function profileSheet() {
  const name = el("input", { type: "text", value: state.me.name, maxLength: state.limits.name });
  const bio = el("textarea", { rows: 4, value: state.me.bio, maxLength: state.limits.bio });
  const file = el("input", { type: "file", accept: "image/*", hidden: true });
  const face = el("div", {}, avatar(state.me, true));
  const pick = el("button", { type: "button", class: "ghost small", onclick: () => file.click() }, "アイコンを変える");
  const applied = (r) => { state.me = r.me; drawMe(); face.replaceChildren(avatar(r.me, true)); route(); };
  file.addEventListener("change", attempt(async () => {
    if (!file.files[0]) return;
    pick.disabled = true;
    pick.textContent = "確認中…";
    try { applied(await api("PUT", "/me/avatar", await squareJpeg(file.files[0]))); } finally { pick.disabled = false; pick.textContent = "アイコンを変える"; file.value = ""; }
  }));
  openSheet("プロフィールを編集",
    el("div", { class: "row" }, face, el("div", { class: "buttons" }, pick, file, el("button", { type: "button", class: "ghost small", onclick: attempt(async () => applied(await api("DELETE", "/me/avatar"))) }, "PeerLINEと同じにする"))),
    el("p", { class: "sub" }, "アイコンは、不適切な内容がないか外部サービス（Groq）で自動確認します。"),
    el("label", { class: "field" }, el("span", {}, "名前"), name), el("label", { class: "field" }, el("span", {}, "自己紹介"), bio),
    el("p", { class: "sub" }, "名前を空にすると、PeerLINEの名前を使います。ここでの変更はPeerLINEには反映されません。"),
    el("div", { class: "buttons" }, el("button", { type: "button", class: "primary", onclick: attempt(async () => {
      // PeerLINEの名前のままなら、固定せずに今後も合わせる
      state.me = (await api("PUT", "/me", { name: name.value, bio: bio.value })).me;
      drawMe();
      closeSheet();
      route();
    }) }, "保存")));
}

// ===== 投稿 =====
let uploading = null; // 送信中の投稿。画面を移動しても続ける
const costOf = (size) => Math.max(state.credit.minCost, Math.ceil(size / MB));

// 全回復したら、onRefill で画面を描き直す
function creditCard(onRefill) {
  const c = state.credit;
  const wait = c.refillAt - Date.now();
  const refill = el("button", { type: "button", class: "primary small", disabled: wait > 0 || c.credits >= c.max }, "全回復する");
  refill.addEventListener("click", attempt(async () => {
    refill.disabled = true;
    try {
      state.credit = (await api("POST", "/me/refill")).credit;
    } catch (e) {
      if (e.data?.max) state.credit = e.data;
      onRefill();
      throw e;
    }
    onRefill();
    toast("クレジットを全回復しました！");
  }));
  const when = new Date(c.refillAt).toLocaleString("ja-JP", { month: "numeric", day: "numeric", hour: "numeric", minute: "2-digit" });
  const bar = el("div");
  bar.style.width = `${(c.credits / c.max) * 100}%`;
  return el("div", { class: "card" }, el("div", { class: "between" }, el("b", {}, "クレジット"), el("span", {}, el("b", {}, c.credits), ` / ${c.max}`)), el("div", { class: "meter" }, bar),
    el("p", { class: "sub" }, `1MBにつき1クレジット(最低${c.minCost})を使います。1時間に${c.perHour}ずつ回復します。`),
    el("div", { class: "refill" }, refill, el("span", { class: "sub" }, wait > 0 ? `次は ${when} から` : c.credits >= c.max ? "満タンです(週1回使えます)" : "週1回使えます")));
}

// 動画を開けるか確かめ、長さ・大きさ・サムネイルを取り出す
async function inspect(url) {
  const v = el("video", { muted: true, playsInline: true, preload: "auto", src: url });
  const wait = (event, ms) => new Promise((ok, no) => {
    const timer = setTimeout(() => no(new Error("timeout")), ms);
    v.addEventListener(event, () => { clearTimeout(timer); ok(); }, { once: true });
    v.addEventListener("error", () => { clearTimeout(timer); no(new Error("error")); }, { once: true });
  });
  try {
    await wait("loadeddata", 20000);
  } catch {
    throw new ApiError("この動画は、このブラウザで再生できない形式です。MP4(H.264)に変換してお試しください。");
  }
  if (v.duration === Infinity) { // 録画したWebMには長さが書かれていないことがある
    v.currentTime = 1e7;
    await wait("durationchange", 10000).catch(() => {});
  }
  const info = { duration: v.duration, width: v.videoWidth, height: v.videoHeight, thumb: null };
  if (!info.width) throw new ApiError("映像のない動画は投稿できません。");
  try {
    v.currentTime = Math.min(1, (Number.isFinite(v.duration) ? v.duration : 0) / 3);
    await wait("seeked", 8000);
    const scale = Math.min(1, 480 / Math.min(info.width, info.height));
    const canvas = el("canvas", { width: Math.round(info.width * scale), height: Math.round(info.height * scale) });
    canvas.getContext("2d").drawImage(v, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise((done) => canvas.toBlob(done, "image/jpeg", 0.8));
    if (blob && blob.size < 400 * 1024) info.thumb = blob;
  } catch {} // サムネイルがなくても投稿はできる
  v.removeAttribute("src");
  v.load();
  return info;
}

function putPart(id, n, blob, onProgress, job) {
  return new Promise((ok, no) => {
    const xhr = (job.xhr = new XMLHttpRequest());
    xhr.open("PUT", `${API}/uploads/${id}/parts/${n}`);
    xhr.upload.onprogress = (e) => onProgress(e.loaded);
    xhr.onload = () => {
      if (xhr.status === 204) return ok();
      let message;
      try { message = JSON.parse(xhr.responseText).error; } catch {}
      no(Object.assign(new ApiError(message || "動画の送信に失敗しました。"), { final: xhr.status >= 400 && xhr.status < 500 }));
    };
    xhr.onerror = () => no(new ApiError("通信が切れました。"));
    xhr.onabort = () => no(Object.assign(new ApiError("投稿を取り消しました。"), { final: true }));
    xhr.send(blob);
  });
}

async function runUpload(job) {
  const { file, info, caption } = job;
  const draw = (done, text) => { job.done = done; job.text = text; job.draw?.(); };
  draw(0, "準備中…");
  const start = await api("POST", "/uploads", { size: file.size, duration: info.duration, width: info.width, height: info.height });
  state.credit = start;
  job.id = start.id;
  try {
    if (info.thumb) await api("PUT", `/uploads/${start.id}/thumb`, info.thumb).catch(() => {});
    const count = Math.ceil(file.size / start.partSize);
    for (let n = 1; n <= count; n++) {
      const from = (n - 1) * start.partSize;
      const blob = file.slice(from, from + start.partSize);
      for (let tries = 1; ; tries++) {
        if (job.canceled) throw new ApiError("投稿を取り消しました。");
        try {
          await putPart(start.id, n, blob, (loaded) => draw(Math.min(1, (from + loaded) / file.size), "送信中…"), job);
          break;
        } catch (e) {
          if (e.final || tries >= 4) throw e;
          draw(from / file.size, "再接続しています…");
          await new Promise((r) => setTimeout(r, 1500 * tries));
        }
      }
    }
    if (job.canceled) throw new ApiError("投稿を取り消しました。");
    job.finishing = true;
    draw(1, "仕上げ中…");
    const r = await api("POST", `/uploads/${start.id}/complete`, { caption });
    state.credit = r.credit;
    return r.video;
  } catch (e) {
    // 失敗したらクレジットを返してもらう(届かなくても、2時間後に自動で戻る)
    const back = await api("DELETE", `/uploads/${start.id}`).catch(() => null);
    state.credit = back || (await api("GET", "/me").catch(() => state)).credit;
    throw e;
  }
}
addEventListener("beforeunload", (e) => { if (uploading) e.preventDefault(); });

function showProgress() {
  const job = uploading;
  const bar = el("div");
  const label = el("span");
  const cancel = el("button", { type: "button", class: "ghost", onclick: () => { job.canceled = true; job.xhr?.abort(); } }, "取り消す");
  job.draw = () => {
    bar.style.width = `${job.done * 100}%`;
    label.textContent = `${job.text} ${Math.floor(job.done * 100)}%`;
    cancel.disabled = !!job.finishing;
  };
  showPage(el("h1", {}, "投稿しています"), el("div", { class: "card" }, el("div", { class: "between" }, label, el("span", { class: "sub" }, mb(job.file.size))), el("div", { class: "meter" }, bar),
    el("p", { class: "sub" }, "ほかの画面へ移動しても続きます。このページは閉じないでください。")), cancel);
  job.draw();
}

async function showUpload() {
  if (uploading) return showProgress();
  state.credit = (await api("GET", "/me")).credit;
  if (location.hash !== "#/upload") return;
  const input = el("input", { type: "file", accept: "video/mp4,video/quicktime,video/webm,.mp4,.mov,.m4v,.webm" });
  const message = el("p", { class: "error", role: "alert" });
  const pick = el("label", { class: "pick" }, icon("plus"), el("b", {}, "動画を選ぶ"), el("span", { class: "sub" }, `MP4・MOV・WebM / ${state.limits.maxVideo / MB}MB・${state.limits.maxSeconds / 60}分まで`), input);
  const choose = async (file) => {
    if (!file) return;
    message.textContent = "";
    let url;
    try {
      if (file.size > state.limits.maxVideo) throw new ApiError(`動画は${state.limits.maxVideo / MB}MBまでです(選んだ動画: ${mb(file.size)})。`);
      url = URL.createObjectURL(file);
      message.textContent = "動画を確認しています…";
      const info = await inspect(url);
      if (!Number.isFinite(info.duration)) throw new ApiError("動画の長さを読み取れませんでした。");
      if (info.duration > state.limits.maxSeconds + 1) throw new ApiError(`動画は${state.limits.maxSeconds / 60}分までです。`);
      if (location.hash === "#/upload" && !uploading) compose(file, info, url);
      else URL.revokeObjectURL(url);
    } catch (e) {
      if (url) URL.revokeObjectURL(url);
      message.textContent = e.message;
    }
    input.value = "";
  };
  input.addEventListener("change", () => choose(input.files[0]));
  pick.addEventListener("dragover", (e) => { e.preventDefault(); pick.classList.add("over"); });
  pick.addEventListener("dragleave", () => pick.classList.remove("over"));
  pick.addEventListener("drop", (e) => { e.preventDefault(); pick.classList.remove("over"); choose(e.dataTransfer.files[0]); });
  showPage(el("h1", {}, "動画を投稿"), creditCard(route), pick, message);
}

function compose(file, info, url, text = "") {
  const cost = costOf(file.size);
  const enough = state.credit.credits >= cost;
  const caption = el("textarea", { rows: 5, maxLength: state.limits.caption, placeholder: "例: 今日の空 #風景", value: text });
  const post = el("button", { type: "button", class: "primary", disabled: !enough }, `投稿する(${cost}クレジット)`);
  post.addEventListener("click", async () => {
    if (uploading) return;
    uploading = { file, info, caption: caption.value, done: 0, text: "" };
    URL.revokeObjectURL(url);
    showProgress();
    let video;
    let failure;
    try { video = await runUpload(uploading); } catch (e) { failure = e; }
    uploading = null;
    toast(video ? "投稿しました！" : failure.message);
    if (video) reel.key = ""; // ホームを次に開いたとき読み込み直す
    if (location.hash !== "#/upload") return;
    if (video) { listContext = null; location.hash = `#/v/${video.id}`; } else route();
  });
  showPage(el("h1", {}, "動画を投稿"), creditCard(() => compose(file, info, url, caption.value)), el("div", { class: "compose" },
    el("video", { src: url, controls: true, playsInline: true, muted: true }),
    el("div", {}, el("label", { class: "field" }, el("span", {}, "説明"), caption),
      el("p", { class: "sub" }, `${mb(file.size)}・${Math.round(info.duration)}秒 / 投稿した動画は、PeerVIDEOを使える人全員が見たり保存したりできます。全員に公開している間は、ログインしていない人も見られます。`),
      !enough && el("p", { class: "error" }, `クレジットが足りません。約${Math.ceil((cost - state.credit.credits) / state.credit.perHour)}時間後に投稿できます。`),
      el("div", { class: "buttons" }, post, el("button", { type: "button", class: "ghost", onclick: () => { URL.revokeObjectURL(url); route(); } }, "選び直す")))));
}

// ===== 管理者 =====
async function showAdmin(data) {
  data ||= await api("GET", "/admin");
  if (location.hash !== "#/admin") return;
  setMeBadge({ reports: data.reports.length + data.dmReports.length });
  const act = (method, path, body) => attempt(async () => showAdmin(await api(method, path, body)))();
  const input = el("input", { type: "text", placeholder: "PeerLINEのID", "aria-label": "追加する人のID", autocapitalize: "none", spellcheck: false, maxLength: 21 });
  const form = el("form", { class: "search" }, input, el("button", { type: "submit", class: "primary" }, "追加"));
  form.addEventListener("submit", (e) => { e.preventDefault(); if (input.value.trim()) act("POST", "/admin/access", { username: input.value, allow: true }); });
  const bar = el("div");
  bar.style.width = `${Math.min(100, (data.storage.used / data.storage.max) * 100)}%`;
  const gb = (n) => `${(n / 1e9).toFixed(2)}GB`;
  const creditSheet = (u) => {
    const value = el("input", { type: "number", min: 0, max: data.maxCredits, value: u.credits });
    openSheet(`${u.name}のクレジット`, el("label", { class: "field" }, el("span", {}, `残り(0〜${data.maxCredits})`), value),
      el("button", { type: "button", class: "primary", onclick: () => { closeSheet(); act("POST", "/admin/credits", { username: u.username, credits: Number(value.value) }); } }, "変更する"));
  };
  const toggle = el("input", { type: "checkbox", role: "switch", class: "switch", checked: data.inviteOnly });
  toggle.addEventListener("click", (e) => {
    e.preventDefault(); // 変更できてから、画面を描き直して反映する
    const on = !data.inviteOnly;
    confirmSheet(on ? "決めた人だけに戻す" : "全員に公開", on ? "追加していない人は、PeerVIDEOを使えなくなります。投稿済みの動画は残ります。" : "PeerLINEのアカウントがある人全員が、動画を見たり投稿したりできるようになります。ログインしていない人も、動画・コメント・プロフィールを見られます。",
      on ? "決めた人だけにする" : "全員に公開する", async () => showAdmin(await api("POST", "/admin/invite-only", { on })));
  });
  const remove = (u) => confirmSheet("一覧から外す", data.inviteOnly ? `@${u.username} はPeerVIDEOを使えなくなります。投稿済みの動画は残ります。` : `@${u.username} を一覧から外します。今は全員に公開しているので、外しても使えます。`,
    "外す", async () => showAdmin(await api("POST", "/admin/access", { username: u.username, allow: false })));
  showPage(el("h1", {}, "管理者メニュー"),
    el("label", { class: "card setting" }, el("span", { class: "grow" }, el("b", {}, "決めた人だけ使える"), el("span", { class: "sub" }, data.inviteOnly ? "オン: 下の「利用できる人」と管理者だけが使えます。" : "オフ: PeerLINEのアカウントがある人全員が使えます。未ログインの人も見るだけならできます。")), toggle),
    el("div", { class: "card" }, el("div", { class: "between" }, el("b", {}, "保存容量"), el("span", {}, `${gb(data.storage.used)} / ${gb(data.storage.max)}`)), el("div", { class: "meter" }, bar), el("p", { class: "sub" }, `動画 ${data.videos}本。上限に達すると、新しい投稿を受け付けません。`)),
    el("h2", {}, `通報 (${data.reports.length})`),
    data.reports.length ? data.reports.map((r) => el("div", { class: "card" },
      el("p", {}, el("b", {}, r.reason), ` / 通報した人: @${r.reporter}・${ago(r.createdAt)}`),
      el("p", {}, r.commentId ? `コメント(@${r.commenter}): ${r.comment}` : `動画(@${r.owner}): ${r.caption || "説明なし"}`),
      el("div", { class: "buttons" }, el("a", { class: "ghost small", href: `#/v/${r.videoId}`, onclick: () => (listContext = null) }, "動画を見る"),
        r.commentId && el("button", { type: "button", class: "danger small", onclick: attempt(async () => { await api("DELETE", `/comments/${r.commentId}`); await showAdmin(); }) }, "コメントを削除"),
        el("button", { type: "button", class: "ghost small", onclick: () => act("DELETE", `/admin/reports/${r.id}`) }, "対応済みにする")))) : el("p", { class: "sub" }, "未対応の通報はありません。"),
    data.dmReports.length > 0 && [el("h2", {}, `DMの通報 (${data.dmReports.length})`), el("p", { class: "sub" }, "通報されたメッセージだけが見えます。ほかのやり取りは管理者にも見えません。"), data.dmReports.map((r) => el("div", { class: "card" },
      el("p", {}, el("b", {}, r.reason), ` / 通報した人: @${r.reporter}・${ago(r.createdAt)}`), el("p", { class: "bio" }, `@${r.sender}: ${r.body || "(動画)"}`),
      el("div", { class: "buttons" }, el("a", { class: "ghost small", href: `#/u/${r.sender}` }, "送った人を見る"),
        r.videoId && el("a", { class: "ghost small", href: `#/v/${r.videoId}`, onclick: () => (listContext = null) }, "動画を見る"),
        el("button", { type: "button", class: "ghost small", onclick: () => act("DELETE", `/admin/dm-reports/${r.id}`) }, "対応済みにする"))))],
    el("h2", {}, "利用できる人"), el("p", { class: "sub" }, data.inviteOnly ? "追加された人のPeerLINEに、PeerVIDEOへ移動するボタンが出ます。管理者は追加しなくても使えます。" : "今は全員が使えます。ここで追加した人は、「決めた人だけ使える」をオンに戻した後も使えます。"), form,
    data.users.map((u) => el("div", { class: "row" }, u.joined ? userLink(u, avatar(u)) : avatar(u),
      el("div", { class: "grow" }, nameOf(u), el("p", { class: "sub" }, `@${u.username}・${u.joined ? `残り${u.credits}` : "まだ開いていません"}${u.invited || u.admin ? "" : "・未追加"}`)),
      u.joined && el("button", { type: "button", class: "ghost small", onclick: () => creditSheet(u) }, "クレジット"),
      u.invited ? el("button", { type: "button", class: "danger small", onclick: () => remove(u) }, "外す")
        : !u.admin && el("button", { type: "button", class: "primary small", onclick: () => act("POST", "/admin/access", { username: u.username, allow: true }) }, "追加"))));
}

// ===== 画面の切り替え =====
function setBadge(id, n) {
  $(id).hidden = !n;
  $(id).textContent = n > 99 ? "99+" : n;
}

// DMの未読と、管理者への通報の数を、プロフィールのボタンにまとめて出す
function setMeBadge(counts) {
  Object.assign(state, counts);
  setBadge("me-badge", state.dmUnread + state.reports);
  if ($("dm-badge")) setBadge("dm-badge", state.dmUnread);
}
function drawMe() {
  $("me-icon").replaceChildren(state.me ? avatar(state.me) : icon("user"));
  $("me-label").textContent = state.me ? "プロフィール" : "ログイン";
}

let routed = 0;
async function route() {
  const hash = location.hash;
  const [name = "", arg = ""] = hash.replace(/^#\/?/, "").split("/");
  $("page").hidden = true;
  const tab = { "": "home", v: "home", u: "", me: "me", admin: "me", search: "search", upload: "upload", notices: "notices", dm: "me" }[name] ?? "home";
  for (const a of document.querySelectorAll(".tabs a[data-tab]")) a.dataset.tab === tab ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current");
  if (name !== "" && name !== "v") reel.setActive(false);
  try {
    if (state.guest && ["me", "dm", "notices", "upload", "admin"].includes(name)) {
      showPage(el("div", { class: "empty" }, el("p", {}, { upload: "動画を投稿するには、ログインが必要です。", notices: "お知らせを見るには、ログインが必要です。" }[name] || "PeerLINEのアカウントでログインできます。"),
        el("div", { class: "buttons center" }, el("button", { type: "button", class: "primary", onclick: openLogin }, "ログインする"))));
    } else if (name === "v") await showVideo(arg);
    else if (name === "u" && /^[a-z0-9_-]{3,20}$/.test(arg)) await showUser(arg, hash);
    else if (name === "me") await showUser(state.me.username, hash);
    else if (name === "search") showSearch(decodeURIComponent(arg));
    else if (name === "notices") await showNotices();
    else if (name === "dm") await (/^[a-z0-9_-]{3,20}$/.test(arg) ? showChat(arg, hash) : showThreads());
    else if (name === "upload") await showUpload();
    else if (name === "admin" && state.me.admin) await showAdmin();
    else await showHome();
  } catch (e) {
    if (!(e instanceof ApiError)) console.error(e);
    if (location.hash === hash) showPage(el("p", { class: "empty" }, e instanceof ApiError ? e.message : "ページを表示できませんでした。"), el("a", { class: "ghost", href: "#/" }, "ホームへ"));
  }
}
addEventListener("hashchange", () => { routed++; closeSheet(); route(); });

// ===== 起動 =====
function gate(message, { login = false, retry = false, back = false } = {}) {
  $("app").hidden = true;
  $("gate").hidden = false;
  $("login-form").hidden = !login;
  $("gate-retry").hidden = !retry;
  $("gate-back").hidden = !back;
  $("gate-message").textContent = message;
}
$("gate-retry").addEventListener("click", () => start());
$("gate-back").addEventListener("click", () => {
  $("gate").hidden = true;
  $("app").hidden = false;
  if (reel.active) reel.current?.play();
});
$("login-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const button = e.submitter || $("login-form").querySelector("button");
  button.disabled = true;
  $("gate-message").textContent = "";
  try {
    const res = await fetch("/peerapi/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ username: $("login-id").value, password: $("login-pw").value, code: $("login-code").value }) });
    const data = await res.json().catch(() => ({}));
    if (res.ok) {
      $("login-pw").value = $("login-code").value = "";
      return await start();
    }
    if (data.twoFactor) { $("login-code").hidden = false; $("login-code").focus(); }
    $("gate-message").textContent = data.error || "ログインできませんでした。";
  } catch {
    $("gate-message").textContent = "通信できませんでした。接続を確認してください。";
  } finally { button.disabled = false; }
});

async function start() {
  let d;
  try {
    d = await api("GET", "/me");
  } catch (e) {
    return gate(e.status === 401 ? "" : e.message, { login: e.status === 401, retry: e.status !== 401 });
  }
  if (state.guest && !d.guest) reel.key = ""; // ログインしたら、いいね済みなどが分かるよう読み込み直す
  Object.assign(state, { me: d.me || null, guest: !!d.guest, credit: d.credit, limits: d.limits || {}, reasons: d.reportReasons || [] });
  setBadge("notice-badge", d.unread);
  setMeBadge({ dmUnread: d.dmUnread || 0, reports: d.reports || 0 });
  drawMe();
  $("gate").hidden = true;
  $("app").hidden = false;
  route();
  if (state.me) push.sync().catch((e) => console.warn("push sync failed", e));
}
async function updateBadges() {
  const d = await api("GET", "/me").catch(() => null);
  if (d) { setBadge("notice-badge", d.unread); setMeBadge({ dmUnread: d.dmUnread, reports: d.reports }); }
}
// 開いている間のお知らせの数。見ていないタブでは確認しない
setInterval(() => { if (state.me && !document.hidden) updateBadges(); }, 120000);

for (const i of document.querySelectorAll("i[data-icon]")) i.replaceChildren(icon(i.dataset.icon));
setMuted(false);
start();
