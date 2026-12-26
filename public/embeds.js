"use strict";
// リンク(OGPのカード)、YouTube・Spotifyの再生、トークに送られたHTMLの表示
// トークは新着のたびに作り直されるので、再生やHTMLはトークの外に置いて、表示し続ける

// ===== リンク =====
const URL_RE = /https?:\/\/[\w\-.~:/?#[\]@!$&'()*+,;=%]+/gi;

// 文章の中のURLを探す。文末の句読点や、対になっていない閉じかっこはURLに含めない
function findLinks(text) {
  const links = [];
  for (const match of text.matchAll(URL_RE)) {
    let url = match[0];
    for (;;) {
      const last = url.at(-1);
      const unpaired = (open, close) => last === close && url.split(close).length > url.split(open).length;
      if (/[.,!?;:'*~]/.test(last) || unpaired("(", ")") || unpaired("[", "]")) url = url.slice(0, -1);
      else break;
    }
    if (URL.canParse(url)) links.push({ index: match.index, text: url, href: new URL(url).href });
  }
  return links;
}

function buildLink(link) {
  const a = el("a", "msg-link", link.text);
  a.href = link.href;
  a.target = "_blank";
  a.rel = "noopener noreferrer";
  return a;
}

// サイト内で再生できるリンクなら、埋め込み用の情報を返す
function mediaOf(href) {
  const url = new URL(href);
  const host = url.hostname.replace(/^(www|m|music)\./, "");
  const path = url.pathname.split("/").filter(Boolean);
  if (host === "youtu.be" || host === "youtube.com") {
    const id = host === "youtu.be" ? path[0] : path[0] === "watch" ? url.searchParams.get("v") : ["shorts", "live", "embed"].includes(path[0]) ? path[1] : null;
    if (!/^[\w-]{11}$/.test(id || "")) return null;
    const time = (url.searchParams.get("t") || url.searchParams.get("start") || "").match(/^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s?)?$/);
    const start = time ? Number(time[1] || 0) * 3600 + Number(time[2] || 0) * 60 + Number(time[3] || 0) : 0;
    return { site: "YouTube", kind: path[0] === "shorts" ? "short" : "video", src: `https://www.youtube-nocookie.com/embed/${id}?autoplay=1&playsinline=1&rel=0${start ? `&start=${start}` : ""}` };
  }
  if (url.hostname === "open.spotify.com") {
    if (path[0]?.startsWith("intl-")) path.shift();
    const [type, id] = path;
    if (!["track", "episode", "album", "playlist", "artist", "show"].includes(type) || !/^[A-Za-z0-9]{22}$/.test(id || "")) return null;
    return { site: "Spotify", kind: ["track", "episode"].includes(type) ? "audio" : "list", src: `https://open.spotify.com/embed/${type}/${id}` };
  }
  return null;
}

const previews = new Map(); // URL → 取得済みの情報(なければnull)
const previewJobs = new Map();
const imageProxy = (url) => `${API_BASE}/link-image?url=${enc(url)}`;

function loadPreview(href) {
  let job = previewJobs.get(href);
  if (!job) {
    job = api(`/api/link-preview?url=${enc(href)}`).then(
      (d) => previews.set(href, d.preview),
      () => setTimeout(() => previewJobs.delete(href), 60000) // 失敗したら、しばらくしてからやり直す
    );
    previewJobs.set(href, job);
  }
  return job;
}

// 画面に入ったリンクだけ、情報を取りに行く
const cardObserver = new IntersectionObserver((entries) => {
  for (const { isIntersecting, target } of entries) {
    if (!isIntersecting) continue;
    cardObserver.unobserve(target);
    loadPreview(target.dataset.href).then(() => {
      if (!target.isConnected) return;
      const scroller = target.closest(".message-history, .viewer-list");
      const stick = scroller && scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 80;
      fillCard(target);
      if (stick) scroller.scrollTop = scroller.scrollHeight;
    });
  }
});

function fillCard(box) {
  const { href } = box.dataset;
  const media = mediaOf(href);
  const info = previews.get(href);
  box.replaceChildren();
  if (!info && !media) return;
  const card = el(media ? "button" : "a", "link-card");
  if (media) {
    card.type = "button";
    card.setAttribute("aria-label", `${media.site}を再生: ${info?.title || href}`);
    card.addEventListener("click", () => openEmbed(media, info?.title || media.site));
  } else {
    card.href = href;
    card.target = "_blank";
    card.rel = "noopener noreferrer";
  }
  if (info?.image || media) {
    const picture = el("span", "link-picture");
    if (info?.image) {
      const img = el("img");
      img.src = imageProxy(info.image);
      img.alt = "";
      img.draggable = false;
      img.addEventListener("error", () => (media ? img : picture).remove());
      picture.appendChild(img);
    }
    if (media) picture.appendChild(el("span", "video-play"));
    card.appendChild(picture);
  }
  const text = el("span", "link-text");
  text.appendChild(el("span", "link-site", info?.site || media.site));
  text.appendChild(el("span", "link-title", info?.title || "再生する"));
  if (info?.description) text.appendChild(el("span", "link-description", info.description));
  card.appendChild(text);
  box.appendChild(card);
}

// メッセージの下に付けるカード(3件まで)
function buildLinkCards(text) {
  const cards = el("div", "link-cards");
  for (const href of [...new Set(findLinks(text).map((link) => link.href))].slice(0, 3)) {
    const box = el("div", "link-card-box");
    box.dataset.href = href;
    fillCard(box);
    if (!previews.has(href)) cardObserver.observe(box);
    cards.appendChild(box);
  }
  return cards;
}

// ===== つかんで動かす =====
function makeDraggable(target, handle) {
  let from = null;
  let moved = false;
  const place = (x, y) => {
    target.style.left = `${Math.max(0, Math.min(x, innerWidth - target.offsetWidth))}px`;
    target.style.top = `${Math.max(0, Math.min(y, innerHeight - target.offsetHeight))}px`;
    target.style.right = target.style.bottom = "auto";
  };
  handle.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    const r = target.getBoundingClientRect();
    from = { x: e.clientX, y: e.clientY, left: r.left, top: r.top };
    moved = false;
    e.target.setPointerCapture(e.pointerId); // iframeの上を通っても動かし続ける
  });
  handle.addEventListener("pointermove", (e) => {
    if (!from) return;
    if (!moved && Math.hypot(e.clientX - from.x, e.clientY - from.y) < 6) return;
    moved = true;
    place(from.left + e.clientX - from.x, from.top + e.clientY - from.y);
  });
  for (const type of ["pointerup", "pointercancel"]) handle.addEventListener(type, () => (from = null));
  // 動かした後に指を離しても、ボタンを押したことにしない
  handle.addEventListener("click", (e) => {
    if (!moved) return;
    moved = false;
    e.preventDefault();
    e.stopPropagation();
  }, true);
  window.addEventListener("resize", () => {
    if (target.style.left && target.offsetWidth) place(target.offsetLeft, target.offsetTop);
  });
}

// ===== YouTube・Spotify =====
const embedPlayer = $("embed-player");
makeDraggable(embedPlayer, $("embed-head"));

function openEmbed(media, title) {
  audioPlayer.pause();
  $("embed-title").textContent = title;
  const frame = el("iframe");
  frame.title = `${media.site}: ${title}`;
  frame.allow = "autoplay; encrypted-media; fullscreen; picture-in-picture; clipboard-write";
  frame.allowFullscreen = true;
  frame.referrerPolicy = "strict-origin-when-cross-origin"; // YouTubeは、参照元がないと再生を断る
  frame.src = media.src;
  embedPlayer.dataset.kind = media.kind;
  $("embed-frame").replaceChildren(frame);
  embedPlayer.classList.remove("hidden");
}

function closeEmbed() {
  $("embed-frame").replaceChildren();
  embedPlayer.classList.add("hidden");
}
$("embed-close").addEventListener("click", closeEmbed);

// ===== 送られたHTML =====
// サーバーがsandboxを付けて返すので、ページの中のスクリプトはPeerLINEのログイン情報や画面に触れない
const PAGE_SANDBOX = "allow-scripts allow-forms allow-modals allow-popups allow-popups-to-escape-sandbox allow-downloads allow-pointer-lock";
const MAX_PAGES = 5;
const pages = new Map(); // ファイルのID → 開いているページ
const pageDock = $("page-dock");
makeDraggable(pageDock, pageDock);

function setPageIcon(target, icon) {
  target.replaceChildren();
  const src = icon.startsWith("data:image/") && icon.length < 500000 ? icon : /^https?:/.test(icon) && !icon.startsWith(location.origin) ? imageProxy(icon) : null;
  if (!src) return target.append("🌐");
  const img = el("img");
  img.src = src;
  img.alt = "";
  img.draggable = false;
  img.addEventListener("error", () => target.replaceChildren("🌐"));
  target.appendChild(img);
}

function openPage(file) {
  if (pages.has(file.id)) return showPage(file.id);
  if (pages.size >= MAX_PAGES) return alert(`同時に開けるのは${MAX_PAGES}つまでです。どれかを閉じてから開いてください。`);
  const win = el("div", "modal-overlay page-window");
  const box = el("div", "page-box");
  box.setAttribute("role", "dialog");
  box.setAttribute("aria-label", file.name);
  const head = el("div", "page-head");
  const icon = el("span", "page-icon");
  const title = el("div", "page-title", file.name);
  const minimize = el("button", "audio-close", "−");
  const close = el("button", "audio-close", "×");
  for (const [button, label] of [[minimize, "最小化"], [close, "閉じる"]]) {
    button.type = "button";
    button.title = label;
    button.setAttribute("aria-label", label);
  }
  head.append(icon, title, minimize, close);
  const frame = el("iframe");
  frame.setAttribute("sandbox", PAGE_SANDBOX);
  frame.allow = "autoplay; fullscreen; gamepad";
  frame.title = file.name;
  frame.src = `${API_BASE}/files/${enc(file.id)}?view=1`;
  box.append(head, el("div", "page-warning", "送った人が作ったページです。パスワードなどは入力しないでください。"), frame);
  win.appendChild(box);

  const bubble = el("button", "page-bubble hidden");
  bubble.type = "button";
  const page = { file, win, frame, icon, title, bubble, iconUrl: null };
  pages.set(file.id, page);
  updatePageInfo(page, "", "");
  minimize.addEventListener("click", () => minimizePage(page));
  close.addEventListener("click", () => closePage(page));
  win.addEventListener("mousedown", (e) => {
    if (e.target === win) minimizePage(page);
  });
  bubble.addEventListener("click", () => showPage(file.id));
  document.body.appendChild(win);
  pageDock.appendChild(bubble);
  showPage(file.id);
}

function updatePageInfo(page, title, icon) {
  const name = title.trim().slice(0, 200) || page.file.name;
  page.title.textContent = name;
  page.bubble.title = `${name} を開く`;
  page.bubble.setAttribute("aria-label", `${name} を開く`);
  if (page.iconUrl === icon) return;
  page.iconUrl = icon;
  setPageIcon(page.icon, icon);
  setPageIcon(page.bubble, icon);
}

const updatePageState = () => document.body.classList.toggle("page-open", [...pages.values()].some((p) => !p.win.classList.contains("minimized")));

function showPage(id) {
  minimizePages();
  const page = pages.get(id);
  page.win.classList.remove("minimized");
  page.bubble.classList.add("hidden");
  updatePageState();
  page.frame.focus();
}

// 見えなくするだけで、ページは動かしたまま残す
function minimizePage(page) {
  if (page.win.classList.contains("minimized")) return;
  page.win.classList.add("minimized");
  page.bubble.classList.remove("hidden");
  if (page.win.contains(document.activeElement)) document.activeElement.blur();
  updatePageState();
  onBecameVisible();
}
function minimizePages() {
  for (const page of pages.values()) minimizePage(page);
}

function closePage(page) {
  page.win.remove();
  page.bubble.remove();
  pages.delete(page.file.id);
  updatePageState();
  onBecameVisible();
}

function closeEmbeds() {
  closeEmbed();
  for (const page of [...pages.values()]) closePage(page);
}

// ページから届く題名とファビコン(中身は信用せず、文字と画像としてだけ使う)
window.addEventListener("message", (e) => {
  const info = e.data?.peerlinePage;
  if (!info || typeof info.title !== "string" || typeof info.icon !== "string") return;
  const page = [...pages.values()].find((p) => p.frame.contentWindow === e.source);
  if (page) updatePageInfo(page, info.title, info.icon);
});
