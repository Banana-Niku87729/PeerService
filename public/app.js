"use strict";

const $ = (id) => document.getElementById(id);
const IMAGE_TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp"];
const VIDEO_TYPES = ["video/mp4", "video/quicktime", "video/x-m4v", "video/3gpp", "video/webm", "video/x-matroska", "video/ogg"];
const AUDIO_TYPES = ["audio/mpeg", "audio/flac", "audio/wav", "audio/mp4", "audio/aac", "audio/ogg", "audio/webm"];
const API_BASE = "/peerapi";
const APP_ASSET_BASE = new URL(".", document.currentScript?.src || location.href);
const VAPID_PUBLIC_KEY = "BJiZEEy-L6CgxcJ6OCTXh4sdrPnD-OoqI-9ICAKsaWfHRqYGAVTFxeXPnEfLRNQr160-lAE1es0QhMO0KmRvyoc";
const TWEMOJI_OPTIONS = {
  base: "https://cdn.jsdelivr.net/gh/jdecked/twemoji@17.0.3/assets/",
  folder: "svg",
  ext: ".svg",
};

function parseTwemoji(root) {
  if (window.twemoji && root?.nodeType === Node.ELEMENT_NODE) window.twemoji.parse(root, TWEMOJI_OPTIONS);
}

const emojiObserver = new MutationObserver((records) => {
  const targets = new Set();
  for (const record of records) {
    if (record.type === "characterData" && record.target.parentElement) targets.add(record.target.parentElement);
    for (const node of record.addedNodes) {
      if (node.nodeType === Node.ELEMENT_NODE) targets.add(node);
      else if (node.parentElement) targets.add(node.parentElement);
    }
  }
  for (const target of targets) parseTwemoji(target);
});
emojiObserver.observe(document.body, { childList: true, subtree: true, characterData: true });
parseTwemoji(document.body);

const sounds = {
  notification: new Audio(new URL("peer_notification.wav", APP_ASSET_BASE).href),
  receive: new Audio(new URL("peer_receive.wav", APP_ASSET_BASE).href),
  send: new Audio(new URL("peer_send.wav", APP_ASSET_BASE).href),
};

for (const audio of Object.values(sounds)) audio.preload = "auto";

// 設定でオフにした音は鳴らさない。"notification"(別のトークの新着など)は受信音に含める
function soundEnabled(name) {
  try {
    return localStorage.getItem(`peerline-sound-${name === "send" ? "send" : "receive"}`) !== "off";
  } catch {
    return true;
  }
}

function playSound(name) {
  if (!soundEnabled(name)) return;
  const audio = sounds[name];
  if (!audio) return;
  audio.pause();
  audio.currentTime = 0;
  audio.play().catch(() => {}); // 再生が許可されていない場合は無視する
}

// ブラウザの自動再生制限を避けるため、最初の操作で音声を無音再生して許可を得る
async function unlockSounds() {
  document.removeEventListener("pointerdown", unlockSounds);
  document.removeEventListener("keydown", unlockSounds);
  const attempts = Object.values(sounds).map((audio) => {
    audio.volume = 0;
    return audio.play().then(() => {
      audio.pause();
      audio.currentTime = 0;
      audio.volume = 1;
    }).catch(() => {
      audio.volume = 1;
    });
  });
  await Promise.all(attempts);
}

document.addEventListener("pointerdown", unlockSounds, { once: true });
document.addEventListener("keydown", unlockSounds, { once: true });

// Windowsアプリ(desktop/)の中で動いているとき。通知・未読数・テーマは、アプリに任せる
const desktopShell = window.chrome?.webview || null;
const tellShell = (message) => desktopShell?.postMessage(message);
desktopShell?.addEventListener("message", (event) => {
  if (event.data?.t === "openRoom" && typeof event.data.roomId === "string") openRoom(event.data.roomId);
});

const state = {
  me: null, // { username, name, avatar }
  users: {}, // username(ID) -> アイコンのURL(nullなら初期アイコン)
  names: {}, // username(ID) -> 表示名
  presence: {}, // username -> { online, lastSeen }
  rooms: new Map(), // id -> room
  msgs: new Map(), // roomId -> message[]
  hasMore: new Map(), // roomId -> bool
  loadingOlder: new Set(), // 過去のメッセージを読み込み中のルームID
  olderFailed: new Set(), // 過去のメッセージの読み込みに失敗したルームID
  active: null,
  mutedRooms: new Set(), // 通知をミュートしているルームID
  pinnedRooms: new Set(), // ピン留めしているルームID
  verified: new Set(), // 認証マークを表示するユーザー名(管理者)
  xmasBadge: new Set(), // クリスマス限定バッジ2026を表示するユーザー名
  limits: { maxFile: 5 * 1024 * 1024, imageLimit: 5 * 1024 * 1024, plainFile: 5 * 1024 * 1024, linkedFile: 50 * 1024 * 1024, maxImage: 10 * 1024 * 1024 },
  eugenol: new Set(), // Eugenolの連携バッジを表示する人
  blocks: [], // 自分がブロックしているユーザー名
  ws: null,
  wsRetry: 0,
  wsOpenedOnce: false,
  pingTimer: null,
  sending: false,
  editing: null, // 編集中のメッセージ
  replying: null, // 返信先のメッセージ
  callPolicy: null, // 通話できる時間帯の設定(サーバーから届く)
  bot: null, // 公式Bot(PeerLINE)のID。返信・ブロックはできない
};

// ===== API =====
async function api(path, { method = "GET", json, form } = {}) {
  const opt = { method, headers: {}, credentials: "same-origin" };
  if (json !== undefined) {
    opt.headers["Content-Type"] = "application/json";
    opt.body = JSON.stringify(json);
  }
  if (form) opt.body = form;
  if (state.me) opt.headers["X-Account"] = state.me.username;
  const res = await fetch(API_BASE + path.slice("/api".length), opt);
  let data = null;
  try {
    data = await res.json();
  } catch {}
  // 別の画面でアカウントが切り替わっていたら、表示を作り直す
  if (res.status === 409 && data?.switched) location.reload();
  if (res.status === 401 && state.me) handleLoggedOut("セッションの有効期限が切れました。もう一度ログインしてください。");
  // アカウントが停止されたら、理由と期間を添えてログイン画面に戻す
  if (res.status === 403 && data?.suspended && state.me) handleLoggedOut(data.error);
  // デプロイ直後は、画面が新しくてもサーバーの一部が古いままのことがあり、新しいAPIが "not found" になる
  // (「メッセージが削除済み」などの404と区別するため、503として扱う)
  if (res.status === 404 && data?.error === "not found") {
    throw Object.assign(new Error("サーバーを更新中です。少し待ってからもう一度お試しください。"), { status: 503 });
  }
  if (!res.ok) throw Object.assign(new Error((data && data.error) || `エラーが発生しました (${res.status})`), { status: res.status, twoFactor: !!data?.twoFactor });
  return data;
}

const enc = encodeURIComponent;

// ===== 小さなヘルパー =====
function el(tag, className, text) {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text !== undefined) e.textContent = text;
  return e;
}

// 表示名。username はログインに使うIDで、内部ではすべてIDで区別する
const displayName = (name) => state.names[name] || name;
// 名前を変えている人は、IDも添える
const nameWithId = (name) => (displayName(name) === name ? name : `${displayName(name)} (@${name})`);
const matchesUser = (name, query) => name.includes(query) || displayName(name).toLowerCase().includes(query);

// 表示名を出し、後ろにバッジ(管理者の認証マーク・Eugenolの連携バッジ)を付ける
function setName(target, name, suffix = "", text = displayName(name)) {
  target.textContent = text + suffix;
  if (name === state.bot) addBadge(target, "peerline.png", "PeerLINE公式");
  if (state.verified.has(name)) addBadge(target, "verify.svg", "認証済み");
  if (state.eugenol.has(name)) addBadge(target, "eugenol.png", "Eugenol連携済み");
  return target;
}

function addBadge(target, file, label) {
  const badge = el("img", "verified-badge");
  badge.src = new URL(file, APP_ASSET_BASE).href;
  badge.alt = label;
  badge.title = label;
  target.appendChild(badge);
}

// 友だちリストやプロフィールなど、トーク画面の外で使う。記念のバッジも付ける
function setListName(target, name, suffix) {
  setName(target, name, suffix);
  if (state.xmasBadge.has(name)) addBadge(target, "badge-xmas2026.svg", "クリスマス限定バッジ2026");
  return target;
}

function renderMyName() {
  setListName($("current-user"), state.me.username);
  setListName($("settings-name"), state.me.username);
}

function setAvatar(target, name, url, isGroup = false) {
  target.textContent = "";
  if (url) {
    const img = document.createElement("img");
    img.src = url;
    img.alt = "";
    target.appendChild(img);
  } else {
    target.textContent = isGroup ? "👥" : name ? [...displayName(name)][0].toUpperCase() : "?";
  }
}

function formatSize(n) {
  if (n < 1024) return `${n}B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)}KB`;
  return `${Number((n / 1024 / 1024).toFixed(1))}MB`;
}

const timeFmt = new Intl.DateTimeFormat("ja-JP", { hour: "2-digit", minute: "2-digit" });
const dateFmt = new Intl.DateTimeFormat("ja-JP", { year: "numeric", month: "long", day: "numeric", weekday: "short" });

const lastSeenFmt = new Intl.DateTimeFormat("ja-JP", { month: "long", day: "numeric", hour: "2-digit", minute: "2-digit" });
const lastSeenYearFmt = new Intl.DateTimeFormat("ja-JP", { year: "numeric", month: "long", day: "numeric", hour: "2-digit", minute: "2-digit" });

// ===== オンライン状態 =====
function isOnline(name) {
  return name === state.me?.username || !!state.presence[name]?.online;
}

function lastSeenText(name) {
  const ts = state.presence[name]?.lastSeen;
  if (!ts) return "最終オンライン: 記録なし";
  const d = new Date(ts);
  const now = new Date();
  const min = Math.floor((now - d) / 60000);
  let text;
  if (min < 1) text = "たった今";
  else if (min < 60) text = `${min}分前`;
  else if (d.toDateString() === now.toDateString()) text = `今日 ${timeFmt.format(d)}`;
  else text = (d.getFullYear() === now.getFullYear() ? lastSeenFmt : lastSeenYearFmt).format(d);
  return `最終オンライン: ${text}`;
}

const isBot = (name) => !!state.bot && name === state.bot;
const presenceText = (name) => (isBot(name) ? "公式アカウント" : isOnline(name) ? "オンライン" : lastSeenText(name));

function updateDot(dot, name) {
  const online = isOnline(name);
  dot.classList.toggle("online", online);
  dot.title = online ? "オンライン" : "オフライン";
}

// 状態の丸を重ねたアバター
function avatarWithDot(name) {
  const wrap = el("span", "avatar-wrap");
  const avatar = el("span", "avatar-circle");
  setAvatar(avatar, name, state.users[name]);
  const dot = el("span", "presence-dot");
  updateDot(dot, name);
  wrap.append(avatar, dot);
  return wrap;
}

function refreshPresenceUI() {
  if (!state.me) return;
  for (const dot of document.querySelectorAll("#room-list .presence-dot")) updateDot(dot, dot.dataset.user);
  if (state.active) renderRoomHeader();
  renderMembersModal();
  renderReadersModal();
  renderUserModal();
}
setInterval(refreshPresenceUI, 60000); // 「○分前」の表示を進める

function roomTitle(r) {
  if (r.kind === "group") return r.name;
  return r.members.find((m) => m !== state.me.username) || r.members[0];
}

function roomAvatarInfo(r) {
  if (r.kind === "group") return { name: r.name, url: r.icon, isGroup: true };
  const other = roomTitle(r);
  return { name: other, url: state.users[other] || null, isGroup: false };
}

function readImage(file) {
  return new Promise((resolve, reject) => {
    const fail = () => reject(new Error("画像を読み込めませんでした。"));
    const reader = new FileReader();
    reader.onerror = fail;
    reader.onload = () => {
      const img = new Image();
      img.onerror = fail;
      img.onload = () => resolve(img);
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

// アイコン用に中央を正方形に切り抜く。元の画像が小さいときは引き伸ばさない
async function makeIcon(file) {
  const img = await readImage(file);
  const min = Math.min(img.width, img.height);
  const size = Math.min(512, min);
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext("2d");
  ctx.imageSmoothingQuality = "high";
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, size, size);
  ctx.drawImage(img, (img.width - min) / 2, (img.height - min) / 2, min, min, 0, 0, size, size);
  return canvas;
}

function canvasToBlob(canvas, type, quality) {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("画像を変換できませんでした。"))), type, quality);
  });
}

// ===== 画面切り替え =====
function showAuth(message = "") {
  $("app").classList.add("hidden");
  $("auth-screen").classList.remove("hidden");
  $("auth-message").textContent = message;
  $("auth-message").className = "error";
}

function showApp() {
  $("auth-screen").classList.add("hidden");
  $("app").classList.remove("hidden");
}

function handleLoggedOut(message) {
  tellShell({ t: "unread", count: 0 });
  state.me = null;
  state.active = null;
  state.rooms.clear();
  state.msgs.clear();
  for (const modal of document.querySelectorAll(".modal-overlay")) modal.classList.add("hidden");
  clearTwoFactorUI();
  endCall("logout", false);
  closeAudio();
  closeEmbeds();
  closeMessageMenu();
  cancelEdit();
  cancelReply();
  closePlusMenu();
  if (state.ws) state.ws.close();
  clearInterval(state.pingTimer);
  clearTimeout(standingTimer);
  showAuth(message);
  renderSavedAccounts();
}

// ===== 認証 =====
async function submitAuth(kind) {
  const username = $("username-input").value.trim();
  const password = $("password-input").value;
  const msg = $("auth-message");
  const code = kind === "login" ? $("totp-input").value.trim() : "";
  const invite = kind === "register" ? $("invite-input").value.trim() : "";
  msg.className = "error";
  if (!username || !password) {
    msg.textContent = "IDとパスワードを入力してください。";
    return;
  }
  msg.textContent = kind === "register" ? "登録中..." : "ログイン中...";
  try {
    await api(kind === "register" ? "/api/register" : "/api/login", { method: "POST", json: { username, password, code, invite, keep: isPWA() } });
    setAddingAccount(false);
    $("password-input").value = "";
    $("invite-input").value = "";
    $("invite-field").classList.add("hidden");
    resetTotpInput();
    await startApp();
  } catch (e) {
    msg.textContent = e.message;
    if (kind === "register" && !$("invite-input").value.trim()) $("invite-input").focus();
    if (e.twoFactor) {
      $("totp-field").classList.remove("hidden");
      $("totp-input").value = "";
      $("totp-input").focus();
      // コードの入力を求められただけなら、エラーの色にしない
      if (!code) msg.className = "note";
    }
  }
}

function resetTotpInput() {
  $("totp-input").value = "";
  $("totp-field").classList.add("hidden");
}
$("username-input").addEventListener("input", resetTotpInput);

$("auth-form").addEventListener("submit", (e) => {
  e.preventDefault();
  submitAuth("login");
});
$("register-btn").addEventListener("click", () => {
  $("password-input").autocomplete = "new-password";
  // 1回目は招待コードの欄を出し、2回目で登録する
  if ($("invite-field").classList.contains("hidden")) {
    $("invite-field").classList.remove("hidden");
    $("auth-message").className = "note";
    $("auth-message").textContent = "ID・パスワード・招待コードを入力して、もう一度「新規登録」を押してください。";
    $($("username-input").value.trim() && $("password-input").value ? "invite-input" : "username-input").focus();
    return;
  }
  submitAuth("register");
});
// 招待コードの欄でEnterを押したときは、ログインではなく登録する
$("invite-input").addEventListener("keydown", (e) => {
  if (e.key !== "Enter" || e.isComposing) return;
  e.preventDefault();
  submitAuth("register");
});

$("logout-btn").addEventListener("click", async () => {
  // ログアウトしたアカウントの通知が、この端末に届かないようにする
  try {
    const registration = await navigator.serviceWorker?.getRegistration(APP_ASSET_BASE.pathname);
    const subscription = await registration?.pushManager?.getSubscription();
    if (subscription) await api("/api/push/subscribe", { method: "DELETE", json: { endpoint: subscription.endpoint } });
  } catch {}
  try {
    await api("/api/logout", { method: "POST" });
  } catch {}
  location.reload();
});

// ===== アカウントの切り替え(PWAだけ) =====
// ホーム画面やアプリとして開いているか
function isPWA() {
  return navigator.standalone === true || !!desktopShell ||
    ["standalone", "minimal-ui", "window-controls-overlay"].some((mode) => matchMedia(`(display-mode: ${mode})`).matches);
}

const ADDING_KEY = "peerline-add-account";
function addingAccount() {
  try { return !!sessionStorage.getItem(ADDING_KEY); } catch { return false; }
}
function setAddingAccount(on) {
  try {
    if (on) sessionStorage.setItem(ADDING_KEY, "1");
    else sessionStorage.removeItem(ADDING_KEY);
  } catch {}
  if (!on) $("add-account-cancel").classList.add("hidden");
}

async function switchAccount(username, errorTarget) {
  if (call.phase !== "idle" && !confirm("通話を終了して、アカウントを切り替えますか？")) return;
  errorTarget.textContent = "";
  try {
    endCall("hangup");
    await api("/api/accounts/switch", { method: "POST", json: { username } });
    setAddingAccount(false);
    location.reload();
  } catch (e) {
    errorTarget.textContent = e instanceof TypeError ? "切り替えられませんでした。ネットワーク接続を確認してください。" : e.message;
  }
}

function accountRow(account, errorTarget) {
  const btn = el("button", "user-row" + (account.current ? " selected" : ""));
  btn.type = "button";
  const avatar = el("span", "avatar-circle");
  state.names[account.username] = account.name;
  setAvatar(avatar, account.username, account.avatar);
  const info = el("span", "user-row-info");
  info.append(el("span", "user-row-name", account.name), el("span", "user-row-status", `@${account.username}${account.current ? " ・ 使用中" : ""}`));
  btn.append(avatar, info);
  btn.disabled = account.current;
  btn.addEventListener("click", () => switchAccount(account.username, errorTarget));
  return btn;
}

// ログイン画面に、保存したアカウントを並べる
async function renderSavedAccounts(show = true) {
  const box = $("saved-accounts");
  box.replaceChildren();
  if (!isPWA() || !show) return;
  try {
    const { accounts } = await api("/api/accounts");
    if (!accounts.length) return;
    box.appendChild(el("p", "note", "保存したアカウント"));
    for (const account of accounts) box.appendChild(accountRow({ ...account, current: false }, $("auth-message")));
  } catch {}
}

async function openAccountModal() {
  $("account-error").textContent = "";
  $("account-list").replaceChildren(el("li", "note", "読み込み中..."));
  $("account-add").disabled = true;
  $("account-modal").classList.remove("hidden");
  try {
    const { accounts, max } = await api("/api/accounts");
    $("account-list").replaceChildren(...accounts.map((account) => {
      const li = el("li", "account-item");
      li.appendChild(accountRow(account, $("account-error")));
      if (!account.current) {
        const remove = el("button", "header-btn danger-btn", "削除");
        remove.type = "button";
        remove.addEventListener("click", async () => {
          if (!confirm(`「${account.name} (@${account.username})」を、この端末の一覧から削除しますか？\nアカウント自体は消えません。`)) return;
          try {
            await api("/api/accounts/remove", { method: "POST", json: { username: account.username } });
            openAccountModal();
          } catch (e) {
            $("account-error").textContent = e.message;
          }
        });
        li.appendChild(remove);
      }
      return li;
    }));
    $("account-add").disabled = accounts.length >= max;
  } catch (e) {
    $("account-list").replaceChildren();
    $("account-error").textContent = e.message;
  }
}
$("account-nav-btn").addEventListener("click", openAccountModal);
$("account-settings-btn").addEventListener("click", openAccountModal);
$("account-close").addEventListener("click", () => $("account-modal").classList.add("hidden"));
$("account-add").addEventListener("click", () => {
  if (call.phase !== "idle" && !confirm("通話を終了して、アカウントを追加しますか？")) return;
  endCall("hangup");
  setAddingAccount(true);
  location.reload();
});
$("add-account-cancel").addEventListener("click", () => {
  setAddingAccount(false);
  location.reload();
});

// ===== 起動・同期 =====
async function loadBootstrap() {
  const d = await api("/api/bootstrap");
  state.me = d.me;
  checkPeerVideo();
  applyAppearance(); // 使える季節テーマが届いたので反映する(extras.js)
  state.bot = d.bot || null;
  state.callPolicy = d.callPolicy || null;
  // 退出した人の名前とアイコン(メッセージと一緒に届く)は残しておく
  Object.assign(state.users, d.users);
  const namesChanged = Object.entries(d.names || {}).some(([id, name]) => displayName(id) !== name);
  Object.assign(state.names, d.names);
  state.presence = d.presence || {};
  Object.assign(state.limits, d.limits);
  state.rooms = new Map(d.rooms.map((r) => [r.id, r]));
  state.mutedRooms = new Set(d.mutedRooms || []);
  state.pinnedRooms = new Set(d.pinnedRooms || []);
  const badgesOf = () => JSON.stringify([[...state.verified], [...state.eugenol]]);
  const badgesBefore = badgesOf();
  state.verified = new Set(d.verified || []);
  state.eugenol = new Set(d.eugenol || []);
  state.xmasBadge = new Set(d.xmasBadge || []); // トーク画面には出さないので、メッセージの描き直しは不要
  const badgesChanged = badgesOf() !== badgesBefore;
  const blocksChanged = JSON.stringify(state.blocks) !== JSON.stringify(d.blocks);
  state.blocks = d.blocks;
  renderMyName();
  $("settings-id").textContent = `@${state.me.username}`;
  if (d.version) $("app-version").textContent = `v${d.version.name}${d.version.deployedAt ? `（${new Date(d.version.deployedAt).toLocaleDateString("ja-JP")} 更新）` : ""}`;
  $("deny-view").checked = !!state.me.denyView;
  renderAdminSection();
  renderXmasBadgeSection();
  renderEugenolSection();
  renderStarSection();
  renderInviteSection();
  renderStandingSection();
  renderStandingNotice();
  renderRecoveryAlert();
  $("pw-username").value = state.me.username;
  $("my-id").textContent = state.me.username;
  updateMyAvatarUI();
  renderBlockList();
  renderRoomList();
  updateTitle();
  if (blocksChanged) {
    // ブロック状態が変わったらキャッシュを捨てて取り直す(グループ内の表示が変わるため)
    state.msgs.clear();
    state.hasMore.clear();
  }
  if (state.active) {
    if (state.rooms.has(state.active)) {
      renderRoomHeader();
      updateReadMarks();
      if (blocksChanged) await loadMessages(state.active).catch(() => {});
      else if (badgesChanged || namesChanged) renderMessages("keep");
    } else closeRoom();
  }
  renderMembersModal();
  renderUserModal();
}

async function startApp() {
  await loadBootstrap();
  showApp();
  updateNotifyButtonUI();
  connectWS();
  syncPushSubscription();
  openPendingPushRoom();
  showPrivacyNotice();
  openPendingRecoveries();
  finishEugenolLink();
}

async function resync() {
  // 切断中に届いたメッセージを取りこぼさないよう、キャッシュを捨てて取り直す
  state.msgs.clear();
  state.hasMore.clear();
  await loadBootstrap();
  if (state.active && state.rooms.has(state.active)) {
    await loadMessages(state.active);
    if (isViewing()) markRead(state.active);
  }
}

// ===== WebSocket(リアルタイム受信) =====
function setStatus(online) {
  const badge = $("status-badge");
  badge.textContent = online ? "オンライン" : "再接続中...";
  badge.classList.toggle("offline", !online);
}

function connectWS() {
  if (!state.me) return;
  const proto = location.protocol === "https:" ? "wss" : "ws";
  const ws = new WebSocket(`${proto}://${location.host}${API_BASE}/ws`);
  state.ws = ws;
  let opened = false;

  ws.onopen = () => {
    opened = true;
    state.wsRetry = 0;
    setStatus(true);
    if (state.wsOpenedOnce) resync().catch(() => {});
    state.wsOpenedOnce = true;
    clearInterval(state.pingTimer);
    state.pingTimer = setInterval(() => {
      if (ws.readyState === WebSocket.OPEN) ws.send("ping");
    }, 25000);
  };

  ws.onmessage = (ev) => {
    if (ev.data === "pong") return;
    let d;
    try {
      d = JSON.parse(ev.data);
    } catch {
      return;
    }
    handleEvent(d);
  };

  ws.onclose = async () => {
    clearInterval(state.pingTimer);
    if (!state.me || state.ws !== ws) return;
    setStatus(false);
    if (!opened) {
      // 接続できない理由がセッション切れの場合に備えて確認(401ならログイン画面へ)
      try {
        await api("/api/bootstrap");
      } catch {}
      if (!state.me) return;
    }
    const delay = Math.min(30000, 1000 * 2 ** state.wsRetry++);
    setTimeout(connectWS, delay);
  };
}

window.addEventListener("online", () => {
  if (state.me && (!state.ws || state.ws.readyState === WebSocket.CLOSED)) connectWS();
});

function handleEvent(d) {
  if (d.t === "message") addMessage(d.message);
  else if (d.t === "rooms") loadBootstrap().catch(() => {});
  else if (d.t === "read") applyRead(d);
  else if (d.t === "delete") removeMessage(d.roomId, d.id);
  else if (d.t === "edit") applyEdit(d);
  else if (d.t === "reaction") applyReaction(d);
  else if (d.t === "stickers") applyStickerChange(d);
  else if (d.t === "recovery") onRecoveryRequest();
  else if (d.t === "call") onCallEvent(d);
  else if (d.t === "callflag") onCallFlag();
  else if (d.t === "callpolicy") {
    state.callPolicy = d.policy;
    if (state.active) renderRoomHeader();
  }
  else if (d.t === "suspended") handleLoggedOut(d.error);
  else if (d.t === "renamed") applyRenamed(d);
  else if (d.t === "presence") {
    Object.assign(state.presence, d.users);
    refreshPresenceUI();
  }
  else if (d.t === "user") {
    state.users[d.username] = d.avatar;
    if (d.name) state.names[d.username] = d.name;
    if (d.username === state.me.username) {
      state.me.avatar = d.avatar;
      if (d.name) state.me.name = d.name;
      renderMyName();
    }
    updateMyAvatarUI();
    renderRoomList();
    renderMembersModal();
    renderReadersModal();
    renderUserModal();
    renderBlockList();
    updateReplyBar();
    if (state.active) {
      renderRoomHeader();
      renderMessages("keep");
    }
  }
}

// 誰かのIDが変わった。メッセージや個人トークはIDで管理しているので、取り直す
async function applyRenamed({ from, to }) {
  const active = state.active;
  if (active?.startsWith("dm:") && active.slice(3).split(":").includes(from)) {
    cancelEdit();
    cancelReply();
    state.active = "dm:" + active.slice(3).split(":").map((u) => (u === from ? to : u)).sort().join(":");
  }
  await resync().catch(() => {});
}

// ===== 通知 =====
const notifyBtn = $("enable-notify-btn");

function updateNotifyButtonUI() {
  if (desktopShell) return notifyBtn.classList.add("hidden");
  notifyBtn.classList.remove("notify-on", "notify-off", "notify-blocked");
  if (!("Notification" in window) || !("serviceWorker" in navigator) || !("PushManager" in window) || !window.isSecureContext) {
    notifyBtn.textContent = "通知非対応";
    notifyBtn.disabled = true;
  } else if (Notification.permission === "granted") {
    notifyBtn.textContent = "🔔 通知ON";
    notifyBtn.classList.add("notify-on");
  } else if (Notification.permission === "denied") {
    notifyBtn.textContent = "🔕 ブロック中";
    notifyBtn.classList.add("notify-blocked");
  } else {
    notifyBtn.textContent = "🔔 通知を許可";
    notifyBtn.classList.add("notify-off");
  }
}

notifyBtn.addEventListener("click", async () => {
  if (!("Notification" in window)) return;
  if (!("serviceWorker" in navigator) || !("PushManager" in window) || !window.isSecureContext) {
    alert("このブラウザでは、サイトを閉じている間の通知に対応していません。HTTPS 対応ブラウザでお試しください。");
    return;
  }
  const permission = await Notification.requestPermission();
  updateNotifyButtonUI();
  if (permission === "granted") {
    try {
      const registration = await subscribeForPush();
      await registration.showNotification("PeerLINE", {
        body: "サイトを閉じている間も新着を通知します。",
        icon: new URL("peerline.png", APP_ASSET_BASE).href,
        tag: "peerline-system",
      });
    } catch (e) {
      console.error("push subscription failed", e);
      alert("通知を有効にできませんでした。通信状態を確認して、もう一度お試しください。");
    }
  } else if (permission === "denied") {
    alert("ブラウザの設定で通知がブロックされています。URLバー左のアイコンから通知を「許可」に変更してください。");
  }
});

function decodeVapidKey(value) {
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(base64 + "=".repeat((4 - (base64.length % 4)) % 4));
  return Uint8Array.from(raw, (char) => char.charCodeAt(0));
}

async function subscribeForPush() {
  const registration = await registerAppServiceWorker();
  if (!registration) throw new Error("Service Worker is not available");
  await navigator.serviceWorker.ready;
  let subscription = await registration.pushManager.getSubscription();
  if (!subscription) {
    subscription = await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: decodeVapidKey(VAPID_PUBLIC_KEY),
    });
  }
  await api("/api/push/subscribe", { method: "POST", json: subscription.toJSON() });
  return registration;
}

async function registerAppServiceWorker() {
  if (!("serviceWorker" in navigator) || !window.isSecureContext) return null;
  const scriptUrl = new URL("sw.js", APP_ASSET_BASE);
  return navigator.serviceWorker.register(scriptUrl.href, { scope: APP_ASSET_BASE.pathname });
}

async function syncPushSubscription() {
  if (!("Notification" in window) || Notification.permission !== "granted" || !("serviceWorker" in navigator)) return;
  try {
    await subscribeForPush();
  } catch (e) { console.warn("push subscription sync failed", e); }
}

let deferredInstallPrompt = null;
const installPwaBtn = $("install-pwa-btn");
window.addEventListener("beforeinstallprompt", (event) => {
  event.preventDefault();
  deferredInstallPrompt = event;
  installPwaBtn.classList.remove("hidden");
});
installPwaBtn.addEventListener("click", async () => {
  if (!deferredInstallPrompt) return;
  await deferredInstallPrompt.prompt();
  deferredInstallPrompt = null;
  installPwaBtn.classList.add("hidden");
});
window.addEventListener("appinstalled", () => installPwaBtn.classList.add("hidden"));

function openPendingPushRoom() {
  const url = new URL(location.href);
  const roomId = url.searchParams.get("openRoom");
  if (!roomId || !state.rooms.has(roomId)) return;
  url.searchParams.delete("openRoom");
  history.replaceState(null, "", url);
  openRoom(roomId);
}

navigator.serviceWorker?.addEventListener("message", (event) => {
  if (event.data?.type === "peerline-open-room" && typeof event.data.roomId === "string") openRoom(event.data.roomId);
});

function showOSNotification(title, body, roomId, icon) {
  if (desktopShell) return tellShell({ t: "notify", title, body, roomId: roomId || null, icon: icon ? new URL(icon, location.href).href : null });
  if (!("Notification" in window) || Notification.permission !== "granted") return;
  try {
    const options = {
      body,
      icon: icon || new URL("peerline.png", APP_ASSET_BASE).href,
      tag: "peerline-" + (roomId || "sys"),
      data: { roomId },
    };
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.ready.then((registration) => registration.showNotification(title, options)).catch(() => {});
    } else {
      const n = new Notification(title, options);
      n.onclick = () => { window.focus(); if (roomId) openRoom(roomId); n.close(); };
    }
  } catch (e) {
    console.error(e);
  }
}

function showInAppToast(title, body, senderName, roomId, onClick) {
  document.querySelector(".in-app-toast")?.remove();
  const toast = el("div", "in-app-toast");
  const avatar = el("div", "in-app-toast-avatar");
  if (senderName) setAvatar(avatar, senderName, state.users[senderName]);
  else avatar.textContent = "🔑";
  const wrap = el("div", "in-app-toast-body");
  wrap.append(el("div", "in-app-toast-title", title), el("div", "in-app-toast-text", body));
  toast.append(avatar, wrap);
  toast.addEventListener("click", () => {
    if (onClick) onClick();
    else if (roomId) openRoom(roomId);
    toast.remove();
  });
  document.body.appendChild(toast);
  requestAnimationFrame(() => toast.classList.add("show"));
  setTimeout(() => {
    toast.classList.remove("show");
    setTimeout(() => toast.remove(), 400);
  }, 4500);
}

function updateTitle() {
  let total = 0;
  for (const r of state.rooms.values()) total += r.unread || 0;
  document.title = total > 0 ? `(${total}) PeerLINE` : "PeerLINE";
  tellShell({ t: "unread", count: total });
}

// ===== メンション(@ID) =====
// サーバー(hub.js の MENTION_RE)と同じ規則にする。メールアドレスやURLの途中の@は、メンションにしない
const MENTION_RE = /(^|[^A-Za-z0-9_@.\/-])([@＠])([A-Za-z0-9_-]{3,20})(?![A-Za-z0-9_-])/g;

const mentionsMe = (m) => !m.forwarded && [...String(m.body || "").matchAll(MENTION_RE)].some((x) => x[3].toLowerCase() === state.me?.username);

// ミュート中のトークでも、自分へのメンションは知らせる
const shouldNotify = (m) => !state.mutedRooms.has(m.roomId) || mentionsMe(m);

// 本文を表示する。URLは押せるようにする(embeds.js)
function fillMessageBody(target, text, roomId) {
  let last = 0;
  for (const link of findLinks(text)) {
    fillMentions(target, text.slice(last, link.index), roomId);
    target.append(buildLink(link));
    last = link.index + link.text.length;
  }
  fillMentions(target, text.slice(last), roomId);
}

// トークにいる人への「@ID」は強調して、押すとユーザー情報を開く
function fillMentions(target, text, roomId) {
  const members = state.rooms.get(roomId)?.members || [];
  let last = 0;
  for (const match of text.matchAll(MENTION_RE)) {
    const [, before, at, id] = match;
    const name = id.toLowerCase();
    if (!members.includes(name)) continue;
    const start = match.index + before.length;
    const chip = el("span", "mention" + (name === state.me.username ? " me" : ""), at + id);
    chip.title = displayName(name);
    chip.addEventListener("click", () => openUserModal(name));
    target.append(text.slice(last, start), chip);
    last = start + 1 + id.length;
  }
  target.append(text.slice(last));
}

// ===== ルーム一覧 =====
// メッセージを1行で表す(一覧・引用・既読の一覧で使う)。引用では file はファイル名だけ
function messageSummary(m) {
  if (m.sticker) return "[スタンプ]";
  return m.body || (m.file ? `📎 ${m.file.name ?? m.file}` : "");
}

function previewText(r) {
  if (!r.last) return "メッセージはまだありません";
  const who = r.kind === "group" ? `${displayName(r.last.sender)}: ` : "";
  return who + (r.last.file ? `📎 ${r.last.file.name}` : messageSummary(r.last));
}

const roomContextMenu = $("room-context-menu");
const roomNotificationToggle = $("room-notification-toggle");
let contextRoomId = null;
let roomLongPressTimer = null;
let roomLongPressStart = null;
let suppressRoomClick = false;

function closeRoomContextMenu() {
  roomContextMenu.classList.add("hidden");
  contextRoomId = null;
}

function showRoomContextMenu(roomId, x, y) {
  contextRoomId = roomId;
  roomPinToggle.textContent = state.pinnedRooms.has(roomId) ? "ピン留めを外す" : "ピン留め";
  roomNotificationToggle.textContent = state.mutedRooms.has(roomId) ? "通知を許可する" : "このトークの通知をミュート";
  roomContextMenu.classList.remove("hidden");
  parseTwemoji(roomContextMenu);
  const left = Math.max(8, Math.min(x, window.innerWidth - roomContextMenu.offsetWidth - 8));
  const top = Math.max(8, Math.min(y, window.innerHeight - roomContextMenu.offsetHeight - 8));
  roomContextMenu.style.left = `${left}px`;
  roomContextMenu.style.top = `${top}px`;
}

const roomPinToggle = $("room-pin-toggle");
roomPinToggle.addEventListener("click", async () => {
  const roomId = contextRoomId;
  if (!roomId) return;
  const pinned = !state.pinnedRooms.has(roomId);
  closeRoomContextMenu();
  try {
    await api(`/api/rooms/${enc(roomId)}/pin`, { method: "PUT", json: { pinned } });
    if (pinned) state.pinnedRooms.add(roomId);
    else state.pinnedRooms.delete(roomId);
    renderRoomList();
  } catch (e) {
    alert(e.message);
  }
});

roomNotificationToggle.addEventListener("click", async () => {
  const roomId = contextRoomId;
  if (!roomId) return;
  const muted = !state.mutedRooms.has(roomId);
  try {
    await api(`/api/rooms/${enc(roomId)}/notification-mute`, { method: "PUT", json: { muted } });
    if (muted) state.mutedRooms.add(roomId);
    else state.mutedRooms.delete(roomId);
    closeRoomContextMenu();
    renderRoomList();
  } catch (e) {
    closeRoomContextMenu();
    alert(e.message);
  }
});

document.addEventListener("pointerdown", (event) => {
  if (!roomContextMenu.contains(event.target)) closeRoomContextMenu();
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") closeRoomContextMenu();
});

function renderRoomList() {
  closeRoomContextMenu();
  const list = $("room-list");
  list.replaceChildren();
  const eggCount = renderEggRooms(list);
  // ピン留めを先頭に、それぞれ新しい順
  const pinRank = (r) => Number(state.pinnedRooms.has(r.id));
  const rooms = [...state.rooms.values()].sort((a, b) => pinRank(b) - pinRank(a) || (b.last?.createdAt ?? b.createdAt) - (a.last?.createdAt ?? a.createdAt));

  if (rooms.length === 0 && eggCount === 0) {
    list.appendChild(el("li", "note empty-note", "トークはまだありません。上の欄に友だちのIDを入力して追加しましょう。"));
    return;
  }

  for (const r of rooms) {
    const pinned = state.pinnedRooms.has(r.id);
    const li = el("li", "room-item" + (state.active === r.id ? " active" : "") + (pinned ? " pinned" : ""));
    const info = roomAvatarInfo(r);
    const avatar = el("div", "avatar-circle" + (r.kind === "group" ? " group" : ""));
    setAvatar(avatar, info.name, info.url, info.isGroup);

    const text = el("div", "room-info");
    const row = el("div", "room-name-row");
    const nameEl = el("span", "room-name");
    if (r.kind === "group") nameEl.textContent = `${r.name} (${r.members.length})`;
    else setListName(nameEl, roomTitle(r));
    row.appendChild(nameEl);
    if (pinned) {
      const mark = el("span", "muted-room-mark", "📌");
      mark.title = "ピン留め中";
      row.appendChild(mark);
    }
    if (state.mutedRooms.has(r.id)) row.appendChild(el("span", "muted-room-mark", "🔕"));
    if (r.unread > 0 && r.mentioned) {
      const mark = el("span", "mention-badge", "@");
      mark.title = "あなたへのメンションがあります";
      row.appendChild(mark);
    }
    if (r.unread > 0) row.appendChild(el("span", "unread-badge", r.unread > 99 ? "99+" : String(r.unread)));
    text.append(row, el("div", "room-preview", previewText(r)));

    const avatarWrap = el("div", "avatar-wrap");
    avatarWrap.appendChild(avatar);
    if (r.kind === "dm" && !isBot(roomTitle(r))) {
      const dot = el("span", "presence-dot");
      dot.dataset.user = roomTitle(r);
      updateDot(dot, roomTitle(r));
      avatarWrap.appendChild(dot);
    }
    li.append(avatarWrap, text);
    li.addEventListener("pointerdown", (event) => {
      if (event.pointerType !== "touch") return;
      roomLongPressStart = { x: event.clientX, y: event.clientY };
      suppressRoomClick = false;
      clearTimeout(roomLongPressTimer);
      roomLongPressTimer = setTimeout(() => {
        suppressRoomClick = true;
        showRoomContextMenu(r.id, event.clientX, event.clientY);
      }, 550);
    });
    li.addEventListener("pointermove", (event) => {
      if (!roomLongPressStart) return;
      if (Math.hypot(event.clientX - roomLongPressStart.x, event.clientY - roomLongPressStart.y) > 12) {
        clearTimeout(roomLongPressTimer);
        roomLongPressStart = null;
      }
    });
    li.addEventListener("pointerup", () => {
      clearTimeout(roomLongPressTimer);
      roomLongPressStart = null;
      if (suppressRoomClick) setTimeout(() => { suppressRoomClick = false; }, 700);
    });
    li.addEventListener("pointercancel", () => {
      clearTimeout(roomLongPressTimer);
      roomLongPressStart = null;
    });
    li.addEventListener("contextmenu", (event) => {
      event.preventDefault();
      showRoomContextMenu(r.id, event.clientX, event.clientY);
    });
    li.addEventListener("click", (event) => {
      if (suppressRoomClick) {
        event.preventDefault();
        event.stopPropagation();
        suppressRoomClick = false;
        return;
      }
      closeRoomContextMenu();
      openRoom(r.id);
    });
    list.appendChild(li);
  }
}

// ===== トークルーム =====
function renderRoomHeader() {
  const r = state.rooms.get(state.active);
  if (!r) return;
  const header = $("room-header-avatar");
  const info = roomAvatarInfo(r);
  header.className = "avatar-circle small-avatar" + (r.kind === "group" ? " group" : "");
  setAvatar(header, info.name, info.url, info.isGroup);
  if (r.kind === "group") $("room-title").textContent = r.name;
  else setName($("room-title"), roomTitle(r));
  const isGroup = r.kind === "group";
  $("room-count").textContent = isGroup ? `(${r.members.length})` : "";
  $("room-subtitle").textContent = isGroup ? `オンライン ${r.members.filter(isOnline).length}人` : presenceText(roomTitle(r));
  $("room-info-btn").title = isGroup ? "メンバーを表示" : "ユーザー情報を表示";
  const botPeer = r.kind === "dm" && isBot(roomTitle(r));
  $("room-header-dot").classList.toggle("hidden", isGroup || botPeer);
  if (!isGroup) updateDot($("room-header-dot"), roomTitle(r));
  $("group-actions").classList.toggle("hidden", r.kind !== "group");
  $("dm-actions").classList.toggle("hidden", r.kind !== "dm" || botPeer);
  const blockedPeer = r.kind === "dm" && state.blocks.includes(roomTitle(r));
  // 公式Botには返信できないので、入力欄ごと隠す
  $("compose-area").classList.toggle("hidden", botPeer);
  $("call-btn").disabled = blockedPeer || call.phase !== "idle";
  $("group-call-btn").classList.toggle("hidden", r.kind !== "group");
  $("group-call-btn").disabled = call.phase !== "idle";
  // 通話できない時間帯は、ボタンを薄くして理由を見せる(押すと理由を表示する)
  const hoursBlocked = callHoursBlocked();
  for (const id of ["call-btn", "group-call-btn"]) {
    $(id).classList.toggle("limited", hoursBlocked);
    $(id).title = hoursBlocked ? state.callPolicy.text : "音声通話";
  }
  $("block-btn").textContent = blockedPeer ? "ブロック解除" : "ブロック";
  $("block-btn").classList.toggle("danger-btn", !blockedPeer);
  // ブロック中は送信欄を無効化
  for (const id of ["mail-body", "mail-subject", "plus-btn", "send-btn"]) $(id).disabled = blockedPeer;
  if (blockedPeer) closePlusMenu();
  $("mail-body").placeholder = blockedPeer ? "ブロック中のため送信できません" : "メッセージを入力";
}

async function setBlock(name, on) {
  await api(on ? "/api/blocks" : `/api/blocks/${enc(name)}`, { method: on ? "POST" : "DELETE", json: on ? { username: name } : undefined });
  await loadBootstrap();
}

$("block-btn").addEventListener("click", async () => {
  const r = state.rooms.get(state.active);
  if (!r || r.kind !== "dm") return;
  const name = roomTitle(r);
  const blocked = state.blocks.includes(name);
  if (!blocked && !confirm(`「${nameWithId(name)}」をブロックしますか？\n相手からのメッセージは届かなくなります（相手には通知されません）。`)) return;
  try {
    await setBlock(name, !blocked);
  } catch (e) {
    alert(e.message);
  }
});

function renderBlockList() {
  const ul = $("block-list");
  ul.replaceChildren();
  if (state.blocks.length === 0) {
    ul.appendChild(el("li", "note", "ブロック中のユーザーはいません"));
    return;
  }
  for (const name of state.blocks) {
    const li = el("li", "block-item");
    const unblock = el("button", "secondary small-green", "解除");
    unblock.addEventListener("click", () => setBlock(name, false).catch((e) => alert(e.message)));
    li.append(el("span", null, nameWithId(name)), unblock);
    ul.appendChild(li);
  }
}

async function addBlockFromInput() {
  const input = $("block-input");
  const name = input.value.trim().toLowerCase();
  if (!name) return;
  const msg = $("block-message");
  msg.className = "note";
  try {
    await setBlock(name, true);
    input.value = "";
    msg.className = "note ok";
    msg.textContent = `「${name}」をブロックしました。`;
  } catch (e) {
    msg.className = "note ng";
    msg.textContent = e.message;
  }
}
$("block-form").addEventListener("submit", (e) => {
  e.preventDefault();
  addBlockFromInput();
});

function isViewing() {
  // 送られたHTMLを開いている間は、トークが隠れている
  return !!state.active && !document.hidden && document.hasFocus() && !document.body.classList.contains("page-open");
}

async function openRoom(id) {
  minimizePages();
  const r = state.rooms.get(id);
  if (!r) return;
  closeEggGame();
  if (state.active !== id) {
    closeMentionList();
    closeMessageMenu();
    cancelEdit();
    cancelReply();
    closePlusMenu();
  }
  state.active = id;
  state.olderFailed.delete(id);
  $("no-room-selected").classList.add("hidden");
  $("active-room").classList.remove("hidden");
  $("app").classList.add("in-chat");
  renderRoomHeader();
  renderRoomList();

  if (state.msgs.has(id)) renderMessages("bottom");
  else {
    $("message-history").replaceChildren();
    try {
      await loadMessages(id);
    } catch (e) {
      alert(e.message);
      return; // 表示できていないので既読にしない
    }
    if (state.active !== id) return; // 読み込み中に別のトークへ移動した
  }
  markRead(id);
  $("mail-body").focus();
}

function closeRoom() {
  closeEggGame();
  state.active = null;
  closeMentionList();
  closeMessageMenu();
  cancelEdit();
  cancelReply();
  closePlusMenu();
  $("sticker-modal").classList.add("hidden");
  $("emoji-modal").classList.add("hidden");
  $("members-modal").classList.add("hidden");
  $("add-member-modal").classList.add("hidden");
  $("readers-modal").classList.add("hidden");
  closeForwardModal();
  $("active-room").classList.add("hidden");
  $("no-room-selected").classList.remove("hidden");
  $("app").classList.remove("in-chat");
  renderRoomList();
}

$("back-btn").addEventListener("click", closeRoom);

async function loadMessages(id) {
  const d = await api(`/api/rooms/${enc(id)}/messages?limit=50`);
  rememberPeople(d.people);
  state.msgs.set(id, d.messages);
  state.hasMore.set(id, d.hasMore);
  state.olderFailed.delete(id);
  if (state.active === id) renderMessages("bottom");
}

// 退出した人など、参加者の一覧にいない人の名前とアイコン
function rememberPeople(people = []) {
  for (const p of people) {
    state.names[p.username] = p.name;
    state.users[p.username] = p.avatar;
  }
}

// 上端に近づいたら、過去のメッセージを自動で読み込む
async function loadOlderMessages(id) {
  const base = state.msgs.get(id);
  if (!base?.length || !state.hasMore.get(id) || state.loadingOlder.has(id)) return;
  state.loadingOlder.add(id);
  let d = null;
  try {
    d = await api(`/api/rooms/${enc(id)}/messages?limit=50&before=${base[0].id}`);
  } catch {}
  state.loadingOlder.delete(id);
  // 読み込み中に再同期などでキャッシュが作り直されていたら、つなげずに捨てる
  if (state.msgs.get(id) !== base) {
    maybeLoadOlder();
    return;
  }
  if (d) {
    rememberPeople(d.people);
    state.msgs.set(id, [...d.messages, ...base]);
    state.hasMore.set(id, d.hasMore);
  } else state.olderFailed.add(id);
  if (state.active === id) renderMessages(d ? "older" : "keep");
}

function maybeLoadOlder() {
  const id = state.active;
  if (!id || state.olderFailed.has(id)) return;
  if ($("message-history").scrollTop < 300) loadOlderMessages(id);
}
$("message-history").addEventListener("scroll", () => {
  closeMessageMenu();
  maybeLoadOlder();
}, { passive: true });
window.addEventListener("resize", maybeLoadOlder);

function markRead(id) {
  const r = state.rooms.get(id);
  if (!r) return;
  const had = r.unread > 0;
  r.unread = 0;
  r.mentioned = false;
  if (had) {
    renderRoomList();
    updateTitle();
  }
  // 実際に表示しているメッセージまでを既読にする
  const upTo = state.msgs.get(id)?.at(-1)?.id;
  api(`/api/rooms/${enc(id)}/read`, { method: "POST", json: { upTo } }).catch(() => {});
}

// ===== 既読表示 =====
// 送信者以外で、このメッセージまで読んだメンバー
function readersOf(m) {
  const room = state.rooms.get(m.roomId);
  if (!room) return [];
  return room.members.filter((u) => u !== m.sender && (room.reads?.[u] || 0) >= m.id);
}

function readLabel(m) {
  const count = readersOf(m).length;
  if (count === 0) return "";
  return state.rooms.get(m.roomId).kind === "group" ? `既読 ${count}` : "既読";
}

function updateReadMarks() {
  const byId = new Map((state.msgs.get(state.active) || []).map((m) => [String(m.id), m]));
  for (const mark of $("message-history").querySelectorAll(".msg-read")) {
    const m = byId.get(mark.dataset.id);
    if (m) mark.textContent = readLabel(m);
  }
  renderReadersModal();
}

function applyRead({ roomId, username, lastRead }) {
  const room = state.rooms.get(roomId);
  if (!room) return;
  room.reads = room.reads || {};
  room.reads[username] = Math.max(room.reads[username] || 0, lastRead);
  if (username === state.me.username && room.unread > 0 && (!room.last || lastRead >= room.last.id)) {
    // 自分の別端末で読んだ
    room.unread = 0;
    room.mentioned = false;
    renderRoomList();
    updateTitle();
  }
  if (state.active === roomId) updateReadMarks();
}

// ===== メッセージの長押しメニュー(リアクション・コピー・編集・削除) =====
const messageMenu = $("message-context-menu");
const messageCopyBtn = $("message-copy");
const messageDeleteBtn = $("message-delete");
let menuMessage = null;

function closeMessageMenu() {
  messageMenu.classList.add("hidden");
  menuMessage = null;
}

function setDeleteConfirming(on) {
  messageDeleteBtn.dataset.confirm = on ? "1" : "";
  messageDeleteBtn.textContent = on ? "全員のトークから削除する" : "削除";
}

function showMessageMenu(m, x, y) {
  menuMessage = m;
  setDeleteConfirming(false);
  messageDeleteBtn.disabled = false;
  messageCopyBtn.classList.toggle("hidden", !m.body);
  const mine = m.sender === state.me.username;
  const canPost = canPostTo(m.roomId);
  $("message-edit").classList.toggle("hidden", !mine || !canPost || !!m.sticker || !!m.forwarded);
  $("message-reply").classList.toggle("hidden", !canPost);
  $("message-forward").classList.toggle("hidden", !!m.sticker?.deleted);
  messageDeleteBtn.classList.toggle("hidden", !mine);
  renderQuickReactions(m, canPost);
  if (!canPost && !mine && !m.body && m.sticker?.deleted) return closeMessageMenu(); // 表示する項目がない
  messageMenu.classList.remove("hidden");
  messageMenu.style.left = `${Math.max(8, Math.min(x, window.innerWidth - messageMenu.offsetWidth - 8))}px`;
  messageMenu.style.top = `${Math.max(8, Math.min(y, window.innerHeight - messageMenu.offsetHeight - 8))}px`;
}

messageCopyBtn.addEventListener("click", async () => {
  const text = menuMessage?.body;
  closeMessageMenu();
  if (!text) return;
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    alert("コピーできませんでした。");
  }
});

messageDeleteBtn.addEventListener("click", async () => {
  const m = menuMessage;
  if (!m) return;
  // 誤操作防止: 1回目は確認表示に切り替え、2回目で削除する
  if (!messageDeleteBtn.dataset.confirm) return setDeleteConfirming(true);
  messageDeleteBtn.disabled = true;
  try {
    await api(`/api/rooms/${enc(m.roomId)}/messages/${m.id}`, { method: "DELETE" });
    removeMessage(m.roomId, m.id);
  } catch (e) {
    if (e.status === 404) removeMessage(m.roomId, m.id); // 別端末で削除済み
    else alert(e instanceof TypeError ? "削除できませんでした。ネットワーク接続を確認してください。" : e.message);
  }
  if (menuMessage === m) closeMessageMenu();
});

document.addEventListener("pointerdown", (event) => {
  if (!messageMenu.contains(event.target)) closeMessageMenu();
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") closeMessageMenu();
});

$("message-edit").addEventListener("click", () => {
  const m = menuMessage;
  closeMessageMenu();
  if (m) startEdit(m);
});

$("message-reply").addEventListener("click", () => {
  const m = menuMessage;
  closeMessageMenu();
  if (m) startReply(m);
});

// 長押し(タッチ・マウス)と右クリックで open(x, y) を呼ぶ
function attachLongPress(target, open) {
  let timer = null;
  let start = null;
  let suppressClick = false;
  const cancel = () => {
    clearTimeout(timer);
    start = null;
  };
  target.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 || !e.isPrimary) return;
    suppressClick = false;
    start = { x: e.clientX, y: e.clientY };
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (!start || !target.isConnected) return; // 押している間に表示が作り直された
      suppressClick = true;
      open(start.x, start.y);
    }, 500);
  });
  target.addEventListener("pointermove", (e) => {
    if (start && Math.hypot(e.clientX - start.x, e.clientY - start.y) > 10) cancel();
  });
  for (const type of ["pointerup", "pointercancel", "pointerleave", "dragstart"]) target.addEventListener(type, cancel);
  target.addEventListener("contextmenu", (e) => {
    // PCで文字を選択しているときは、ブラウザのメニュー(選択部分のコピーなど)を使えるようにする
    const selection = window.getSelection();
    if (!start && !selection.isCollapsed && selection.containsNode(target, true)) return;
    e.preventDefault();
    // タッチの長押しでも発火する。その場合だけ、指を離したときのクリックを無視する
    suppressClick = !!start;
    cancel();
    open(e.clientX, e.clientY);
  });
  // 長押し後に指を離したとき、添付ファイルのリンクが開かないようにする
  target.addEventListener("click", (e) => {
    if (!suppressClick) return;
    suppressClick = false;
    e.preventDefault();
    e.stopPropagation();
  }, true);
}

function removeMessage(roomId, id) {
  if (state.editing?.id === id) cancelEdit();
  if (state.replying?.id === id) cancelReply();
  if (reactionTarget?.id === id) $("emoji-modal").classList.add("hidden");
  if (menuMessage?.id === id) closeMessageMenu();
  if (readersMessage?.id === id) $("readers-modal").classList.add("hidden");
  if (forward.message?.id === id) closeForwardModal();
  const list = state.msgs.get(roomId);
  updateQuotes(roomId, id, { id, deleted: true });
  const i = list ? list.findIndex((m) => m.id === id) : -1;
  if (i >= 0) {
    list.splice(i, 1);
    if (state.active === roomId) renderMessages("keep");
  }
  // 一覧のプレビューと未読数はサーバーの値で更新する
  const room = state.rooms.get(roomId);
  if (room && (room.last?.id === id || room.unread > 0)) loadBootstrap().catch(() => {});
}

// ブロック中の相手とのDMでは、編集もリアクションもできない
function canPostTo(roomId) {
  const r = state.rooms.get(roomId);
  return !!r && !(r.kind === "dm" && (state.blocks.includes(roomTitle(r)) || isBot(roomTitle(r))));
}

const findMessage = (roomId, id) => state.msgs.get(roomId)?.find((m) => m.id === id);
const messageRow = (id) => $("message-history").querySelector(`.msg-row[data-id="${id}"]`);

// 一番下を見ているときは、表示の高さが変わっても一番下を保つ
function keepBottom(change) {
  const box = $("message-history");
  const nearBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 80;
  change(nearBottom);
  if (nearBottom) box.scrollTop = box.scrollHeight;
}

// 1件だけ表示を作り直す
function refreshRow(m) {
  const row = state.active === m.roomId && messageRow(m.id);
  if (!row) return;
  keepBottom((stick) => {
    const next = buildMessageRow(m);
    next.querySelectorAll("img").forEach((img) => (img.dataset.stick = stick ? "1" : "0"));
    row.replaceWith(next);
  });
}

// ===== 返信 =====
function startReply(m) {
  cancelEdit();
  state.replying = m;
  updateReplyBar();
  bodyInput.focus();
}

function cancelReply() {
  if (!state.replying) return;
  state.replying = null;
  updateReplyBar();
}

function updateReplyBar() {
  const m = state.replying;
  if (m) {
    $("reply-name").textContent = `${displayName(m.sender)} に返信`;
    $("reply-snippet").textContent = messageSummary(m);
  }
  keepBottom(() => $("reply-bar").classList.toggle("hidden", !m));
}
$("reply-cancel").addEventListener("click", cancelReply);

// 元のメッセージが変わったら、それを引用している返信の表示も変える
function updateQuotes(roomId, id, change) {
  for (const m of state.msgs.get(roomId) || []) {
    if (m.reply?.id !== id || m.reply.hidden || m.reply.deleted) continue;
    m.reply = change.deleted ? change : { ...m.reply, ...change };
    refreshRow(m);
  }
}

// 吹き出しの中に表示する引用。onJumpがあれば、押すと元のメッセージへ移動する
function buildQuote(reply, onJump) {
  if (reply.deleted || reply.hidden) {
    const box = el("div", "msg-quote");
    box.append(el("span", "msg-quote-text", reply.deleted ? "削除されたメッセージ" : "表示できないメッセージ"));
    return box;
  }
  const box = el(onJump ? "button" : "div", "msg-quote");
  box.append(el("span", "msg-quote-name", displayName(reply.sender)), el("span", "msg-quote-text", messageSummary(reply)));
  if (onJump) {
    box.type = "button";
    box.title = "元のメッセージを表示";
    box.addEventListener("click", () => onJump(reply.id));
  }
  return box;
}

// 元のメッセージまで移動する。まだ読み込んでいなければ、さかのぼって読み込む
let jumping = false;
async function jumpToMessage(id) {
  const roomId = state.active;
  if (jumping) return;
  jumping = true;
  try {
    for (let i = 0; i < 100 && state.active === roomId && !findMessage(roomId, id); i++) {
      const oldest = state.msgs.get(roomId)?.[0];
      if (!state.hasMore.get(roomId) || !oldest || oldest.id < id || state.olderFailed.has(roomId)) break;
      // 自動読み込みと重なったときは、終わるのを待つ
      if (state.loadingOlder.has(roomId)) await new Promise((resolve) => setTimeout(resolve, 100));
      else await loadOlderMessages(roomId);
    }
  } finally {
    jumping = false;
  }
  if (state.active !== roomId) return;
  const row = messageRow(id);
  if (!row) return alert("元のメッセージを表示できませんでした。");
  row.scrollIntoView({ block: "center" });
  row.classList.add("flash");
  setTimeout(() => row.classList.remove("flash"), 1600);
}

// ===== 編集 =====
let draftBeforeEdit = null;

function startEdit(m) {
  cancelEdit();
  cancelReply();
  closePlusMenu();
  state.editing = m;
  draftBeforeEdit = { body: bodyInput.value, subject: $("mail-subject").value };
  bodyInput.value = m.body;
  $("mail-subject").value = m.subject || "";
  updateEditUI();
  bodyInput.focus();
  bodyInput.setSelectionRange(bodyInput.value.length, bodyInput.value.length);
}

// 編集をやめて、書きかけだった文章を戻す
function cancelEdit() {
  if (!state.editing) return;
  state.editing = null;
  bodyInput.value = draftBeforeEdit.body;
  $("mail-subject").value = draftBeforeEdit.subject;
  draftBeforeEdit = null;
  updateEditUI();
}

function updateEditUI() {
  const on = !!state.editing;
  keepBottom(() => {
    $("edit-bar").classList.toggle("hidden", !on);
    $("compose-area").classList.toggle("editing", on);
    autoGrow();
  });
  $("send-btn").textContent = on ? "保存" : "送信";
  for (const row of document.querySelectorAll(".msg-row.editing")) row.classList.remove("editing");
  if (on) messageRow(state.editing.id)?.classList.add("editing");
}

async function saveEdit() {
  const m = state.editing;
  const body = bodyInput.value.trim();
  const subject = $("mail-subject").value.trim();
  if (!body && !m.file) return;
  if (body === m.body && subject === (m.subject || "")) return cancelEdit();
  state.sending = true;
  $("send-btn").disabled = true;
  try {
    const change = await api(`/api/rooms/${enc(m.roomId)}/messages/${m.id}`, { method: "PATCH", json: { body, subject } });
    applyEdit(change);
    if (state.editing === m) cancelEdit();
  } catch (e) {
    alert(e instanceof TypeError ? "保存できませんでした。ネットワーク接続を確認してください。" : e.message);
  } finally {
    state.sending = false;
    $("send-btn").disabled = false;
  }
}

$("edit-cancel").addEventListener("click", cancelEdit);

function applyEdit({ roomId, id, subject, body, editedAt }) {
  const m = findMessage(roomId, id);
  if (m) {
    Object.assign(m, { subject, body, editedAt });
    refreshRow(m);
    renderReadersModal();
    if (state.replying?.id === id) updateReplyBar();
  }
  updateQuotes(roomId, id, { body: [...body].slice(0, 200).join("") });
  const last = state.rooms.get(roomId)?.last;
  if (last?.id === id) {
    Object.assign(last, { subject, body, editedAt });
    renderRoomList();
  }
}

// ===== リアクション =====
const QUICK_REACTIONS = ["👍", "❤️", "😂", "😮", "😢", "🎉"];
const REACTION_GROUPS = [
  ["顔", "😀 😄 😁 😆 😅 🤣 😂 🙂 😉 😊 😇 🥰 😍 🤩 😘 😋 😜 🤪 🤗 🤭 🤔 🫡 🤐 😐 😑 😶 🙄 😏 😬 😌 😴 🤤 😷 🤒 🤯 🥳 😎 🤓 🧐 😕 😟 😮 😲 😳 🥺 😨 😰 😢 😭 😱 😖 😞 😩 🥱 😤 😡 🤬 😈 💀 💩 🤡 👻 👽 🤖"],
  ["手・人", "👍 👎 👌 ✌️ 🤞 🫰 🤟 🤙 👈 👉 👆 👇 ☝️ ✋ 👋 👏 🙌 🫶 🙏 💪 🤝 ✊ 👊 👀 🧠 🙆 🙅 🙇 🤷 🤦 🙋 🏃 💃"],
  ["ハート・記号", "❤️ 🧡 💛 💚 💙 💜 🖤 🤍 💔 💕 💖 💯 💢 💥 💦 💤 ✅ ❌ ⭕ ❓ ❗ ⚠️ 🆗 🆕 🔥 ✨ ⭐ 🌟 🎵"],
  ["もの・食べ物", "🎉 🎊 🎁 🏆 🥇 🎯 🎮 📌 📝 📅 ⏰ 💡 💰 🚀 🚗 🏠 ☀️ 🌧️ ❄️ 🌈 🌸 🍀 🐱 🐶 🐰 🐻 🐼 🐸 🍎 🍙 🍜 🍣 🍕 🍔 🍰 🍺 ☕ 🍻"],
];
let reactionTarget = null; // 絵文字を選択中のメッセージ

const hasReacted = (m, emoji) => !!m.reactions?.some((r) => r.emoji === emoji && r.users.includes(state.me.username));

async function toggleReaction(m, emoji) {
  const on = !hasReacted(m, emoji);
  try {
    await api(`/api/rooms/${enc(m.roomId)}/messages/${m.id}/reactions`, { method: "PUT", json: { emoji, on } });
    applyReaction({ roomId: m.roomId, id: m.id, username: state.me.username, emoji, on });
  } catch (e) {
    alert(e instanceof TypeError ? "リアクションを送れませんでした。ネットワーク接続を確認してください。" : e.message);
  }
}

// 同じ内容が2回届いても(APIの応答とWebSocket)結果は変わらない
function applyReaction({ roomId, id, username, emoji, on }) {
  const m = findMessage(roomId, id);
  if (!m) return;
  m.reactions = m.reactions || [];
  let item = m.reactions.find((r) => r.emoji === emoji);
  if (on) {
    if (!item) m.reactions.push((item = { emoji, users: [] }));
    if (!item.users.includes(username)) item.users.push(username);
  } else if (item) {
    item.users = item.users.filter((u) => u !== username);
    if (!item.users.length) m.reactions = m.reactions.filter((r) => r !== item);
  }
  const box = state.active === roomId && messageRow(id)?.querySelector(".msg-reactions");
  if (box) keepBottom(() => renderReactions(box, m));
  renderReadersModal();
}

function reactionButton(m, emoji, className) {
  const btn = el("button", className + (hasReacted(m, emoji) ? " mine" : ""), emoji);
  btn.type = "button";
  btn.setAttribute("aria-pressed", String(hasReacted(m, emoji)));
  return btn;
}

// 吹き出しの下に並ぶリアクション。押すと自分の分を付け外し、長押し・右クリックで付けた人を表示
function renderReactions(box, m) {
  box.replaceChildren();
  if (!m.reactions?.length) return;
  const canPost = canPostTo(m.roomId);
  for (const { emoji, users } of m.reactions) {
    const btn = reactionButton(m, emoji, "reaction");
    btn.appendChild(el("span", "reaction-count", String(users.length)));
    btn.title = `${users.slice(0, 10).map(displayName).join(", ")}${users.length > 10 ? ` ほか${users.length - 10}人` : ""}`;
    attachLongPress(btn, () => openReadersModal(m, emoji));
    btn.addEventListener("click", () => (canPost ? toggleReaction(m, emoji) : openReadersModal(m, emoji)));
    box.appendChild(btn);
  }
  if (!canPost) return;
  const add = el("button", "reaction reaction-add", "＋");
  add.type = "button";
  add.title = "リアクションを追加";
  add.addEventListener("click", () => openEmojiModal(m));
  box.appendChild(add);
}

function renderQuickReactions(m, canPost) {
  const box = $("quick-reactions");
  box.replaceChildren();
  box.classList.toggle("hidden", !canPost);
  if (!canPost) return;
  for (const emoji of QUICK_REACTIONS) {
    const btn = reactionButton(m, emoji, "quick-reaction");
    btn.addEventListener("click", () => {
      closeMessageMenu();
      toggleReaction(m, emoji);
    });
    box.appendChild(btn);
  }
  const more = el("button", "quick-reaction", "＋");
  more.type = "button";
  more.title = "ほかの絵文字";
  more.addEventListener("click", () => {
    closeMessageMenu();
    openEmojiModal(m);
  });
  box.appendChild(more);
}

function openEmojiModal(m) {
  reactionTarget = m;
  const list = $("emoji-list");
  list.replaceChildren();
  for (const [label, emojis] of REACTION_GROUPS) {
    const grid = el("div", "emoji-grid");
    for (const emoji of emojis.split(" ")) {
      const btn = reactionButton(m, emoji, "quick-reaction");
      btn.addEventListener("click", () => {
        $("emoji-modal").classList.add("hidden");
        toggleReaction(m, emoji);
      });
      grid.appendChild(btn);
    }
    list.append(el("div", "emoji-group-title", label), grid);
  }
  $("emoji-modal").classList.remove("hidden");
  list.scrollTop = 0;
}
$("emoji-close-btn").addEventListener("click", () => $("emoji-modal").classList.add("hidden"));

// ----- 動画 -----
// トークは新着や既読のたびに描き直すので、表紙に使う<video>は使い回して、読み込みのやり直しを防ぐ
const videoPosters = new Map();
const posterObserver = new IntersectionObserver((entries) => {
  for (const { isIntersecting, target } of entries) {
    if (!isIntersecting) continue;
    posterObserver.unobserve(target);
    target.src = target.dataset.src; // 見える位置に来てから読み込む
  }
}, { rootMargin: "200px" });

function videoPoster(key, url) {
  let video = videoPosters.get(key);
  if (!video) {
    video = document.createElement("video");
    video.preload = "metadata";
    video.muted = true;
    video.playsInline = true;
    video.tabIndex = -1;
    video.dataset.src = `${url}#t=0.1`; // iPhoneでも最初の場面を表示させる
    videoPosters.set(key, video);
    posterObserver.observe(video);
  }
  return video;
}

// 画面から消えた表紙を片付ける
function pruneVideoPosters() {
  for (const [key, video] of videoPosters) {
    if (video.isConnected) continue;
    posterObserver.unobserve(video);
    video.removeAttribute("src");
    video.load();
    videoPosters.delete(key);
  }
}

// ----- 音声 -----
// プレーヤーはトークの外(画面の上)に置き、新着が来てもトークを移動しても再生を続ける
const audioPlayer = $("audio-player");
let audioFile = null;

function markAudioButton(button) {
  const playing = audioFile?.id === button.dataset.audio && !audioPlayer.paused;
  button.classList.toggle("playing", playing);
  button.querySelector(".audio-label").textContent = playing ? "一時停止" : "再生";
}
function updateAudioButtons() {
  document.querySelectorAll(".audio-play").forEach(markAudioButton);
}

function toggleAudio(file) {
  if (audioFile?.id === file.id && !audioPlayer.error) {
    if (audioPlayer.paused) audioPlayer.play().catch(() => {});
    else audioPlayer.pause();
    return;
  }
  audioFile = file;
  $("audio-title").textContent = file.name;
  $("audio-title").classList.remove("ng");
  audioPlayer.src = `${API_BASE}/files/${enc(file.id)}`;
  if ("mediaSession" in navigator) navigator.mediaSession.metadata = new MediaMetadata({ title: file.name, artist: "PeerLINE" });
  document.body.classList.add("has-audio");
  audioPlayer.play().catch(() => {}); // 自動再生できないときは、再生ボタンを押してもらう
  updateAudioButtons();
}

function closeAudio() {
  if (!audioFile) return;
  audioFile = null;
  audioPlayer.pause();
  audioPlayer.removeAttribute("src");
  audioPlayer.load();
  if ("mediaSession" in navigator) navigator.mediaSession.metadata = null;
  document.body.classList.remove("has-audio");
  updateAudioButtons();
}
$("audio-close").addEventListener("click", closeAudio);
for (const type of ["play", "pause", "ended"]) audioPlayer.addEventListener(type, updateAudioButtons);
audioPlayer.addEventListener("error", () => {
  if (!audioFile) return;
  $("audio-title").textContent = `再生できませんでした。ダウンロードしてお聴きください: ${audioFile.name}`;
  $("audio-title").classList.add("ng");
  updateAudioButtons();
});

const videoModal = $("video-modal");
const videoPlayer = $("video-player");
function openVideo(file) {
  const url = `${API_BASE}/files/${enc(file.id)}`;
  audioPlayer.pause();
  $("video-title").textContent = file.name;
  $("video-error").textContent = "";
  $("video-download").href = `${url}?download=1`;
  $("video-download").download = file.name;
  videoPlayer.src = url;
  videoModal.classList.remove("hidden");
  videoPlayer.play().catch(() => {}); // 自動再生できないときは、再生ボタンを押してもらう
}
function videoUnsupported() {
  if (videoPlayer.hasAttribute("src"))
    $("video-error").textContent = "この動画を再生できませんでした。このブラウザが対応していない形式の可能性があります。下のボタンからダウンロードしてください。";
}
videoPlayer.addEventListener("error", videoUnsupported);
// 音声だけ再生できて、映像を表示できない形式
videoPlayer.addEventListener("loadeddata", () => {
  if (!videoPlayer.videoWidth) videoUnsupported();
});
$("video-close").addEventListener("click", () => videoModal.classList.add("hidden"));
// どの方法で閉じても、再生と読み込みを止める
new MutationObserver(() => {
  if (!videoModal.classList.contains("hidden") || !videoPlayer.hasAttribute("src")) return;
  videoPlayer.pause();
  videoPlayer.removeAttribute("src");
  videoPlayer.load();
}).observe(videoModal, { attributeFilter: ["class"] });

// 吹き出し(引用・件名・本文・添付・スタンプ)。scrollerは、画像の読み込み後に一番下を保つスクロール領域
function buildBubble(m, scroller, onJump) {
  const bubble = el("div", "bubble" + (m.sticker ? " sticker-bubble" : ""));
  if (m.forwarded) bubble.appendChild(el("div", "msg-forwarded", "↪ 転送されたメッセージ"));
  if (m.reply) bubble.appendChild(buildQuote(m.reply, onJump));
  if (m.sticker?.deleted) bubble.appendChild(el("div", "sticker-gone", "削除されたスタンプ"));
  else if (m.sticker) {
    const img = el("img", "msg-sticker");
    img.src = stickerUrl(m.sticker.id);
    img.alt = "スタンプ";
    img.draggable = false;
    bubble.appendChild(img);
  }
  if (m.subject) bubble.appendChild(el("div", "msg-subject", `件名: ${m.subject}`));
  if (m.body) {
    const body = el("div", "msg-body");
    fillMessageBody(body, m.body, m.roomId);
    bubble.append(body, buildLinkCards(m.body));
  }

  if (m.file) {
    const box = el("div", "msg-file");
    const url = `${API_BASE}/files/${enc(m.file.id)}`;
    const link = el("a", null, `📥 ${m.file.name} (${formatSize(m.file.size)})`);
    link.href = `${url}?download=1`;
    link.download = m.file.name;
    box.appendChild(link);
    if (IMAGE_TYPES.includes(m.file.type)) {
      const a = el("a");
      a.href = url;
      a.target = "_blank";
      a.rel = "noopener";
      const img = document.createElement("img");
      img.src = url;
      img.alt = m.file.name;
      img.loading = "lazy";
      img.addEventListener("load", () => {
        if (img.dataset.stick === "1") scroller.scrollTop = scroller.scrollHeight;
      });
      a.appendChild(img);
      box.appendChild(a);
    } else if (VIDEO_TYPES.includes(m.file.type)) {
      const play = el("button", "video-thumb");
      play.type = "button";
      play.setAttribute("aria-label", `動画を再生: ${m.file.name}`);
      play.append(videoPoster(`${scroller.id}:${m.file.id}`, url), el("span", "video-play"));
      play.addEventListener("click", () => openVideo(m.file));
      box.appendChild(play);
    } else if (AUDIO_TYPES.includes(m.file.type)) {
      const play = el("button", "audio-play");
      play.type = "button";
      play.dataset.audio = m.file.id;
      play.append(el("span", "audio-icon"), el("span", "audio-label"));
      play.addEventListener("click", () => toggleAudio(m.file));
      markAudioButton(play);
      box.appendChild(play);
    } else if (m.file.type === "text/html") {
      const open = el("button", "audio-play");
      open.type = "button";
      open.append(el("span", "page-icon", "🌐"), "ここで開く");
      open.addEventListener("click", () => openPage(m.file));
      box.appendChild(open);
    }
    bubble.appendChild(box);
  }
  return bubble;
}

function buildMessageRow(m) {
  const mine = m.sender === state.me.username;
  const row = el("div", "msg-row " + (mine ? "sent" : "received") + (state.editing?.id === m.id ? " editing" : ""));
  row.dataset.id = m.id;

  if (!mine) {
    const av = el("button", "msg-sender-avatar");
    av.type = "button";
    av.title = `${displayName(m.sender)} の情報を表示`;
    setAvatar(av, m.sender, state.users[m.sender]);
    av.addEventListener("click", () => openUserModal(m.sender));
    row.appendChild(av);
  }

  const wrap = el("div", "msg-content-wrap");
  if (!mine) wrap.appendChild(setName(el("div", "msg-sender-name"), m.sender));

  const line = el("div", "msg-bubble-line");
  const bubble = buildBubble(m, $("message-history"), jumpToMessage);

  const meta = el("div", "msg-meta");
  if (mine) {
    const isGroup = state.rooms.get(m.roomId)?.kind === "group";
    const read = el(isGroup ? "button" : "span", "msg-read", readLabel(m));
    read.dataset.id = m.id;
    if (isGroup) {
      read.type = "button";
      read.title = "既読した人を表示";
      read.addEventListener("click", () => openReadersModal(m));
    }
    meta.appendChild(read);
  }
  if (m.editedAt) meta.appendChild(el("span", "msg-edited", "編集済み"));
  meta.appendChild(el("span", "msg-time", timeFmt.format(new Date(m.createdAt))));
  line.append(bubble, meta);
  attachLongPress(bubble, (x, y) => showMessageMenu(m, x, y));
  if (canPostTo(m.roomId)) {
    // マウス操作の端末だけ、メッセージに重ねたときに表示する(CSS)
    const react = el("button", "msg-react-btn", "🙂");
    react.type = "button";
    react.title = "リアクション・メニュー";
    react.addEventListener("click", (e) => showMessageMenu(m, e.clientX, e.clientY));
    line.appendChild(react);
  }
  const reactions = el("div", "msg-reactions");
  renderReactions(reactions, m);
  wrap.append(line, reactions);
  row.appendChild(wrap);
  return row;
}

function renderMessages(mode = "bottom") {
  const id = state.active;
  if (!id) return;
  const container = $("message-history");
  const msgs = state.msgs.get(id) || [];
  const prevHeight = container.scrollHeight;
  const wasNearBottom = container.scrollHeight - container.scrollTop - container.clientHeight < 80;
  const prevTop = container.scrollTop;

  container.replaceChildren();

  if (state.hasMore.get(id)) {
    if (state.olderFailed.has(id)) {
      const btn = el("button", "load-more secondary", "読み込めませんでした。再試行");
      btn.addEventListener("click", () => {
        state.olderFailed.delete(id);
        renderMessages("keep");
        loadOlderMessages(id);
      });
      container.appendChild(btn);
    } else container.appendChild(el("div", "load-more-note", "読み込み中..."));
  }

  let lastDay = "";
  for (const m of msgs) {
    const day = dateFmt.format(new Date(m.createdAt));
    if (day !== lastDay) {
      container.appendChild(el("div", "date-divider", day));
      lastDay = day;
    }
    const row = buildMessageRow(m);
    row.querySelectorAll("img").forEach((img) => (img.dataset.stick = mode === "bottom" || wasNearBottom ? "1" : "0"));
    container.appendChild(row);
  }

  if (mode === "older") container.scrollTop = container.scrollHeight - prevHeight + prevTop;
  else if (mode === "bottom" || wasNearBottom) container.scrollTop = container.scrollHeight;
  else container.scrollTop = prevTop;
  pruneVideoPosters();
  maybeLoadOlder();
}

// ===== メッセージ受信 =====
function addMessage(m) {
  const room = state.rooms.get(m.roomId);
  if (!room) {
    // 新しく追加されたルーム: 一覧を取り直す(未読数・最新メッセージも含まれる)
    loadBootstrap()
      .then(() => {
        const r = state.rooms.get(m.roomId);
        if (r && m.sender !== state.me.username) notifyIncoming(m, r);
      })
      .catch(() => {});
    return;
  }

  const list = state.msgs.get(m.roomId);
  if (list) {
    if (list.some((x) => x.id === m.id)) return; // 送信レスポンスとWS配信の重複
    list.push(m);
  }
  room.last = m;

  const mine = m.sender === state.me.username;
  if (state.active === m.roomId && isViewing()) {
    renderMessages("bottom");
    if (!mine) {
      if (shouldNotify(m)) playSound("receive");
      markRead(m.roomId);
    }
  } else {
    if (!mine) {
      room.unread = (room.unread || 0) + 1;
      if (mentionsMe(m)) room.mentioned = true;
      notifyIncoming(m, room);
    }
    if (state.active === m.roomId) renderMessages("keep");
  }
  renderRoomList();
  updateTitle();
}

function notifyIncoming(m, room) {
  if (!shouldNotify(m)) return;
  playSound("notification");
  const title = mentionsMe(m)
    ? `${displayName(m.sender)}さんがあなたをメンションしました${room.kind === "group" ? ` (${room.name})` : ""}`
    : room.kind === "group" ? `${room.name} (${displayName(m.sender)})` : `${displayName(m.sender)} からのメッセージ`;
  const body = m.sticker ? "スタンプを送信しました" : m.file ? `📎 ファイルを送信しました: ${m.file.name}` : m.subject ? `【${m.subject}】${m.body}` : m.body;
  if (document.hidden || !document.hasFocus()) showOSNotification(title, body, room.id, state.users[m.sender]);
  if (!document.hidden && (state.active !== room.id || document.body.classList.contains("page-open"))) showInAppToast(title, body, m.sender, room.id);
}

function onBecameVisible() {
  if (isViewing()) markRead(state.active);
}
document.addEventListener("visibilitychange", onBecameVisible);
window.addEventListener("focus", onBecameVisible);

// ===== 送信 =====
const fileInput = $("file-input");

function updateSelectedFile() {
  const f = fileInput.files[0];
  $("selected-file").classList.toggle("hidden", !f);
  $("selected-file-name").textContent = f ? `📎 ${f.name}` : "";
  $("image-check-note").classList.toggle("hidden", !f?.type.startsWith("image/"));
}

// 画像チェックできない形式(iPhoneのHEICなど)は、ブラウザが読めればJPEGに変換して送る
async function toSendable(file) {
  if (!/^image\/(heic|heif|avif|bmp|tiff|jxl)/.test(file.type)) return file;
  let img;
  try {
    img = await readImage(file);
  } catch {
    return file; // 変換できないときは、サーバーの案内を表示する
  }
  const canvas = document.createElement("canvas");
  canvas.width = img.width;
  canvas.height = img.height;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(img, 0, 0);
  const blob = await canvasToBlob(canvas, "image/jpeg", 0.92);
  return new File([blob], file.name.replace(/\.[^.]+$/, "") + ".jpg", { type: "image/jpeg" });
}
fileInput.addEventListener("change", () => {
  const f = fileInput.files[0];
  const { maxFile, imageLimit, linkedFile, maxImage } = state.limits;
  const isImage = !!f && IMAGE_TYPES.includes(f.type);
  const limit = isImage ? imageLimit : maxFile;
  let problem = "";
  if (f && f.size > limit) {
    problem = isImage ? `画像は${formatSize(limit)}以下にしてください。` : `ファイルサイズは${formatSize(limit)}以下にしてください。`;
    // Eugenolと連携すれば送れる大きさなら、連携を案内する(スターメンバーは対象外)
    if (!state.me.eugenol && !state.me.star && f.size <= (isImage ? maxImage : linkedFile)) {
      problem = "";
      fileInput.value = "";
      if (confirm(`${formatSize(limit)}を超えるファイルを送るには、Eugenolとの連携が必要です（連携すると${formatSize(linkedFile)}まで）。\n設定を開きますか？`)) {
        openSettings("eugenol");
      }
    }
  }
  if (problem) {
    alert(problem);
    fileInput.value = "";
  }
  updateSelectedFile();
});
// ファイルを添付する(ドラッグ&ドロップ・貼り付け用)。ファイル選択と同じ確認(サイズの上限など)を通す
function attachFile(file) {
  if (!file || !state.active || !canPostTo(state.active) || state.editing || $("compose-area").classList.contains("hidden")) return;
  try {
    const dt = new DataTransfer();
    dt.items.add(file);
    fileInput.files = dt.files;
  } catch {
    return alert("このブラウザでは、ドラッグ&ドロップや貼り付けでの添付に対応していません。＋ボタンから選んでください。");
  }
  fileInput.dispatchEvent(new Event("change"));
}

const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes("Files");
const dropArea = document.querySelector(".chat-area");
let dragDepth = 0;
const canDropHere = () => !!state.active && canPostTo(state.active) && !state.editing && !$("compose-area").classList.contains("hidden");
dropArea.addEventListener("dragenter", (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  dragDepth++;
  $("drop-hint").classList.toggle("hidden", !canDropHere());
});
dropArea.addEventListener("dragover", (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault(); // これがないと、ブラウザがファイルをそのまま開いてしまう
  e.dataTransfer.dropEffect = canDropHere() ? "copy" : "none";
});
dropArea.addEventListener("dragleave", (e) => {
  if (!hasFiles(e)) return;
  dragDepth = Math.max(0, dragDepth - 1);
  if (!dragDepth) $("drop-hint").classList.add("hidden");
});
dropArea.addEventListener("drop", (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  dragDepth = 0;
  $("drop-hint").classList.add("hidden");
  const files = [...e.dataTransfer.files];
  if (!files.length || !canDropHere()) return;
  attachFile(files[0]);
  if (files.length > 1) alert("添付できるファイルは1つだけです。最初のファイルを添付しました。");
});
// ウィンドウの外にドロップされたときも、表示を消す
window.addEventListener("dragend", () => {
  dragDepth = 0;
  $("drop-hint").classList.add("hidden");
});
// 画面の別の場所にドロップしても、ブラウザがファイルを開かないようにする
for (const type of ["dragover", "drop"]) window.addEventListener(type, (e) => hasFiles(e) && e.preventDefault());

// コピーした画像・ファイルを貼り付けて添付する(文字だけのときは、いつもどおり貼り付ける)
document.addEventListener("paste", (e) => {
  const t = e.target;
  const inCompose = !!t.closest?.("#compose-area");
  if (!inCompose && t.closest?.("input, textarea, [contenteditable]")) return; // 別の入力欄(設定など)への貼り付けは、そのまま
  if (!inCompose && document.querySelector(".modal-overlay:not(.hidden)")) return; // モーダルを開いている間は添付しない
  const files = [...(e.clipboardData?.files || [])];
  if (!files.length) return;
  e.preventDefault();
  let file = files[0];
  // スクリーンショットなどは名前が「image.png」になるので、日時の入った名前にする
  if (/^image\.\w+$/i.test(file.name)) {
    const d = new Date();
    const pad = (n) => String(n).padStart(2, "0");
    file = new File([file], `貼り付け-${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}${file.name.slice(file.name.lastIndexOf("."))}`, { type: file.type });
  }
  attachFile(file);
});

$("clear-file").addEventListener("click", () => {
  fileInput.value = "";
  updateSelectedFile();
});

// ----- ＋ボタンのメニュー -----
function togglePlusMenu(open) {
  $("plus-menu").classList.toggle("hidden", !open);
  $("plus-btn").setAttribute("aria-expanded", String(open));
}
function closePlusMenu() {
  togglePlusMenu(false);
}
$("plus-btn").addEventListener("click", () => togglePlusMenu($("plus-menu").classList.contains("hidden")));
$("plus-file").addEventListener("click", () => {
  closePlusMenu();
  fileInput.click();
});
$("plus-sticker").addEventListener("click", () => {
  closePlusMenu();
  openStickerModal();
});
document.addEventListener("pointerdown", (e) => {
  if (!$("plus-wrap").contains(e.target)) closePlusMenu();
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") closePlusMenu();
});

// 大きいファイルを先に送り、受付番号を返す。進み具合を送信ボタンに表示する
function uploadLargeFile(file) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", `${API_BASE}/uploads`);
    xhr.responseType = "json";
    xhr.setRequestHeader("Content-Type", file.type || "application/octet-stream");
    xhr.setRequestHeader("X-File-Name", enc(file.name));
    xhr.setRequestHeader("X-Account", state.me.username);
    xhr.upload.addEventListener("progress", (e) => {
      if (e.lengthComputable) $("send-btn").textContent = `${Math.floor((e.loaded / e.total) * 100)}%`;
    });
    xhr.addEventListener("load", () => {
      if (xhr.status === 200 && xhr.response?.upload) return resolve(xhr.response.upload);
      if (xhr.status === 401) handleLoggedOut("セッションの有効期限が切れました。もう一度ログインしてください。");
      reject(new Error(xhr.response?.error || `ファイルを送信できませんでした (${xhr.status})`));
    });
    xhr.addEventListener("error", () => reject(new TypeError("network error")));
    xhr.send(file);
  });
}

async function sendMessage() {
  if (!state.active || state.sending) return;
  closeMentionList();
  if (state.editing) return saveEdit();
  const body = $("mail-body").value.trim();
  const subject = $("mail-subject").value.trim();
  const file = fileInput.files[0];
  if (!body && !file) return;
  if (!file && handleEggCommand(body, "chat")) {
    $("mail-body").value = "";
    autoGrow();
    return;
  }

  const makeForm = async () => {
    const fd = new FormData();
    fd.set("body", body);
    fd.set("subject", subject);
    const sendable = file && (await toSendable(file));
    if (sendable && sendable.size > state.limits.plainFile) {
      fd.set("upload", await uploadLargeFile(sendable));
      $("send-btn").textContent = file.type.startsWith("image/") ? "確認中" : "送信中";
    } else if (sendable) fd.set("file", sendable);
    if (state.replying) fd.set("replyTo", state.replying.id);
    return { form: fd };
  };
  await postMessage(makeForm, file?.type.startsWith("image/"), () => {
    $("mail-body").value = "";
    $("mail-subject").value = "";
    fileInput.value = "";
    updateSelectedFile();
    autoGrow();
  });
}

// 送信する。成功したらonSentで入力欄を片付ける(失敗したら入力内容を残し、再送できるようにする)
async function postMessage(makePayload, checking, onSent) {
  const replying = state.replying;
  const roomId = state.active;
  state.sending = true;
  $("send-btn").disabled = true;
  if (checking) $("send-btn").textContent = "確認中";
  try {
    const { message } = await api(`/api/rooms/${enc(roomId)}/messages`, { method: "POST", ...(await makePayload()) });
    playSound("send");
    onSent();
    if (state.replying === replying) cancelReply();
    addMessage(message);
  } catch (e) {
    alert(e instanceof TypeError ? "送信できませんでした。ネットワーク接続を確認してください。" : e.message);
  } finally {
    state.sending = false;
    $("send-btn").disabled = !canPostTo(state.active);
    $("send-btn").textContent = state.editing ? "保存" : "送信";
  }
}

$("send-btn").addEventListener("click", sendMessage);

const bodyInput = $("mail-body");
function autoGrow() {
  bodyInput.style.height = "auto";
  bodyInput.style.height = Math.min(bodyInput.scrollHeight, 120) + "px";
}
bodyInput.addEventListener("input", autoGrow);

// ----- @を入力したときの候補 -----
const mentionList = el("ul", "mention-list hidden");
mentionList.id = "mention-list";
mentionList.setAttribute("role", "listbox");
mentionList.setAttribute("aria-label", "メンションする人");
$("compose-area").appendChild(mentionList);
const mentionPick = { names: [], index: 0, start: 0 };

function closeMentionList() {
  mentionPick.names = [];
  mentionList.classList.add("hidden");
}

function updateMentionList() {
  const room = state.rooms.get(state.active);
  const caret = bodyInput.selectionStart;
  const match = caret === bodyInput.selectionEnd && bodyInput.value.slice(0, caret).match(/(^|[^A-Za-z0-9_@.\/-])[@＠]([^\s@＠]{0,20})$/);
  if (!room || !match) return closeMentionList();
  const query = match[2].toLowerCase();
  const names = room.members.filter((n) => n !== state.me.username && !isBot(n) && matchesUser(n, query));
  if (!names.length) return closeMentionList();
  Object.assign(mentionPick, { names, index: 0, start: caret - query.length - 1 });
  renderMentionList();
}

function renderMentionList() {
  mentionList.replaceChildren(...mentionPick.names.map((name, i) => {
    const li = el("li");
    const btn = el("button", "user-row" + (i === mentionPick.index ? " selected" : ""));
    btn.type = "button";
    btn.tabIndex = -1;
    btn.setAttribute("role", "option");
    btn.setAttribute("aria-selected", String(i === mentionPick.index));
    const info = el("span", "user-row-info");
    info.append(setName(el("span", "user-row-name"), name), el("span", "user-row-status", `@${name}`));
    btn.append(avatarWithDot(name), info);
    btn.addEventListener("click", () => insertMention(name));
    li.appendChild(btn);
    return li;
  }));
  mentionList.classList.remove("hidden");
  mentionList.children[mentionPick.index]?.scrollIntoView({ block: "nearest" });
}

function insertMention(name) {
  bodyInput.setRangeText(`@${name} `, mentionPick.start, bodyInput.selectionStart, "end");
  closeMentionList();
  bodyInput.focus();
  autoGrow();
}

// 候補を開いている間のキー操作。処理したらtrue
function mentionKeydown(e) {
  const count = mentionPick.names.length;
  if (!count || e.isComposing || e.keyCode === 229) return false;
  if (e.key === "ArrowDown" || e.key === "ArrowUp") {
    mentionPick.index = (mentionPick.index + (e.key === "ArrowDown" ? 1 : count - 1)) % count;
    renderMentionList();
  } else if ((e.key === "Enter" || e.key === "Tab") && !e.shiftKey) {
    insertMention(mentionPick.names[mentionPick.index]);
  } else if (e.key === "Escape") {
    closeMentionList();
  } else return false;
  e.preventDefault();
  e.stopPropagation(); // Escで編集や返信まで取り消さない
  return true;
}

// 候補を押しても、入力欄からフォーカスを外さない
mentionList.addEventListener("mousedown", (e) => e.preventDefault());
bodyInput.addEventListener("input", updateMentionList);
bodyInput.addEventListener("click", updateMentionList);
bodyInput.addEventListener("keyup", (e) => {
  if (["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) updateMentionList();
});
bodyInput.addEventListener("blur", closeMentionList);

bodyInput.addEventListener("keydown", (e) => {
  if (mentionKeydown(e)) return;
  if (e.key === "Escape" && !e.isComposing) {
    cancelEdit();
    cancelReply();
  }
  // 日本語入力の変換確定のEnterでは送信しない
  if (e.key === "Enter" && !e.shiftKey && !e.isComposing && e.keyCode !== 229) {
    e.preventDefault();
    sendMessage();
  }
});

// ===== スタンプ =====
const stickerModal = $("sticker-modal");
const stickers = { list: [], enabled: true, managing: false, blob: null, busy: false };
const stickerUrl = (id) => `${API_BASE}/stickers/${enc(id)}`;
const stickerModalOpen = () => !stickerModal.classList.contains("hidden");

function openStickerModal() {
  stickers.managing = false;
  if (!stickers.busy) showStickerConfirm(null);
  $("sticker-message").textContent = "";
  stickerModal.classList.remove("hidden");
  renderStickers();
  loadStickers();
}

async function loadStickers() {
  try {
    const d = await api("/api/stickers");
    stickers.list = d.stickers;
    stickers.enabled = d.enabled;
    renderStickers();
  } catch (e) {
    $("sticker-message").textContent = e instanceof TypeError ? "読み込めませんでした。ネットワーク接続を確認してください。" : e.message;
  }
}

function renderStickers() {
  const grid = $("sticker-grid");
  const top = grid.scrollTop;
  const deletable = stickers.list.filter((s) => s.canDelete);
  if (!deletable.length) stickers.managing = false;
  const shown = stickers.managing ? deletable : stickers.list;
  grid.replaceChildren();
  if (!shown.length) grid.appendChild(el("p", "note", "スタンプはまだありません。"));
  for (const s of shown) {
    const btn = el("button", "sticker-item" + (stickers.managing ? " managing" : ""));
    btn.type = "button";
    btn.title = stickers.managing ? `削除する（登録: ${s.by}）` : `登録: ${s.by}`;
    btn.setAttribute("aria-label", stickers.managing ? "スタンプを削除" : "スタンプを送信");
    const img = el("img");
    img.src = stickerUrl(s.id);
    img.alt = "";
    img.loading = "lazy";
    btn.appendChild(img);
    btn.addEventListener("click", () => (stickers.managing ? removeSticker(s) : sendSticker(s)));
    grid.appendChild(btn);
  }
  grid.scrollTop = top;
  $("sticker-manage").classList.toggle("hidden", !deletable.length);
  $("sticker-manage").textContent = stickers.managing ? "削除を終える" : "削除する";
  $("sticker-manage").setAttribute("aria-pressed", String(stickers.managing));
  $("sticker-add").disabled = !stickers.enabled;
  if (!stickers.enabled) $("sticker-message").textContent = "画像チェックが設定されていないため、まだ登録できません。";
}

async function sendSticker(s) {
  if (!state.active || state.sending) return;
  const json = { sticker: s.id };
  if (state.replying) json.replyTo = state.replying.id;
  await postMessage(() => ({ json }), false, () => stickerModal.classList.add("hidden"));
}

async function removeSticker(s) {
  if (!confirm("このスタンプを削除しますか？\n全員が使えなくなり、送信済みのトークからも消えます。")) return;
  try {
    await api(`/api/stickers/${enc(s.id)}`, { method: "DELETE" });
    applyStickerChange({ deleted: s.id });
  } catch (e) {
    $("sticker-message").textContent = e.message;
    loadStickers();
  }
}

// 誰かがスタンプを登録・削除した
function applyStickerChange({ deleted }) {
  if (!deleted) {
    if (stickerModalOpen()) loadStickers();
    return;
  }
  stickers.list = stickers.list.filter((s) => s.id !== deleted);
  for (const list of state.msgs.values()) {
    for (const m of list) {
      if (m.sticker?.id !== deleted || m.sticker.deleted) continue;
      m.sticker.deleted = true;
      refreshRow(m);
    }
  }
  if (stickerModalOpen()) renderStickers();
}

// 登録前の確認画面を出す(blobがnullなら一覧に戻る)
function showStickerConfirm(blob, dataUrl) {
  stickers.blob = blob;
  $("sticker-browse").classList.toggle("hidden", !!blob);
  $("sticker-confirm").classList.toggle("hidden", !blob);
  $("sticker-error").textContent = "";
  if (blob) $("sticker-preview").src = dataUrl;
  else $("sticker-preview").removeAttribute("src");
}

// 縦横比と透明部分を保ったまま、512px以内のPNGにそろえる(動く画像は最初のコマだけになる)
async function makeSticker(file) {
  const img = await readImage(file);
  for (const max of [512, 384]) {
    const scale = Math.min(1, max / Math.max(img.width, img.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(img.width * scale));
    canvas.height = Math.max(1, Math.round(img.height * scale));
    const ctx = canvas.getContext("2d");
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const blob = await canvasToBlob(canvas, "image/png");
    // 細かい模様の画像はPNGだと大きくなるので、上限を超えたら縮める
    if (blob.size <= 1.4 * 1024 * 1024 || max === 384) return { blob, dataUrl: canvas.toDataURL("image/png") };
  }
}

$("sticker-add").addEventListener("click", () => $("sticker-input").click());
$("sticker-input").addEventListener("change", async (e) => {
  const file = e.target.files[0];
  e.target.value = "";
  if (!file) return;
  $("sticker-message").textContent = "";
  try {
    const { blob, dataUrl } = await makeSticker(file);
    showStickerConfirm(blob, dataUrl);
  } catch (err) {
    $("sticker-message").textContent = err.message;
  }
});
$("sticker-cancel").addEventListener("click", () => showStickerConfirm(null));
$("sticker-upload").addEventListener("click", async () => {
  if (!stickers.blob || stickers.busy) return;
  const fd = new FormData();
  fd.set("image", stickers.blob, "sticker.png");
  const setBusy = (on) => {
    stickers.busy = on;
    $("sticker-upload").disabled = $("sticker-cancel").disabled = on;
    $("sticker-upload").textContent = on ? "画像を確認中..." : "登録する";
  };
  setBusy(true);
  $("sticker-error").textContent = "";
  try {
    await api("/api/stickers", { method: "POST", form: fd });
    showStickerConfirm(null);
    $("sticker-message").textContent = "登録しました。";
    await loadStickers();
    $("sticker-grid").scrollTop = 0;
  } catch (e) {
    $("sticker-error").textContent = e instanceof TypeError ? "登録できませんでした。ネットワーク接続を確認してください。" : e.message;
  } finally {
    setBusy(false);
  }
});
$("sticker-manage").addEventListener("click", () => {
  stickers.managing = !stickers.managing;
  renderStickers();
});
$("sticker-close").addEventListener("click", () => stickerModal.classList.add("hidden"));

// ===== 友だち追加 =====
async function addFriend() {
  const input = $("friend-search");
  const result = $("search-result");
  const name = input.value.trim().toLowerCase();
  if (!name) return;
  if (handleEggCommand(name, "friend")) {
    input.value = "";
    result.textContent = "";
    return;
  }
  result.className = "note";
  result.textContent = "追加中...";
  try {
    const { roomId } = await api("/api/dm", { method: "POST", json: { username: name } });
    input.value = "";
    result.className = "note ok";
    result.textContent = `「${name}」とのトークを開きました。`;
    await loadBootstrap();
    openRoom(roomId);
  } catch (e) {
    result.className = "note ng";
    result.textContent = e.message;
  }
}
$("friend-form").addEventListener("submit", (e) => {
  e.preventDefault();
  addFriend();
});

// ===== グループ =====
const groupModal = $("group-modal");

function openGroupModal() {
  const box = $("group-member-checkboxes");
  box.replaceChildren();
  $("group-error").textContent = "";
  const friends = [...state.rooms.values()].filter((r) => r.kind === "dm").map(roomTitle).filter((f) => !isBot(f));
  if (friends.length === 0) {
    box.appendChild(el("span", "note", "友だちがいません。下の欄に直接IDを入力してください。"));
  } else {
    for (const f of friends) {
      const label = el("label");
      const cb = document.createElement("input");
      cb.type = "checkbox";
      cb.value = f;
      label.append(cb, document.createTextNode(" " + nameWithId(f)));
      box.appendChild(label);
    }
  }
  groupModal.classList.remove("hidden");
}

$("open-group-modal-btn").addEventListener("click", openGroupModal);
$("open-group-modal-btn-sub").addEventListener("click", openGroupModal);
$("close-group-modal-btn").addEventListener("click", () => groupModal.classList.add("hidden"));

$("create-group-confirm-btn").addEventListener("click", async () => {
  const name = $("group-name-input").value.trim();
  const members = [...document.querySelectorAll("#group-member-checkboxes input:checked")].map((cb) => cb.value);
  members.push(...$("group-extra-members").value.split(/[,、\s]+/).filter(Boolean));
  $("group-error").textContent = "";
  try {
    const { roomId } = await api("/api/groups", { method: "POST", json: { name, members } });
    $("group-name-input").value = "";
    $("group-extra-members").value = "";
    groupModal.classList.add("hidden");
    await loadBootstrap();
    openRoom(roomId);
  } catch (e) {
    $("group-error").textContent = e.message;
  }
});

$("group-icon-input").addEventListener("change", async (e) => {
  const file = e.target.files[0];
  e.target.value = "";
  if (!file || !state.active) return;
  try {
    const roomId = state.active;
    const fd = new FormData();
    fd.set("image", await canvasToBlob(await makeIcon(file), "image/jpeg", 0.92), "icon.jpg");
    await api(`/api/rooms/${enc(roomId)}/icon`, { method: "PUT", form: fd });
  } catch (err) {
    alert(err.message);
  }
});

// ----- メンバー追加 -----
const addMemberModal = $("add-member-modal");
const addMember = { roomId: null, selected: new Set(), busy: false };

function openAddMemberModal() {
  const r = state.rooms.get(state.active);
  if (!r || r.kind !== "group") return;
  addMember.roomId = r.id;
  addMember.selected.clear();
  $("add-member-search").value = "";
  $("add-member-error").textContent = "";
  renderAddMember();
  addMemberModal.classList.remove("hidden");
  $("add-member-search").focus();
}

function toggleAddMember(name) {
  if (addMember.busy) return;
  if (!addMember.selected.delete(name)) addMember.selected.add(name);
  $("add-member-error").textContent = "";
  renderAddMember();
}

function renderAddMember() {
  const r = state.rooms.get(addMember.roomId);
  if (!r) return;
  const query = $("add-member-search").value.trim().toLowerCase();
  const friends = [...state.rooms.values()].filter((x) => x.kind === "dm").map(roomTitle).filter((f) => !isBot(f)).sort();

  const chips = $("add-member-chips");
  chips.replaceChildren();
  for (const name of addMember.selected) {
    const chip = el("button", "member-chip", `${displayName(name)} ×`);
    chip.type = "button";
    chip.title = `${nameWithId(name)} の選択を解除`;
    chip.addEventListener("click", () => toggleAddMember(name));
    chips.appendChild(chip);
  }

  const list = $("add-member-list");
  const top = list.scrollTop;
  list.replaceChildren();
  const addRow = (name, avatar, note) => {
    const joined = r.members.includes(name);
    const selected = addMember.selected.has(name);
    const li = el("li");
    const btn = el("button", "user-row" + (selected ? " selected" : ""));
    btn.type = "button";
    btn.dataset.user = name;
    btn.disabled = joined;
    btn.setAttribute("aria-pressed", String(selected));
    const info = el("span", "user-row-info");
    info.append(setListName(el("span", "user-row-name"), name), el("span", "user-row-status", `@${name} ・ ${joined ? "参加済み" : note}`));
    btn.append(avatar, info, el("span", "check-mark", selected ? "✓" : ""));
    btn.addEventListener("click", () => toggleAddMember(name));
    li.appendChild(btn);
    list.appendChild(li);
  };
  for (const name of friends) if (matchesUser(name, query)) addRow(name, avatarWithDot(name), presenceText(name));
  // 友だちにいないIDは、入力した文字をそのまま候補に出す(状態は分からないので丸は付けない)
  if (/^[a-z0-9_-]{3,20}$/.test(query) && !friends.includes(query)) {
    const avatar = el("span", "avatar-circle");
    setAvatar(avatar, query, state.users[query]);
    addRow(query, avatar, "このIDのユーザーを追加");
  }
  if (!list.children.length) {
    list.appendChild(el("li", "note", query ? "一致する友だちがいません。IDは半角英数字3文字以上で入力してください。" : "友だちがいません。追加する人のIDを入力してください。"));
  }
  list.scrollTop = top;

  const n = addMember.selected.size;
  $("add-member-submit").textContent = addMember.busy ? "追加中..." : n ? `${n}人を追加` : "追加";
  $("add-member-submit").disabled = addMember.busy || n === 0;
}

$("add-member-search").addEventListener("input", renderAddMember);
$("add-member-search").addEventListener("keydown", (e) => {
  if (e.key !== "Enter" || e.isComposing || e.keyCode === 229) return;
  e.preventDefault(); // Enterは送信ではなく、候補の選択に使う
  const name = e.target.value.trim().toLowerCase();
  if (!name) return;
  const rows = [...$("add-member-list").querySelectorAll(".user-row:not(:disabled)")];
  const target = rows.find((row) => row.dataset.user === name) || (rows.length === 1 ? rows[0] : null);
  if (!target) return;
  e.target.value = "";
  if (addMember.selected.has(target.dataset.user)) renderAddMember();
  else toggleAddMember(target.dataset.user);
});
$("add-member-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (addMember.busy || !addMember.selected.size) return;
  addMember.busy = true;
  $("add-member-error").textContent = "";
  renderAddMember();
  try {
    await api(`/api/rooms/${enc(addMember.roomId)}/members`, { method: "POST", json: { members: [...addMember.selected] } });
    addMemberModal.classList.add("hidden");
    loadBootstrap().catch(() => {});
  } catch (err) {
    $("add-member-error").textContent = err instanceof TypeError ? "追加できませんでした。ネットワーク接続を確認してください。" : err.message;
  } finally {
    addMember.busy = false;
    renderAddMember();
  }
});
$("add-member-cancel").addEventListener("click", () => addMemberModal.classList.add("hidden"));
$("add-member-btn").addEventListener("click", openAddMemberModal);

// ----- メンバー一覧 -----
const membersModal = $("members-modal");

function renderMembersModal() {
  if (membersModal.classList.contains("hidden")) return;
  const r = state.rooms.get(state.active);
  if (!r || r.kind !== "group") return;
  $("members-title").textContent = `${r.name} (${r.members.length})`;
  renderUserRows($("members-list"), r.members);
}

// ユーザーの一覧を表示する(自分 → オンライン → オフラインの順)
function renderUserRows(list, names) {
  const top = list.scrollTop;
  list.replaceChildren();
  const me = state.me.username;
  const rank = (u) => (u === me ? 0 : isOnline(u) ? 1 : 2);
  for (const name of [...names].sort((a, b) => rank(a) - rank(b) || displayName(a).localeCompare(displayName(b), "ja"))) {
    const li = el("li");
    const btn = el("button", "user-row");
    btn.type = "button";
    const info = el("span", "user-row-info");
    info.append(setListName(el("span", "user-row-name"), name, name === me ? "（自分）" : ""), el("span", "user-row-status", `@${name} ・ ${presenceText(name)}`));
    btn.append(avatarWithDot(name), info);
    btn.addEventListener("click", () => openUserModal(name));
    li.appendChild(btn);
    list.appendChild(li);
  }
  list.scrollTop = top;
}

// ----- 既読した人・リアクションした人の一覧 -----
const readersModal = $("readers-modal");
let readersMessage = null;
let readersEmoji = null; // nullなら既読の一覧

function openReadersModal(m, emoji = null) {
  readersMessage = m;
  readersEmoji = emoji;
  readersModal.classList.remove("hidden");
  renderReadersModal();
}

function renderReadersModal() {
  if (readersModal.classList.contains("hidden") || !readersMessage) return;
  const readers = readersEmoji
    ? readersMessage.reactions?.find((r) => r.emoji === readersEmoji)?.users || []
    : readersOf(readersMessage);
  if (readersEmoji && !readers.length) return readersModal.classList.add("hidden"); // 全員が外した
  $("readers-title").textContent = `${readersEmoji || "既読"} ${readers.length}人`;
  $("readers-message").textContent = messageSummary(readersMessage);
  renderUserRows($("readers-list"), readers);
}

$("readers-close-btn").addEventListener("click", () => readersModal.classList.add("hidden"));

$("room-info-btn").addEventListener("click", () => {
  const r = state.rooms.get(state.active);
  if (!r) return;
  if (r.kind === "dm") return openUserModal(roomTitle(r));
  membersModal.classList.remove("hidden");
  renderMembersModal();
});
$("members-close-btn").addEventListener("click", () => membersModal.classList.add("hidden"));
$("members-add-btn").addEventListener("click", openAddMemberModal);
$("members-leave-btn").addEventListener("click", () => $("leave-group-btn").click());

// ----- 転送 -----
const MAX_FORWARD_TARGETS = 10; // hub.js と同じにする
const forwardModal = $("forward-modal");
const forward = { message: null, selected: new Set(), sending: false };

function openForwardModal(m) {
  forward.message = m;
  forward.selected.clear();
  $("forward-search").value = "";
  $("forward-error").textContent = "";
  $("forward-preview").textContent = messageSummary(m);
  forwardModal.classList.remove("hidden");
  renderForwardList();
}

function closeForwardModal() {
  forwardModal.classList.add("hidden");
  forward.message = null;
}

function renderForwardList() {
  const list = $("forward-list");
  const top = list.scrollTop;
  const query = $("forward-search").value.trim().toLowerCase();
  list.replaceChildren();
  // 送信できないトーク(ブロック中・公式Bot)は出さない。新しい順
  const rooms = [...state.rooms.values()]
    .filter((r) => canPostTo(r.id))
    .filter((r) => !query || [r.kind === "group" ? r.name : displayName(roomTitle(r)), roomTitle(r)].some((t) => t.toLowerCase().includes(query)))
    .sort((a, b) => (b.last?.createdAt || 0) - (a.last?.createdAt || 0));
  for (const r of rooms) {
    const li = el("li");
    const btn = el("button", "user-row" + (forward.selected.has(r.id) ? " selected" : ""));
    btn.type = "button";
    btn.setAttribute("aria-pressed", String(forward.selected.has(r.id)));
    const info = roomAvatarInfo(r);
    const avatar = el("span", "avatar-circle small-avatar" + (r.kind === "group" ? " group" : ""));
    setAvatar(avatar, roomTitle(r), info.url, r.kind === "group");
    const name = el("span", "user-row-name");
    if (r.kind === "group") name.textContent = r.name;
    else setListName(name, roomTitle(r));
    const text = el("span", "user-row-info");
    text.append(name);
    btn.append(avatar, text, el("span", "check-mark", forward.selected.has(r.id) ? "✓" : ""));
    btn.addEventListener("click", () => {
      if (!forward.selected.delete(r.id)) {
        if (forward.selected.size >= MAX_FORWARD_TARGETS) {
          $("forward-error").textContent = `一度に転送できるのは${MAX_FORWARD_TARGETS}件までです。`;
          return;
        }
        forward.selected.add(r.id);
      }
      $("forward-error").textContent = "";
      renderForwardList();
    });
    li.appendChild(btn);
    list.appendChild(li);
  }
  if (!rooms.length) list.appendChild(el("li", "note empty-note", "転送できるトークがありません。"));
  list.scrollTop = top;
  updateForwardButton();
}

function updateForwardButton() {
  const n = forward.selected.size;
  $("forward-send").disabled = !n || forward.sending;
  $("forward-send").textContent = forward.sending ? "送信中" : n ? `送信 (${n})` : "送信";
}

async function sendForward() {
  const m = forward.message;
  if (!m || forward.sending || !forward.selected.size) return;
  forward.sending = true;
  updateForwardButton();
  try {
    const { sent, failed } = await api(`/api/rooms/${enc(m.roomId)}/messages/${m.id}/forward`, { method: "POST", json: { rooms: [...forward.selected] } });
    if (sent.length) playSound("send");
    for (const message of sent) addMessage(message);
    if (forward.message !== m) return; // 閉じたあと
    if (!failed.length) return closeForwardModal();
    // 失敗した転送先だけ選んだまま残す
    forward.selected = new Set(failed.map((f) => f.roomId));
    renderForwardList();
    $("forward-error").textContent = `${failed.length}件に転送できませんでした: ${failed[0].error}`;
  } catch (e) {
    $("forward-error").textContent = e instanceof TypeError ? "転送できませんでした。ネットワーク接続を確認してください。" : e.message;
  } finally {
    forward.sending = false;
    updateForwardButton();
  }
}

$("message-forward").addEventListener("click", () => {
  const m = menuMessage;
  closeMessageMenu();
  if (m) openForwardModal(m);
});
$("forward-search").addEventListener("input", renderForwardList);
$("forward-send").addEventListener("click", sendForward);
$("forward-close").addEventListener("click", closeForwardModal);

// ----- 公式アカウントからの送信(管理者) -----
const officialModal = $("official-modal");
const official = { owner: null, users: [], selected: new Set(), sending: false, confirming: false, seq: 0 };

const officialAudience = () => document.querySelector('input[name="official-audience"]:checked').value;
const officialFail = (e) => { $("official-error").textContent = e instanceof TypeError ? "ネットワーク接続を確認してください。" : e.message; };
const officialSummary = (h) => h.subject || h.body || `📎 ${h.fileName ?? ""}`;

function resetOfficialForm() {
  $("official-subject").value = "";
  $("official-body").value = "";
  $("official-file").value = "";
  $("official-search").value = "";
  official.selected.clear();
  document.querySelector('input[name="official-audience"][value="all"]').checked = true;
}

async function openOfficialModal() {
  if (!state.me?.admin) return;
  if (official.owner !== state.me.username) {
    resetOfficialForm();
    official.owner = state.me.username;
  }
  officialModal.classList.remove("hidden");
  showOfficialMain();
  try {
    official.users = (await api("/api/admin/official/users")).users;
    renderOfficialUsers();
  } catch (e) {
    officialFail(e);
  }
}

function showOfficialMain() {
  official.seq++;
  $("official-title").textContent = "公式アカウントから送信";
  $("official-back").classList.add("hidden");
  $("official-detail").classList.add("hidden");
  $("official-compose").classList.remove("hidden");
  $("official-error").textContent = "";
  $("official-status").textContent = "";
  renderOfficialUsers();
  loadOfficialHistory();
}

function updateOfficialSend() {
  official.confirming = false;
  const all = officialAudience() === "all";
  const n = all ? official.users.length : official.selected.size;
  $("official-picker").classList.toggle("hidden", all);
  $("official-send").disabled = official.sending || !n;
  $("official-send").textContent = official.sending ? "送信中" : `${all ? "全員" : "選んだ人"}に送信 (${n}人)`;
}

function renderOfficialUsers() {
  const query = $("official-search").value.trim().toLowerCase();
  const box = $("official-users");
  box.replaceChildren();
  for (const u of official.users) {
    if (query && !u.username.includes(query) && !u.name.toLowerCase().includes(query)) continue;
    const label = el("label");
    const check = el("input");
    check.type = "checkbox";
    check.checked = official.selected.has(u.username);
    check.addEventListener("change", () => {
      if (check.checked) official.selected.add(u.username);
      else official.selected.delete(u.username);
      updateOfficialSend();
    });
    label.append(check, ` ${u.name} (@${u.username})`);
    box.appendChild(label);
  }
  updateOfficialSend();
}

async function loadOfficialHistory() {
  const seq = official.seq;
  try {
    const { history } = await api("/api/admin/official");
    if (seq !== official.seq) return;
    const box = $("official-history");
    box.replaceChildren();
    if (!history.length) box.appendChild(el("p", "note", "まだ送信していません。"));
    for (const h of history) {
      const row = el("button", "user-row recovery-row");
      row.type = "button";
      const info = el("span", "user-row-info");
      info.append(
        el("span", "user-row-name", officialSummary(h)),
        el("span", "user-row-status", `${new Date(h.createdAt).toLocaleString("ja-JP")} ・ ${h.audience === "all" ? "全員" : "選んだ人"} ・ 送信者 @${h.sentBy}`)
      );
      row.append(info, el("span", "recovery-state", `既読 ${h.read}/${h.total}`));
      row.addEventListener("click", () => showOfficialDetail(h.id));
      box.appendChild(row);
    }
  } catch (e) {
    officialFail(e);
  }
}

async function showOfficialDetail(id) {
  const seq = ++official.seq;
  $("official-error").textContent = "";
  try {
    const d = await api(`/api/admin/official/${id}`);
    if (seq !== official.seq) return;
    $("official-title").textContent = `既読 ${d.read}/${d.total}`;
    $("official-back").classList.remove("hidden");
    $("official-compose").classList.add("hidden");
    const box = $("official-detail");
    box.classList.remove("hidden");
    box.replaceChildren();
    if (d.subject) box.appendChild(el("p", "recovery-line", `件名: ${d.subject}`));
    if (d.body) box.appendChild(el("p", "recovery-line", d.body));
    if (d.fileName) box.appendChild(el("p", "note", `📎 ${d.fileName}`));
    const reload = el("button", "header-btn", "最新の状態にする");
    reload.type = "button";
    reload.addEventListener("click", () => showOfficialDetail(id));
    const remove = el("button", "header-btn danger-btn", "全員のトークから削除する");
    remove.type = "button";
    remove.addEventListener("click", async () => {
      // 誤操作防止: 1回目は確認表示に切り替え、2回目で削除する
      if (!remove.dataset.confirm) {
        remove.dataset.confirm = "1";
        remove.textContent = `もう一度押すと削除します (${d.total}人)`;
        return;
      }
      remove.disabled = true;
      try {
        const { count } = await api(`/api/admin/official/${id}`, { method: "DELETE" });
        if (seq !== official.seq) return;
        showOfficialMain();
        $("official-status").textContent = `${count}人のトークから削除しました。`;
      } catch (e) {
        remove.disabled = false;
        officialFail(e);
      }
    });
    const actions = el("div", "official-actions");
    actions.append(reload, remove);
    box.appendChild(actions);
    for (const r of d.recipients) {
      const row = el("div", "user-row recovery-row");
      const info = el("span", "user-row-info");
      info.append(el("span", "user-row-name", r.name), el("span", "user-row-status", `@${r.username}`));
      row.append(info, el("span", "recovery-state " + (r.read ? "done" : ""), r.read ? "既読" : "未読"));
      box.appendChild(row);
    }
  } catch (e) {
    officialFail(e);
  }
}

async function sendOfficial() {
  if (official.sending) return;
  const body = $("official-body").value.trim();
  const subject = $("official-subject").value.trim();
  const file = $("official-file").files[0];
  const audience = officialAudience();
  const users = [...official.selected];
  $("official-error").textContent = "";
  $("official-status").textContent = "";
  if (!body && !file) return officialFail(new Error("メッセージが空です。"));
  // 誤送信防止: 1回目は確認表示に切り替え、2回目で送る
  if (!official.confirming) {
    official.confirming = true;
    $("official-send").textContent = `もう一度押すと送信します (${audience === "all" ? official.users.length : users.length}人)`;
    return;
  }
  official.sending = true;
  updateOfficialSend();
  try {
    const fd = new FormData();
    fd.set("body", body);
    fd.set("subject", subject);
    fd.set("audience", audience);
    if (audience === "users") fd.set("users", JSON.stringify(users));
    const sendable = file && (await toSendable(file));
    if (sendable && sendable.size > state.limits.plainFile) fd.set("upload", await uploadLargeFile(sendable));
    else if (sendable) fd.set("file", sendable);
    const { count } = await api("/api/admin/official", { method: "POST", form: fd });
    resetOfficialForm();
    renderOfficialUsers();
    $("official-status").textContent = `${count}人に送信しました。`;
    loadOfficialHistory();
  } catch (e) {
    officialFail(e);
  } finally {
    official.sending = false;
    updateOfficialSend();
    $("send-btn").textContent = state.editing ? "保存" : "送信"; // 大きいファイルの進み具合の表示を戻す
  }
}

$("open-official-btn").addEventListener("click", openOfficialModal);
$("official-back").addEventListener("click", showOfficialMain);
$("official-close").addEventListener("click", () => officialModal.classList.add("hidden"));
$("official-search").addEventListener("input", renderOfficialUsers);
$("official-send").addEventListener("click", sendOfficial);
for (const radio of document.querySelectorAll('input[name="official-audience"]')) radio.addEventListener("change", updateOfficialSend);
// 内容を変えたら、確認からやり直す
for (const id of ["official-subject", "official-body", "official-file"]) $(id).addEventListener("input", updateOfficialSend);

// ----- ユーザー情報 -----
const userModal = $("user-modal");
let userModalName = null;

function openUserModal(name) {
  userModalName = name;
  $("user-modal-error").textContent = "";
  userModal.classList.remove("hidden");
  renderUserModal();
}

function renderUserModal() {
  if (userModal.classList.contains("hidden") || !userModalName) return;
  const name = userModalName;
  const isMe = name === state.me.username;
  const bot = isBot(name);
  const online = isOnline(name);
  setAvatar($("user-modal-avatar"), name, state.users[name]);
  updateDot($("user-modal-dot"), name);
  $("user-modal-dot").classList.toggle("hidden", bot);
  setListName($("user-modal-name"), name, isMe ? "（自分）" : "");
  $("user-modal-id").textContent = `ID: ${name}`;
  $("user-modal-status").textContent = bot ? "公式アカウント" : online ? "オンライン" : "オフライン";
  $("user-modal-status").classList.toggle("online", online);
  $("user-modal-lastseen").textContent = online || bot ? "" : lastSeenText(name);
  $("user-modal-talk").classList.toggle("hidden", isMe || bot);
  $("user-modal-block").classList.toggle("hidden", isMe || bot);
  $("user-modal-block").textContent = state.blocks.includes(name) ? "ブロック解除" : "ブロック";
  $("user-modal-penalty").classList.toggle("hidden", isMe || bot || !state.me.admin);
}

$("user-modal-close").addEventListener("click", () => userModal.classList.add("hidden"));
// 管理者: そのユーザーのペナルティ画面を開く
$("user-modal-penalty").addEventListener("click", () => {
  const name = userModalName;
  userModal.classList.add("hidden");
  openPenaltyModal(name);
});
$("user-modal-talk").addEventListener("click", async () => {
  try {
    const { roomId } = await api("/api/dm", { method: "POST", json: { username: userModalName } });
    if (!state.rooms.has(roomId)) await loadBootstrap();
    userModal.classList.add("hidden");
    membersModal.classList.add("hidden");
    readersModal.classList.add("hidden");
    if (state.active !== roomId) openRoom(roomId);
  } catch (e) {
    $("user-modal-error").textContent = e.message;
  }
});
$("user-modal-block").addEventListener("click", async () => {
  const name = userModalName;
  const blocked = state.blocks.includes(name);
  if (!blocked && !confirm(`「${nameWithId(name)}」をブロックしますか？\n相手からのメッセージは届かなくなります（相手には通知されません）。`)) return;
  try {
    await setBlock(name, !blocked);
  } catch (e) {
    $("user-modal-error").textContent = e.message;
  }
});

$("leave-group-btn").addEventListener("click", async () => {
  const r = state.rooms.get(state.active);
  if (!r || !confirm(`「${r.name}」から退出しますか？`)) return;
  try {
    await api(`/api/rooms/${enc(r.id)}/leave`, { method: "POST" });
    state.msgs.delete(r.id);
    closeRoom();
    await loadBootstrap();
  } catch (e) {
    alert(e.message);
  }
});

// ===== プロフィール =====
const profileModal = $("profile-modal");

function updateMyAvatarUI() {
  if (!state.me) return;
  setAvatar($("my-avatar-icon"), state.me.username, state.me.avatar);
  setAvatar($("profile-preview-avatar"), state.me.username, state.me.avatar);
  setAvatar($("settings-nav-avatar"), state.me.username, state.me.avatar);
}

// 設定は、左の項目を押すと右の内容が切り替わる。狭い画面では、項目の一覧と内容を1つずつ表示する
function showSettingsPanel(name) {
  for (const button of document.querySelectorAll(".settings-nav button")) {
    if (button.dataset.panel === name) {
      button.setAttribute("aria-current", "page");
      $("settings-title").textContent = button.textContent;
    } else button.removeAttribute("aria-current");
  }
  for (const panel of document.querySelectorAll(".settings-panel")) panel.classList.toggle("hidden", panel.dataset.panel !== name);
  $("settings-box").classList.add("in-panel");
  $("settings-scroll").scrollTop = 0;
  if (name === "admin") {
    $("admin-error").textContent = "";
    loadAdminSettings();
  }
  if (name === "invite") loadInvites();
  if (name === "standing") refreshStanding();
  if (name === "security") loadTwoFactor();
}

// panelを省くと、PCではプロフィール、狭い画面では項目の一覧を開く
function openSettings(panel) {
  updateMyAvatarUI();
  $("name-input").value = state.me.name || state.me.username;
  for (const id of ["pw-message", "name-message", "avatar-message", "eugenol-message"]) $(id).textContent = "";
  for (const error of document.querySelectorAll(".setting-error")) error.textContent = "";
  showSettingsPanel(panel || "profile");
  $("settings-box").classList.toggle("in-panel", !!panel);
  profileModal.classList.remove("hidden");
}

$("open-profile-modal-btn").addEventListener("click", () => openSettings());
$("close-profile-modal-btn").addEventListener("click", () => profileModal.classList.add("hidden"));
$("settings-back").addEventListener("click", () => $("settings-box").classList.remove("in-panel"));
document.querySelector(".settings-nav").addEventListener("click", (e) => {
  const button = e.target.closest("button");
  if (button) showSettingsPanel(button.dataset.panel);
});
// イースターエッグ: 項目の下の、何もない灰色のところを2回クリックすると移動する
document.querySelector(".settings-nav").addEventListener("dblclick", (e) => {
  if (e.target === e.currentTarget) location.href = "https://get.rec877.com/get/tmp/img_tmp.png";
});

// canvasがnullなら初期アイコンに戻す
async function saveAvatar(canvas) {
  let payload = { json: { avatar: null } };
  let avatarThumb = null;
  if (canvas) {
    avatarThumb = await makeNotificationAvatar(canvas.toDataURL("image/png"));
    const fd = new FormData();
    fd.set("image", await canvasToBlob(canvas, "image/jpeg", 0.92), "avatar.jpg");
    if (avatarThumb) fd.set("avatarThumb", avatarThumb);
    payload = { form: fd };
  }
  const { avatar } = await api("/api/me/avatar", { method: "PUT", ...payload });
  state.me.avatar = avatar;
  state.users[state.me.username] = avatar;
  updateMyAvatarUI();
}

$("name-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const msg = $("name-message");
  $("name-save").disabled = true;
  try {
    const { name } = await api("/api/me/name", { method: "PUT", json: { name: $("name-input").value } });
    state.me.name = state.names[state.me.username] = name;
    $("name-input").value = name;
    renderMyName();
    updateMyAvatarUI();
    renderRoomList();
    msg.className = "note ok";
    msg.textContent = "名前を変更しました。";
  } catch (err) {
    msg.className = "note ng";
    msg.textContent = err instanceof TypeError ? "変更できませんでした。ネットワーク接続を確認してください。" : err.message;
  } finally {
    $("name-save").disabled = false;
  }
});

function makeNotificationAvatar(avatar) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement("canvas");
      const size = 48;
      canvas.width = canvas.height = size;
      const ctx = canvas.getContext("2d");
      ctx.imageSmoothingQuality = "high";
      const min = Math.min(img.width, img.height);
      ctx.drawImage(img, (img.width - min) / 2, (img.height - min) / 2, min, min, 0, 0, size, size);
      for (const quality of [0.45, 0.3, 0.2]) {
        const thumb = canvas.toDataURL("image/jpeg", quality);
        if (thumb.length <= 2000) return resolve(thumb);
      }
      resolve(null);
    };
    img.onerror = () => resolve(avatar.length <= 2000 ? avatar : null);
    img.src = avatar;
  });
}

$("my-avatar-input").addEventListener("change", async (e) => {
  const file = e.target.files[0];
  e.target.value = "";
  if (!file) return;
  const msg = $("avatar-message");
  msg.className = "note";
  msg.textContent = "画像を確認中...";
  try {
    await saveAvatar(await makeIcon(file));
    msg.className = "note ok";
    msg.textContent = "アイコンを変更しました。";
  } catch (err) {
    msg.className = "note ng";
    msg.textContent = err instanceof TypeError ? "変更できませんでした。ネットワーク接続を確認してください。" : err.message;
  }
});

$("reset-avatar-btn").addEventListener("click", () => saveAvatar(null).catch((err) => alert(err.message)));

$("pw-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const msg = $("pw-message");
  msg.className = "note";
  try {
    await api("/api/me/password", {
      method: "POST",
      json: { current: $("pw-current").value, next: $("pw-next").value },
    });
    $("pw-current").value = "";
    $("pw-next").value = "";
    msg.className = "note ok";
    msg.textContent = "パスワードを変更しました。他の端末はログアウトされます。";
  } catch (e) {
    msg.className = "note ng";
    msg.textContent = e.message;
  }
});

// ===== 2段階認証 =====
const twofa = { status: null, secret: null, seq: 0 };

function clearTwoFactorUI() {
  twofa.status = twofa.secret = null;
  twofa.seq++;
  $("twofa-body").replaceChildren();
  $("backup-codes").textContent = "";
}

async function loadTwoFactor() {
  const seq = ++twofa.seq;
  $("twofa-body").replaceChildren(el("p", "note", "読み込み中..."));
  try {
    const status = await api("/api/me/2fa");
    if (seq === twofa.seq) renderTwoFactor(status);
  } catch (e) {
    if (seq === twofa.seq) $("twofa-body").replaceChildren(el("p", "error", e.message));
  }
}

const twofaError = (e) => (e instanceof TypeError ? "通信できませんでした。ネットワーク接続を確認してください。" : e.message);

function twofaInput(form, labelText, props) {
  const label = el("label", null, labelText);
  const input = Object.assign(el("input"), props);
  input.id = `twofa-${form.childElementCount}-${props.name}`;
  label.htmlFor = input.id;
  form.append(label, input);
  return input;
}

// パスワードと、有効ならコードを入力してもらうフォーム。onSubmit には入力内容を渡す
function twofaForm({ title, note, submit, danger, needName, onSubmit }) {
  const form = el("form", "set-form twofa-form");
  form.append(el("h4", null, title));
  if (note) form.append(el("p", "note", note));
  const name = needName ? twofaInput(form, "認証アプリの名前（見分けるためのメモ）", { type: "text", name: "name", maxLength: 30, placeholder: "例: スマホのGoogle Authenticator" }) : null;
  const password = twofaInput(form, "パスワード", { type: "password", name: "password", autocomplete: "current-password", maxLength: 128, required: true });
  const code = twofa.status.enabled
    ? twofaInput(form, "登録済みの認証アプリのコード、またはバックアップコード", { type: "text", name: "code", autocomplete: "one-time-code", maxLength: 20, required: true })
    : null;
  const button = el("button", danger ? "danger-solid" : "", submit);
  button.type = "submit";
  const cancel = el("button", "secondary", "やめる");
  cancel.type = "button";
  cancel.addEventListener("click", () => renderTwoFactor(twofa.status));
  const error = el("p", "error");
  error.setAttribute("role", "alert");
  const row = el("div", "twofa-actions");
  row.append(button, cancel);
  form.append(row, error);
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    button.disabled = true;
    error.textContent = "";
    try {
      await onSubmit({ name: name?.value, password: password.value, code: code?.value });
    } catch (err) {
      error.textContent = twofaError(err);
    } finally {
      button.disabled = false;
    }
  });
  $("twofa-body").replaceChildren(form);
  (name || password).focus();
}

function renderTwoFactor(status) {
  twofa.status = status;
  twofa.secret = null;
  const body = $("twofa-body");
  body.replaceChildren();
  body.appendChild(el("p", "twofa-state" + (status.enabled ? " on" : ""), status.enabled ? "✓ 2段階認証は有効です" : "2段階認証は無効です"));
  const button = (text, className, onClick) => {
    const b = el("button", className, text);
    b.type = "button";
    b.addEventListener("click", onClick);
    return b;
  };
  if (!status.enabled) {
    body.append(
      el("p", "note", "ログインのときに、パスワードに加えて認証アプリ（Google Authenticator、Microsoft Authenticatorなど）のコードを求めるようにします。"),
      button("2段階認証を設定する", "", showTwoFactorWarning)
    );
    return;
  }

  body.appendChild(el("h4", null, `認証アプリ（${status.devices.length}/${status.maxDevices}）`));
  if (status.devices.length === 1)
    body.appendChild(el("p", "recovery-warn", "認証アプリが1つだけです。端末をなくしたときに備えて、別の端末やアプリも登録することをおすすめします。"));
  const list = el("ul", "block-list");
  for (const d of status.devices) {
    const li = el("li", "block-item");
    const info = el("span", "user-row-info");
    info.append(el("span", "user-row-name", d.name), el("span", "user-row-status", `登録: ${lastSeenYearFmt.format(new Date(d.createdAt))}`));
    li.append(info, button("削除", "header-btn danger-btn", () => {
      const last = status.devices.length === 1;
      twofaForm({
        title: `「${d.name}」を削除`,
        note: last ? "最後の認証アプリです。削除すると2段階認証が無効になり、バックアップコードも使えなくなります。" : "このアプリのコードは使えなくなります。",
        submit: last ? "削除して無効にする" : "削除する",
        danger: true,
        onSubmit: async (values) => {
          const res = await api(`/api/me/2fa/devices/${enc(d.id)}`, { method: "DELETE", json: values });
          renderTwoFactor(res.status);
        },
      });
    }));
    list.appendChild(li);
  }
  body.appendChild(list);
  if (status.devices.length < status.maxDevices) body.appendChild(button("認証アプリを追加", "", startTotpSetup));

  body.appendChild(el("h4", null, "バックアップコード"));
  body.appendChild(el("p", status.backupLeft <= 3 ? "recovery-warn" : "note", `認証アプリが使えないときに、1つにつき1回だけ使えます。残り ${status.backupLeft}個`));
  body.appendChild(button("作り直す", "header-btn", () => twofaForm({
    title: "バックアップコードを作り直す",
    note: "今までのバックアップコードは、すべて使えなくなります。",
    submit: "作り直す",
    onSubmit: async (values) => {
      const res = await api("/api/me/2fa/backup", { method: "POST", json: values });
      renderTwoFactor(res.status);
      showBackupCodes(res.backupCodes);
    },
  })));

  body.appendChild(el("h4", null, "無効にする"));
  body.appendChild(button("2段階認証を無効にする", "header-btn danger-btn", () => twofaForm({
    title: "2段階認証を無効にする",
    note: "パスワードだけでログインできるようになります。登録した認証アプリとバックアップコードは、すべて削除されます。",
    submit: "無効にする",
    danger: true,
    onSubmit: async (values) => {
      const res = await api("/api/me/2fa/disable", { method: "POST", json: values });
      renderTwoFactor(res.status);
    },
  })));
}

// ----- 有効にする前の警告 -----
function showTwoFactorWarning() {
  $("twofa-agree").checked = false;
  $("twofa-warning-ok").disabled = true;
  $("twofa-warning-modal").classList.remove("hidden");
}
$("twofa-agree").addEventListener("change", (e) => { $("twofa-warning-ok").disabled = !e.target.checked; });
$("twofa-warning-cancel").addEventListener("click", () => $("twofa-warning-modal").classList.add("hidden"));
$("twofa-warning-ok").addEventListener("click", () => {
  $("twofa-warning-modal").classList.add("hidden");
  startTotpSetup();
});

function startTotpSetup() {
  twofaForm({
    title: "認証アプリを登録（1/2）",
    note: "本人確認のため、パスワードを入力してください。",
    submit: "次へ",
    needName: true,
    onSubmit: async (values) => {
      const res = await api("/api/me/2fa/setup", { method: "POST", json: values });
      showTotpConfirm(res);
    },
  });
}

// QRコードを描くライブラリは、使うときだけ読み込む(秘密の鍵は外部に送らず、この画面の中で描く)
let qrLibrary = null;
function loadQrLibrary() {
  qrLibrary ||= new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "https://cdn.jsdelivr.net/npm/qrcode-generator@1.4.4/qrcode.js";
    script.integrity = "sha384-8FWZA6BGMXhsfO+BLtrJK0We6gg5o1JyO8xQm6peWDEUs17ACA5ziE/NIAkl9z2k";
    script.crossOrigin = "anonymous";
    script.onload = () => resolve(window.qrcode);
    script.onerror = () => {
      qrLibrary = null;
      reject(new Error("QRコードを読み込めませんでした。"));
    };
    document.head.appendChild(script);
  });
  return qrLibrary;
}

function showTotpConfirm({ secret, uri }) {
  twofa.secret = secret;
  const form = el("form", "set-form twofa-form");
  form.append(el("h4", null, "認証アプリを登録（2/2）"), el("p", "note", "認証アプリでQRコードを読み取り、表示された6桁のコードを入力してください。"));
  const qr = el("div", "twofa-qr");
  loadQrLibrary().then((qrcode) => {
    const code = qrcode(0, "M");
    code.addData(uri);
    code.make();
    const img = el("img");
    img.src = code.createDataURL(5, 16);
    img.alt = "認証アプリに読み取らせるQRコード";
    qr.replaceChildren(img);
  }).catch((e) => qr.replaceChildren(el("p", "error", `${e.message}下のキーを手で入力してください。`)));
  const open = el("a", "twofa-open", "この端末の認証アプリで開く");
  open.href = uri;
  form.append(qr, open, el("p", "note", "読み取れないときは、次のキーを認証アプリに入力してください（時間ベース）。"), el("code", "twofa-secret", secret.match(/.{1,4}/g).join(" ")));
  const input = twofaInput(form, "6桁のコード", { type: "text", name: "code", inputMode: "numeric", autocomplete: "one-time-code", maxLength: 7, required: true });
  const button = el("button", null, "確認して登録");
  button.type = "submit";
  const cancel = el("button", "secondary", "やめる");
  cancel.type = "button";
  cancel.addEventListener("click", () => renderTwoFactor(twofa.status));
  const row = el("div", "twofa-actions");
  row.append(button, cancel);
  const error = el("p", "error");
  error.setAttribute("role", "alert");
  form.append(row, error);
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    button.disabled = true;
    error.textContent = "";
    try {
      const res = await api("/api/me/2fa/confirm", { method: "POST", json: { code: input.value } });
      renderTwoFactor(res.status);
      if (res.backupCodes) showBackupCodes(res.backupCodes);
    } catch (err) {
      error.textContent = twofaError(err);
    } finally {
      button.disabled = false;
    }
  });
  $("twofa-body").replaceChildren(form);
  $("settings-scroll").scrollTop = 0;
}

// ----- バックアップコードの表示(この画面でしか見られない) -----
function showBackupCodes(codes) {
  $("backup-codes").textContent = codes.join("\n");
  $("backup-saved").checked = false;
  $("backup-close").disabled = true;
  $("backup-message").textContent = "";
  $("backup-modal").classList.remove("hidden");
}
$("backup-saved").addEventListener("change", (e) => { $("backup-close").disabled = !e.target.checked; });
$("backup-close").addEventListener("click", () => {
  $("backup-modal").classList.add("hidden");
  $("backup-codes").textContent = "";
});
$("backup-copy").addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText($("backup-codes").textContent);
    $("backup-message").textContent = "コピーしました。";
  } catch {
    $("backup-message").textContent = "コピーできませんでした。手で書き写してください。";
  }
});
$("backup-download").addEventListener("click", () => {
  const text = `PeerLINE バックアップコード（ID: ${state.me.username}）\n1つにつき1回だけ使えます。\n\n${$("backup-codes").textContent}\n`;
  const link = el("a");
  link.href = URL.createObjectURL(new Blob([text], { type: "text/plain" }));
  link.download = `peerline-backup-codes-${state.me.username}.txt`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
});

// ===== PeerVIDEO(別のシステム) =====
// 利用できる人にだけ、移動するボタンを出す。確認は、ページを開いたときとアカウントが変わったときの1回だけ
let peerVideoCheckedFor = null;
async function checkPeerVideo() {
  const username = state.me.username;
  if (peerVideoCheckedFor === username) return;
  peerVideoCheckedFor = username;
  const button = $("peervideo-btn");
  button.classList.add("hidden");
  try {
    const res = await fetch("/peervideo/api/access");
    if (!res.ok || !(await res.json()).allowed || state.me?.username !== username) return;
    const img = document.createElement("img");
    img.src = "/peervideo/peervideo-192.png";
    img.alt = "";
    button.replaceChildren(img);
    button.classList.remove("hidden");
  } catch {} // PeerVIDEOが動いていなくても、PeerLINEはそのまま使える
}

// ===== 管理者設定 =====
function renderAdminSection() {
  $("admin-nav").classList.toggle("hidden", !state.me.admin);
  $("badge-private").checked = !!state.me.badgePrivate;
  $("bot-xmas-badge-hide").checked = !!state.me.botXmasBadgeHidden;
  if (!state.me.admin) {
    if ($("admin-nav").hasAttribute("aria-current")) showSettingsPanel("profile");
    viewerModal.classList.add("hidden");
    recoveryModal.classList.add("hidden");
    penaltyModal.classList.add("hidden");
    callflagModal.classList.add("hidden");
  }
  const waiting = state.me.admin ? state.me.recoveries || 0 : 0;
  $("open-recovery-btn").classList.toggle("hidden", !waiting);
  $("recovery-badge").textContent = waiting > 99 ? "99+" : String(waiting);
  $("open-recovery-btn2").textContent = waiting ? `開く（未対応 ${waiting}件）` : "開く";
  const flagged = state.me.admin ? state.me.callFlags || 0 : 0;
  $("open-callflag-btn").classList.toggle("hidden", !flagged);
  $("callflag-badge").textContent = flagged > 99 ? "99+" : String(flagged);
  $("open-callflag-btn2").textContent = flagged ? `開く（未対応 ${flagged}件）` : "開く";
}

// チェックを変えたらすぐ保存し、失敗したら元に戻す
function bindSetting(id, path, param, stateKey) {
  $(id).addEventListener("change", async (e) => {
    const value = e.target.checked;
    e.target.disabled = true;
    const error = e.target.closest(".settings-panel").querySelector(".setting-error");
    error.textContent = "";
    try {
      await api(path, { method: "PUT", json: { [param]: value } });
      state.me[stateKey] = value;
    } catch (err) {
      e.target.checked = !value;
      error.textContent = err instanceof TypeError ? "保存できませんでした。ネットワーク接続を確認してください。" : err.message;
    } finally {
      e.target.disabled = false;
    }
  });
}
bindSetting("badge-private", "/api/me/badge", "private", "badgePrivate");
bindSetting("deny-view", "/api/me/privacy", "deny", "denyView");

// ----- クリスマス限定バッジ2026(権限や特典はない) -----
function renderXmasBadgeSection() {
  $("xmas-badge-row").classList.toggle("hidden", !state.me.xmasBadge);
  $("xmas-badge-hide").checked = !!state.me.xmasBadgeHidden;
}
bindSetting("xmas-badge-hide", "/api/me/xmas-badge", "hidden", "xmasBadgeHidden");
bindSetting("bot-xmas-badge-hide", "/api/admin/official/xmas-badge", "hidden", "botXmasBadgeHidden");

// ----- Eugenolとの連携 -----
function renderEugenolSection() {
  const linked = !!state.me.eugenol;
  const mb = (n) => `${n / 1048576}MB`;
  $("eugenol-status").textContent = linked
    ? `連携中です。${mb(state.limits.linkedFile)}までのファイルを送れます（画像は${mb(state.limits.maxImage)}まで）。`
    : `連携すると、${mb(state.limits.plainFile)}を超えるファイルを${mb(state.limits.linkedFile)}まで送れるようになり、名前の横にバッジが付きます（画像は${mb(state.limits.maxImage)}まで）。`;
  $("eugenol-link").classList.toggle("hidden", linked);
  $("eugenol-unlink").classList.toggle("hidden", !linked);
  $("eugenol-badge-row").classList.toggle("hidden", !linked);
  $("eugenol-hide").checked = !!state.me.eugenolHidden;
}
bindSetting("eugenol-hide", "/api/me/eugenol/badge", "hidden", "eugenolHidden");

// ----- スターメンバー(付与は管理者だけ。付与されても通知やバッジは出さず、ここで確認する) -----
function renderStarSection() {
  const star = !!state.me.star;
  const mb = (n) => `${n / 1048576}MB`;
  $("star-status").textContent = star ? "スターメンバーが付与されています" : "スターメンバーは付与されていません";
  $("star-description").textContent = `スターメンバーは、管理者が付与する特別なメンバーです。${mb(state.limits.starFile)}までのファイル（画像は${mb(state.limits.starImage)}まで）を送れます。名前の横にバッジは表示されません。`;
  $("star-description").classList.toggle("hidden", !star);
}

// ----- 招待コード(発行できる人だけに出る) -----
const showInvite = (code) => `${code.slice(0, 5)}-${code.slice(5)}`;
const inviteTime = (t) => new Date(t).toLocaleString("ja-JP", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });

function renderInviteSection() {
  $("invite-nav").classList.toggle("hidden", !state.me.canInvite);
  if (!state.me.canInvite && $("invite-nav").hasAttribute("aria-current")) showSettingsPanel("profile");
}

function renderInvites(d) {
  Object.assign(state.names, d.names);
  $("invite-description").textContent = `1つのコードで1人が登録できます。有効期間は7日で、未使用のコードは${d.max}個まで持てます`;
  const list = $("invite-list");
  list.replaceChildren();
  if (!d.invites.length) list.appendChild(el("li", "note", "まだありません"));
  for (const x of d.invites) {
    const li = el("li", "block-item");
    const info = el("div", "invite-info");
    info.appendChild(el("span", "invite-code", showInvite(x.code)));
    if (state.me.admin) info.appendChild(el("small", null, `発行: ${nameWithId(x.createdBy)}`));
    info.appendChild(el("small", null, x.usedBy
      ? `${nameWithId(x.usedBy)} が登録（${inviteTime(x.usedAt)}）`
      : x.paused ? "発行した人に許可がないか、停止中のため、今は使えません" : `未使用（${inviteTime(x.expiresAt)} まで）`));
    li.appendChild(info);
    if (!x.usedBy) {
      const actions = el("div", "invite-actions");
      const copy = el("button", "small-green", "コピー");
      copy.type = "button";
      copy.addEventListener("click", () => copyInvite(x.code));
      const cancel = el("button", "secondary small-green", "取り消す");
      cancel.type = "button";
      cancel.addEventListener("click", () => {
        if (confirm(`招待コード「${showInvite(x.code)}」を取り消しますか？`)) inviteAction(`/api/invites/${x.code}`, "DELETE");
      });
      actions.append(copy, cancel);
      li.appendChild(actions);
    }
    list.appendChild(li);
  }
}

async function copyInvite(code) {
  try {
    await navigator.clipboard.writeText(showInvite(code));
    $("invite-message").textContent = `「${showInvite(code)}」をコピーしました。`;
  } catch {
    $("invite-message").textContent = `コピーできませんでした。「${showInvite(code)}」を選んでコピーしてください。`;
  }
}

async function inviteAction(path, method) {
  $("invite-error").textContent = "";
  $("invite-message").textContent = "";
  try {
    const d = await api(path, { method });
    renderInvites(d);
    return d;
  } catch (e) {
    $("invite-error").textContent = e instanceof TypeError ? "通信できませんでした。ネットワーク接続を確認してください。" : e.message;
  }
}
const loadInvites = () => inviteAction("/api/invites", "GET");

$("invite-create").addEventListener("click", async (e) => {
  e.target.disabled = true;
  const d = await inviteAction("/api/invites", "POST");
  e.target.disabled = false;
  if (d) $("invite-message").textContent = `「${showInvite(d.created)}」を発行しました。招待する人に伝えてください。`;
});

// ===== アカウントのステータス =====
const LEVELS = ["good", "limited", "very_limited", "at_risk", "suspended"];
const LEVEL_LABEL = {
  good: "すべて優良",
  limited: "制限されています",
  very_limited: "大幅に制限されています",
  at_risk: "危険な状態です",
  suspended: "停止されています",
};
// 見出し「あなたのアカウントは【強調】○○」の、強調する部分と語尾
const LEVEL_HEADLINE = {
  good: ["すべて優良", "です"],
  limited: ["制限されています", ""],
  very_limited: ["大幅に制限されています", ""],
  at_risk: ["危険な状態", "です"],
  suspended: ["停止されています", ""],
};
const LEVEL_LEAD = {
  good: "PeerLINEのルールを守っていただき、ありがとうございます。違反があった場合は、こちらに表示されます。",
  limited: "ルールに違反したため、アカウントの一部の機能が制限されています。",
  very_limited: "ルールへの違反が重なったため、アカウントの多くの機能が制限されています。",
  at_risk: "ルールへの違反が多く、このまま続くとアカウントが停止されることがあります。",
  suspended: "ルールに違反したため、アカウントが停止されています。",
};
const LEVEL_MARK = { good: "✓", limited: "!", very_limited: "!", at_risk: "!", suspended: "✕" };
const RESTRICTION_TEXT = {
  stickerRegister: "スタンプの登録ができません",
  attach: "ファイル・画像を送れません",
  createRoom: "友だち追加・グループ作成・メンバー追加ができません",
  sticker: "スタンプを送れません",
};
let standingTimer = null;

const penaltyDateText = (ts) => lastSeenYearFmt.format(new Date(ts));

function penaltyKindText(p) {
  if (p.kind === "suspend") return p.expiresAt ? "アカウント停止(一時)" : "アカウント停止(永久)";
  return `警告 ${p.points}ポイント`;
}

// 措置1件の表示。p.ended があれば終了済み(expired / revoked)
function buildPenaltyItem(p) {
  const li = el("li", "penalty-item " + p.kind);
  const head = el("div", "penalty-head");
  head.append(el("strong", "penalty-kind", penaltyKindText(p)), el("span", "penalty-date", penaltyDateText(p.createdAt)));
  li.append(head, el("p", "penalty-reason", p.reason));
  const until = p.expiresAt ? penaltyDateText(p.expiresAt) : "無期限";
  const meta = p.ended === "revoked" ? "取り消されました" : p.ended === "expired" ? `期限が切れました(${until})` : `有効期限: ${until}`;
  li.appendChild(el("p", "penalty-meta", meta));
  return li;
}

function fillPenaltyList(list, items, emptyText) {
  list.replaceChildren();
  if (!items.length) list.appendChild(el("li", "note", emptyText));
  for (const p of items) list.appendChild(buildPenaltyItem(p));
}

function renderStandingSection() {
  const s = state.me?.standing;
  if (!s) return;
  $("standing-hero").dataset.level = s.level;
  setAvatar($("standing-avatar"), state.me.username, state.me.avatar);
  const [word, tail] = LEVEL_HEADLINE[s.level];
  $("standing-headline").replaceChildren("あなたのアカウントは", el("span", "standing-level", word), tail);
  $("standing-lead").textContent = LEVEL_LEAD[s.level];

  const current = LEVELS.indexOf(s.level);
  const track = $("standing-track");
  track.replaceChildren();
  LEVELS.forEach((level, i) => {
    const li = el("li", "standing-step" + (i <= current ? " reached" : "") + (i === current ? " current" : ""));
    if (i === current) li.setAttribute("aria-current", "step");
    li.append(el("span", "standing-dot", i === current ? LEVEL_MARK[level] : ""), el("span", "standing-label", LEVEL_LABEL[level]));
    track.appendChild(li);
  });
  $("standing-points").textContent = `現在の警告ポイント: ${s.points}`;

  const box = $("standing-restrictions");
  box.replaceChildren();
  if (s.restrictions.length) {
    const ul = el("ul", "standing-restrictions");
    const texts = s.level === "suspended" ? ["すべての機能が利用できません"] : s.restrictions.map((k) => RESTRICTION_TEXT[k]);
    for (const text of texts) ul.appendChild(el("li", null, text));
    box.append(el("h4", null, "現在の制限"), ul);
  }
  fillPenaltyList($("standing-active"), s.active, "現在有効な措置はありません。");
  fillPenaltyList($("standing-history"), s.history, "過去の措置はありません。");

  // 期限が来て警告が外れる時刻に、ステータスを取り直す
  clearTimeout(standingTimer);
  if (s.nextChangeAt) {
    const remaining = s.nextChangeAt - Date.now();
    const wait = remaining > 0 ? remaining + 1000 : 30000; // 端末の時計がずれていても、取り直しを繰り返しすぎない
    standingTimer = setTimeout(() => loadBootstrap().catch(() => {}), Math.min(wait, 2 ** 31 - 1));
  }
}

// 設定のステータス画面を開いたときは、最新の状態を取り直す
async function refreshStanding() {
  try {
    state.me.standing = await api("/api/me/standing");
    renderStandingSection();
    renderStandingNotice();
  } catch {}
}

// 新しく警告を受けたときのお知らせ(確認するまで表示する)
const standingModal = $("standing-modal");
const standingNoticeSeen = new Set(); // 確認を押した警告。通信に失敗しても、この画面では繰り返さない
function renderStandingNotice() {
  const s = state.me?.standing;
  const items = s ? s.active.filter((p) => s.unseen.includes(p.id) && !standingNoticeSeen.has(p.id)) : [];
  standingModal.classList.toggle("hidden", !items.length);
  if (!items.length) return;
  $("standing-modal-text").textContent = `ルールに違反したため、アカウントに警告が行われました。現在のステータスは「${LEVEL_LABEL[s.level]}」です。`;
  $("standing-modal-list").replaceChildren(...items.map(buildPenaltyItem));
}

function acknowledgeStanding(openPanel) {
  const s = state.me.standing;
  for (const id of s.unseen) standingNoticeSeen.add(id);
  renderStandingNotice();
  api("/api/me/penalties/seen", { method: "POST" }).then(() => { s.unseen = []; }).catch(() => {});
  if (openPanel) openSettings("standing");
}
$("standing-modal-ok").addEventListener("click", () => acknowledgeStanding(false));
$("standing-modal-open").addEventListener("click", () => acknowledgeStanding(true));

function showEugenolMessage(text, ok) {
  $("eugenol-message").className = `note ${ok ? "ok" : "ng"}`;
  $("eugenol-message").textContent = text;
}

$("eugenol-link").addEventListener("click", async (e) => {
  e.target.disabled = true;
  try {
    const { url } = await api("/api/me/eugenol/start", { method: "POST" });
    location.assign(url);
  } catch (err) {
    showEugenolMessage(err instanceof TypeError ? "通信できませんでした。ネットワーク接続を確認してください。" : err.message, false);
  } finally {
    e.target.disabled = false;
  }
});

$("eugenol-unlink").addEventListener("click", async (e) => {
  if (!confirm(`Eugenolとの連携を解除しますか？\n${formatSize(state.limits.plainFile)}を超えるファイルを送れなくなります。送信済みのファイルは残ります。`)) return;
  e.target.disabled = true;
  try {
    await api("/api/me/eugenol", { method: "DELETE" });
    await loadBootstrap();
    showEugenolMessage("連携を解除しました。", true);
  } catch (err) {
    showEugenolMessage(err instanceof TypeError ? "通信できませんでした。ネットワーク接続を確認してください。" : err.message, false);
  } finally {
    e.target.disabled = false;
  }
});

// Eugenolの画面から戻ってきたとき
async function finishEugenolLink() {
  const url = new URL(location.href);
  if (!url.searchParams.has("eugenol")) return;
  const result = Object.fromEntries(url.searchParams);
  url.search = "";
  history.replaceState(null, "", url);
  openSettings("eugenol");
  if (result.error || !result.code) {
    showEugenolMessage(result.error === "access_denied" ? "連携をキャンセルしました。" : "Eugenolと連携できませんでした。もう一度お試しください。", false);
    return;
  }
  $("eugenol-message").className = "note";
  $("eugenol-message").textContent = "連携しています...";
  try {
    await api("/api/me/eugenol/finish", { method: "POST", json: { code: result.code, state: result.state, iss: result.iss } });
    await loadBootstrap();
    showEugenolMessage("Eugenolと連携しました。", true);
  } catch (err) {
    showEugenolMessage(err instanceof TypeError ? "通信できませんでした。もう一度お試しください。" : err.message, false);
  }
}

// ----- 管理者による閲覧のお知らせ -----
const privacyModal = $("privacy-modal");
const privacyNoticeKey = () => `peerline-privacy-notice-v2:${state.me.username}`;

function showPrivacyNotice() {
  let seen = false;
  try {
    seen = !!localStorage.getItem(privacyNoticeKey());
  } catch {}
  if (!seen && !state.me.denyView) privacyModal.classList.remove("hidden");
}

function closePrivacyNotice() {
  privacyModal.classList.add("hidden");
  try {
    localStorage.setItem(privacyNoticeKey(), "1");
  } catch {}
}
$("privacy-ok").addEventListener("click", closePrivacyNotice);
$("privacy-settings").addEventListener("click", () => {
  closePrivacyNotice();
  openSettings("privacy");
  $("deny-view").focus();
});

// ----- 管理者用のトーク閲覧(読み取り専用) -----
const viewerModal = $("viewer-modal");
const viewer = { room: null, messages: [], avatars: {}, side: null, hasMore: false, loading: false, seq: 0 };

// 一覧とトーク画面の表示を切り替える
function setViewerMode(inRoom) {
  $("viewer-box").classList.toggle("in-room", inRoom);
  $("viewer-list").classList.toggle("message-history", inRoom);
  for (const id of ["viewer-back", "viewer-avatar", "viewer-side", "viewer-readonly"]) $(id).classList.toggle("hidden", !inRoom);
  $("viewer-search").classList.toggle("hidden", inRoom);
  $("viewer-error").textContent = "";
}

const viewerTitle = (r) => (r.kind === "group" ? `${r.name} (${r.members.length})` : r.members.map(displayName).join(" と "));

function viewerFail(e) {
  $("viewer-error").textContent = e instanceof TypeError ? "読み込めませんでした。ネットワーク接続を確認してください。" : e.message;
}

async function showViewerRooms() {
  const seq = ++viewer.seq; // 検索や画面の切り替えで古くなった応答を捨てる
  viewer.room = null;
  $("viewer-title").textContent = "トークを閲覧";
  $("viewer-note").textContent = "閲覧を拒否している人の個人トークと発言は表示されません。";
  setViewerMode(false);
  const list = $("viewer-list");
  try {
    const d = await api(`/api/admin/rooms?q=${enc($("viewer-search").value.trim())}`);
    if (seq !== viewer.seq) return;
    Object.assign(state.names, d.names);
    list.replaceChildren();
    list.scrollTop = 0;
    if (!d.rooms.length) list.appendChild(el("p", "note", "表示できるトークがありません。"));
    for (const r of d.rooms) {
      const btn = el("button", "user-row");
      btn.type = "button";
      const avatar = el("span", "avatar-circle" + (r.kind === "group" ? " group" : ""));
      setAvatar(avatar, r.members[0], null, r.kind === "group");
      const info = el("span", "user-row-info");
      info.append(
        el("span", "user-row-name", viewerTitle(r)),
        el("span", "user-row-status", `${r.count}件 ・ 最終 ${lastSeenFmt.format(new Date(r.lastAt))}`)
      );
      btn.append(avatar, info);
      btn.addEventListener("click", () => openViewerRoom(r));
      list.appendChild(btn);
    }
    if (d.total > d.rooms.length) list.appendChild(el("p", "note", `ほかに${d.total - d.rooms.length}件あります。検索で絞り込んでください。`));
  } catch (e) {
    if (seq === viewer.seq) viewerFail(e);
  }
}

function openViewerRoom(r) {
  viewer.seq++;
  // 右側(緑の吹き出し)に表示する人。自分が参加していれば自分、いなければ先頭のメンバー
  const side = r.members.includes(state.me.username) ? state.me.username : r.members[0];
  Object.assign(viewer, { room: r, messages: [], avatars: {}, side, hasMore: true, loading: false });
  $("viewer-side-select").replaceChildren(...r.members.map((name) => new Option(nameWithId(name), name, false, name === side)));
  const avatar = $("viewer-avatar");
  avatar.classList.toggle("group", r.kind === "group");
  setAvatar(avatar, r.members[0], null, r.kind === "group");
  $("viewer-title").textContent = viewerTitle(r);
  $("viewer-note").textContent = "";
  setViewerMode(true);
  $("viewer-list").replaceChildren();
  loadViewerMessages();
}

async function loadViewerMessages() {
  if (!viewer.room || viewer.loading || !viewer.hasMore) return;
  const seq = viewer.seq;
  const first = viewer.messages[0];
  viewer.loading = true;
  try {
    const d = await api(`/api/admin/rooms/${enc(viewer.room.id)}/messages${first ? `?before=${first.id}` : ""}`);
    if (seq !== viewer.seq) return;
    viewer.messages = [...d.messages, ...viewer.messages];
    viewer.hasMore = d.hasMore;
    if (d.avatars) {
      Object.assign(state.names, d.names);
      viewer.avatars = d.avatars;
      const { kind, members } = viewer.room;
      setAvatar($("viewer-avatar"), members[0], kind === "group" ? d.icon : d.avatars[members[0]], kind === "group");
    }
    $("viewer-note").textContent = d.hidden ? "閲覧を拒否している人の発言は表示されていません。" : "";
    const list = $("viewer-list");
    const fromBottom = list.scrollHeight - list.scrollTop;
    renderViewerMessages(list, !first);
    list.scrollTop = first ? list.scrollHeight - fromBottom : list.scrollHeight;
  } catch (e) {
    if (seq === viewer.seq) {
      viewer.hasMore = false; // 失敗を繰り返さない。開き直せば再試行できる
      viewerFail(e);
    }
  } finally {
    if (seq === viewer.seq) viewer.loading = false;
  }
  if (seq === viewer.seq && $("viewer-list").scrollTop < 200) loadViewerMessages();
}

function renderViewerMessages(list, stick) {
  list.replaceChildren();
  if (!viewer.messages.length) list.appendChild(el("div", "date-divider", "表示できるメッセージがありません"));
  else if (viewer.hasMore) list.appendChild(el("div", "load-more-note", "読み込み中..."));
  let lastDay = "";
  for (const m of viewer.messages) {
    const day = dateFmt.format(new Date(m.createdAt));
    if (day !== lastDay) list.appendChild(el("div", "date-divider", day));
    lastDay = day;
    const row = buildViewerRow(m, list);
    row.querySelectorAll("img").forEach((img) => (img.dataset.stick = stick ? "1" : "0"));
    list.appendChild(row);
  }
}

// トーク画面と同じ見た目の、操作できない1行
function buildViewerRow(m, list) {
  const right = m.sender === viewer.side;
  const row = el("div", "msg-row " + (right ? "sent" : "received"));
  if (!right) {
    const avatar = el("div", "msg-sender-avatar");
    setAvatar(avatar, m.sender, viewer.avatars[m.sender]);
    row.appendChild(avatar);
  }
  const wrap = el("div", "msg-content-wrap");
  if (!right) wrap.appendChild(setName(el("div", "msg-sender-name"), m.sender));

  const meta = el("div", "msg-meta");
  if (right && m.readCount > 0) meta.appendChild(el("span", "msg-read", viewer.room.kind === "group" ? `既読 ${m.readCount}` : "既読"));
  if (m.editedAt) meta.appendChild(el("span", "msg-edited", "編集済み"));
  meta.appendChild(el("span", "msg-time", timeFmt.format(new Date(m.createdAt))));
  const line = el("div", "msg-bubble-line");
  line.append(buildBubble(m, list), meta);

  const reactions = el("div", "msg-reactions");
  for (const { emoji, users } of m.reactions) {
    const item = el("span", "reaction", emoji);
    item.appendChild(el("span", "reaction-count", String(users.length)));
    item.title = users.map(displayName).join(", ");
    reactions.appendChild(item);
  }
  wrap.append(line, reactions);
  row.appendChild(wrap);
  return row;
}

$("viewer-side-select").addEventListener("change", (e) => {
  viewer.side = e.target.value;
  const list = $("viewer-list");
  const top = list.scrollTop;
  renderViewerMessages(list, false);
  list.scrollTop = top;
});

$("open-viewer-btn").addEventListener("click", () => {
  $("viewer-search").value = "";
  $("viewer-list").replaceChildren();
  viewerModal.classList.remove("hidden");
  showViewerRooms();
});
$("viewer-back").addEventListener("click", showViewerRooms);
$("viewer-close").addEventListener("click", () => viewerModal.classList.add("hidden"));
let viewerSearchTimer = null;
$("viewer-search").addEventListener("input", () => {
  clearTimeout(viewerSearchTimer);
  viewerSearchTimer = setTimeout(() => {
    if (!viewer.room) showViewerRooms();
  }, 250);
});
$("viewer-list").addEventListener("scroll", () => {
  if (viewer.room && $("viewer-list").scrollTop < 200) loadViewerMessages();
}, { passive: true });

// ----- アカウント再設定の申請(管理者用) -----
const recoveryModal = $("recovery-modal");
const RECOVERY_KIND = { password: "パスワード", id: "ID", both: "IDとパスワード" };
const RECOVERY_STATUS = { pending: "未対応", approved: "承認", rejected: "却下", done: "再設定済み" };
let recoverySeq = 0; // 画面を切り替えた後に届いた、古い応答を捨てる

function openRecoveryModal() {
  if (!state.me?.admin) return;
  recoveryModal.classList.remove("hidden");
  showRecoveryList();
}
$("open-recovery-btn").addEventListener("click", openRecoveryModal);
$("open-recovery-btn2").addEventListener("click", openRecoveryModal);
$("recovery-back").addEventListener("click", showRecoveryList);
$("recovery-close").addEventListener("click", () => recoveryModal.classList.add("hidden"));

// 通知から開いたとき
function openPendingRecoveries() {
  const url = new URL(location.href);
  if (!url.searchParams.has("recoveries")) return;
  url.searchParams.delete("recoveries");
  history.replaceState(null, "", url);
  openRecoveryModal();
}

function onRecoveryRequest() {
  loadBootstrap().catch(() => {});
  playSound("notification");
  if (!document.hidden) showInAppToast("アカウント再設定の申請", "新しい申請が届きました", null, null, openRecoveryModal);
  if (!recoveryModal.classList.contains("hidden") && $("recovery-back").classList.contains("hidden")) showRecoveryList();
}

async function showRecoveryList() {
  const seq = ++recoverySeq;
  $("recovery-title").textContent = "アカウント再設定の申請";
  $("recovery-back").classList.add("hidden");
  $("recovery-error").textContent = "";
  const body = $("recovery-body");
  try {
    const d = await api("/api/admin/recoveries");
    if (seq !== recoverySeq) return;
    Object.assign(state.names, d.names);
    body.replaceChildren();
    if (!d.recoveries.length) body.appendChild(el("p", "note", "申請はありません。"));
    for (const x of d.recoveries) {
      const pending = x.status === "pending";
      const row = el(pending ? "button" : "div", "user-row recovery-row");
      if (pending) row.type = "button";
      const info = el("span", "user-row-info");
      const target = x.username ? nameWithId(x.username) : x.claimedId ? `@${x.claimedId}` : "ID不明";
      info.append(
        el("span", "user-row-name", `#${x.id} ${RECOVERY_KIND[x.kind]} ・ ${target}`),
        el("span", "user-row-status", lastSeenFmt.format(new Date(x.createdAt)) + (x.handledBy ? ` ・ 対応: ${nameWithId(x.handledBy)}` : ""))
      );
      row.append(info, el("span", `recovery-state ${x.status}`, RECOVERY_STATUS[x.status]));
      if (pending) row.addEventListener("click", () => showRecoveryDetail(x.id));
      body.appendChild(row);
    }
  } catch (e) {
    if (seq === recoverySeq) $("recovery-error").textContent = e.message;
  }
}

async function showRecoveryDetail(id) {
  const seq = ++recoverySeq;
  $("recovery-error").textContent = "";
  let d;
  try {
    d = await api(`/api/admin/recoveries/${id}`);
  } catch (e) {
    $("recovery-error").textContent = e.message;
    return;
  }
  if (seq !== recoverySeq) return;
  Object.assign(state.names, d.names);
  $("recovery-title").textContent = `申請 #${d.id}（${RECOVERY_KIND[d.kind]}）`;
  $("recovery-back").classList.remove("hidden");
  const body = $("recovery-body");
  body.replaceChildren();
  body.scrollTop = 0;

  if (d.claimedId) body.appendChild(el("p", "recovery-line", `申請されたID: ${d.claimedId}`));
  if (d.evidence.comment) body.appendChild(el("p", "recovery-line", `補足: ${d.evidence.comment}`));
  if (!d.candidates.length) {
    body.appendChild(el("p", "recovery-warn", d.claimedId ? "このIDのアカウントはありません。" : "申請内容と一致するアカウントはありません。"));
  } else if (!d.claimedId) body.appendChild(el("p", "note", "一致した件数の多い順に、候補のアカウントを表示しています。"));
  for (const c of d.candidates) body.appendChild(buildRecoveryCandidate(d, c));
  if (!d.candidates.length) body.appendChild(buildRecoveryEvidence(d.evidence, null));

  const reply = el("textarea");
  reply.rows = 2;
  reply.maxLength = 300;
  reply.placeholder = "申請した人へのメッセージ（任意）";
  reply.setAttribute("aria-label", "申請した人へのメッセージ");
  reply.id = "recovery-reply";
  const reject = el("button", "header-btn danger-btn", "却下する");
  reject.type = "button";
  reject.addEventListener("click", () => {
    if (confirm("この申請を却下しますか？")) handleRecovery(d.id, { action: "reject" });
  });
  body.append(reply, reject);
}

// 申請内容の一覧。候補を渡すと、記録と一致したかどうかを付ける
function buildRecoveryEvidence(evidence, c) {
  const box = el("div", "recovery-evidence");
  const line = (ok, text, note) => {
    const row = el("div", "recovery-item" + (c ? (ok ? " ok" : " ng") : ""));
    row.append(el("span", "recovery-mark", c ? (ok ? "一致" : "不一致") : "・"), el("span", "recovery-text", text));
    if (note) row.appendChild(el("span", "recovery-note", note));
    box.appendChild(row);
  };
  box.appendChild(el("h4", null, "送信したメッセージ"));
  evidence.messages.forEach((text, i) => line(c?.messages[i], text, c?.messages[i] && c.others[i] ? `ほかに${c.others[i]}人も同じ文を送信` : ""));
  box.appendChild(el("h4", null, "送信したファイル名"));
  if (evidence.noFiles) line(c?.fileCount === 0, "送ったことがない", c?.fileCount ? `実際には${c.fileCount}件の記録あり` : "");
  evidence.files.forEach((text, i) => line(c?.files[i], text));
  box.appendChild(el("h4", null, "過去に使っていた名前"));
  if (evidence.noNames) line(c && !c.renamed, "変えたことがない", c?.renamed ? "変更した記録あり" : "");
  if (evidence.names.length) {
    const how = { past: "以前の名前と一致", id: "IDと一致", current: "今の名前と一致（ほかの人からも見えます）" };
    line(!!c?.nameMatch, evidence.names.join(" / "), c?.nameMatch ? how[c.nameMatch] : "");
  }
  return box;
}

function buildRecoveryCandidate(d, c) {
  const card = el("section", "recovery-card");
  card.appendChild(setName(el("h4", "recovery-name"), c.username, "", nameWithId(c.username)));
  const hits = c.messages.filter(Boolean).length;
  const fileHits = c.files.filter(Boolean).length;
  card.appendChild(
    el("p", "recovery-line", `メッセージ ${hits}/${c.messages.length}件 ・ ファイル ${d.evidence.noFiles ? "申告なし" : `${fileHits}/${c.files.length}件`} が一致`)
  );

  const warnings = [];
  if (c.online) warnings.push("このアカウントは今オンラインです。ほかの人による申請かもしれません。");
  else if (c.lastSeen && Date.now() - c.lastSeen < 3 * 24 * 3600 * 1000)
    warnings.push(`${lastSeenFmt.format(new Date(c.lastSeen))} まで使われていました。ログインしたままの本人か、ほかの人による申請かを確かめてください。`);
  if (hits < 5 || (!d.evidence.noFiles && !fileHits)) warnings.push("メッセージ5件・ファイル1件の一致に足りていません。");
  if (c.insiderCount) {
    const who = c.insiders.length ? `（${c.insiders.map(nameWithId).join("、")}${c.insiderCount > c.insiders.length ? " など" : ""}）` : "";
    warnings.push(`一致した内容は、同じトークにいるほかの${c.insiderCount}人${who}も知ることができます。`);
  }
  if (c.admin) warnings.push("管理者のアカウントです。");
  if (c.twoFactor && d.kind !== "id") warnings.push("2段階認証が有効です。承認して再設定されると、2段階認証は解除されます。本人確認は特に慎重に行ってください。");
  for (const text of warnings) card.appendChild(el("p", "recovery-warn", text));

  const details = el("details");
  details.open = d.candidates.length === 1;
  details.append(el("summary", null, "照合の詳細"), buildRecoveryEvidence(d.evidence, c));
  card.appendChild(details);

  const approve = el("button", null, "このアカウントの再設定を承認");
  approve.type = "button";
  approve.disabled = !c.canApprove;
  if (!c.canApprove) approve.title = "管理者のアカウントは、ADMIN_USERS に指定された管理者だけが承認できます";
  approve.addEventListener("click", () => {
    const text = `「${nameWithId(c.username)}」の${RECOVERY_KIND[d.kind]}の再設定を承認しますか？\n申請した人が、このアカウントにログインできるようになります。`;
    if (confirm(warnings.length ? `${text}\n\n注意:\n・${warnings.join("\n・")}` : text)) handleRecovery(d.id, { action: "approve", username: c.username });
  });
  card.appendChild(approve);
  return card;
}

async function handleRecovery(id, payload) {
  $("recovery-error").textContent = "";
  const buttons = $("recovery-body").querySelectorAll("button");
  const enabled = [...buttons].filter((b) => !b.disabled);
  for (const b of enabled) b.disabled = true;
  try {
    await api(`/api/admin/recoveries/${id}`, { method: "PUT", json: { ...payload, message: $("recovery-reply").value } });
    await showRecoveryList();
  } catch (e) {
    for (const b of enabled) b.disabled = false;
    $("recovery-error").textContent = e instanceof TypeError ? "送信できませんでした。ネットワーク接続を確認してください。" : e.message;
  }
}

// ----- 自分のアカウントの再設定が承認されたとき -----
let takeoverSeen = false; // 「自分で申請した」を押したら、この画面では繰り返さない
function renderRecoveryAlert() {
  if (!state.me.recoveryApproved) takeoverSeen = false;
  $("takeover-modal").classList.toggle("hidden", !state.me.recoveryApproved || takeoverSeen);
}
$("takeover-ok").addEventListener("click", () => {
  takeoverSeen = true;
  renderRecoveryAlert();
});
$("takeover-cancel").addEventListener("click", async () => {
  $("takeover-error").textContent = "";
  try {
    await api("/api/me/recovery/cancel", { method: "POST" });
    state.me.recoveryApproved = false;
    renderRecoveryAlert();
    alert("取り消しました。念のため、設定でパスワードを変更することをおすすめします。");
  } catch (e) {
    $("takeover-error").textContent = e instanceof TypeError ? "取り消せませんでした。ネットワーク接続を確認してください。" : e.message;
  }
});

// ----- ペナルティ・アカウント停止(管理者用) -----
const penaltyModal = $("penalty-modal");
const PENALTY_STATE = { active: "有効", expired: "期限切れ", revoked: "取り消し済み" };
// 期間の選択肢 [日数, 表示]。null は無期限(停止なら永久停止)
const PENALTY_DAYS = {
  warn: [[7, "7日間"], [30, "30日間"], [90, "90日間"], [180, "180日間"], [365, "1年間"], [null, "無期限"]],
  suspend: [[1, "1日間"], [3, "3日間"], [7, "7日間"], [30, "30日間"], [null, "無期限(永久停止)"]],
};
let penaltySeq = 0; // 画面を切り替えた後に届いた、古い応答を捨てる
let penaltyFlag = null; // 通話の安全確認から開いたとき、その確認のIDと対象のユーザー

// usernameを渡すと、そのユーザーの画面を直接開く
function openPenaltyModal(username, flagId = null) {
  if (!state.me?.admin) return;
  penaltyFlag = flagId ? { id: flagId, username } : null;
  penaltyModal.classList.remove("hidden");
  if (username) showPenaltyDetail(username);
  else showPenaltyList();
}
$("open-penalty-btn").addEventListener("click", () => openPenaltyModal());
$("penalty-back").addEventListener("click", showPenaltyList);
$("penalty-close").addEventListener("click", () => penaltyModal.classList.add("hidden"));

async function showPenaltyList() {
  const seq = ++penaltySeq;
  $("penalty-title").textContent = "ペナルティ・アカウント停止";
  $("penalty-back").classList.add("hidden");
  $("penalty-error").textContent = "";
  const body = $("penalty-body");

  const form = el("form", "search-box");
  form.autocomplete = "off";
  const input = el("input");
  input.type = "search";
  input.placeholder = "ユーザーIDを入力";
  input.setAttribute("aria-label", "ペナルティを操作するユーザーID");
  input.maxLength = 20;
  input.autocapitalize = "none";
  input.spellcheck = false;
  input.autocomplete = "off";
  for (const attr of ["data-1p-ignore", "data-lpignore", "data-bwignore"]) input.setAttribute(attr, "");
  const open = el("button", null, "開く");
  open.type = "submit";
  form.append(input, open);
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const name = input.value.trim().toLowerCase();
    if (name) showPenaltyDetail(name);
  });
  body.replaceChildren(form, el("h4", "penalty-subhead", "最近の措置"));
  body.scrollTop = 0;

  try {
    const d = await api("/api/admin/penalties");
    if (seq !== penaltySeq) return;
    Object.assign(state.names, d.names);
    if (!d.penalties.length) body.appendChild(el("p", "note", "措置の記録はありません。"));
    for (const p of d.penalties) {
      const row = el("button", "user-row recovery-row");
      row.type = "button";
      const info = el("span", "user-row-info");
      info.append(
        el("span", "user-row-name", nameWithId(p.username)),
        el("span", "user-row-status", `${penaltyKindText(p)} ・ ${lastSeenFmt.format(new Date(p.createdAt))}`)
      );
      row.append(info, el("span", `penalty-state ${p.status}`, PENALTY_STATE[p.status]));
      row.addEventListener("click", () => showPenaltyDetail(p.username));
      body.appendChild(row);
    }
  } catch (e) {
    if (seq === penaltySeq) $("penalty-error").textContent = e instanceof TypeError ? "読み込めませんでした。ネットワーク接続を確認してください。" : e.message;
  }
}

async function showPenaltyDetail(username) {
  const seq = ++penaltySeq;
  $("penalty-error").textContent = "";
  try {
    const d = await api(`/api/admin/penalties/user/${enc(username)}`);
    if (seq === penaltySeq) renderPenaltyDetail(d);
  } catch (e) {
    if (seq !== penaltySeq) return;
    $("penalty-back").classList.remove("hidden");
    $("penalty-error").textContent = e instanceof TypeError ? "読み込めませんでした。ネットワーク接続を確認してください。" : e.message;
  }
}

// 付与・取り消しを送り、結果の画面に切り替える。送信中は操作できないようにする
async function penaltyAction(run) {
  $("penalty-error").textContent = "";
  const controls = [...$("penalty-body").querySelectorAll("button, select, textarea")].filter((c) => !c.disabled);
  for (const c of controls) c.disabled = true;
  try {
    renderPenaltyDetail(await run());
  } catch (e) {
    for (const c of controls) c.disabled = false;
    $("penalty-error").textContent = e instanceof TypeError ? "送信できませんでした。ネットワーク接続を確認してください。" : e.message;
  }
}

function renderPenaltyDetail(d) {
  Object.assign(state.names, d.names);
  $("penalty-title").textContent = "ペナルティ・アカウント停止";
  $("penalty-back").classList.remove("hidden");
  const body = $("penalty-body");
  body.replaceChildren();
  body.scrollTop = 0;
  body.appendChild(setName(el("h4", "recovery-name"), d.username, "", nameWithId(d.username)));
  body.appendChild(el("p", "recovery-line", `ステータス: ${LEVEL_LABEL[d.level]} ・ 有効な警告 ${d.points}ポイント`));
  if (d.blocked) body.appendChild(el("p", "recovery-warn", d.blocked));

  body.appendChild(el("h4", "penalty-subhead", "措置の履歴"));
  if (!d.penalties.length) body.appendChild(el("p", "note", "措置の記録はありません。"));
  const list = el("ul", "penalty-list");
  for (const p of d.penalties) {
    const item = buildPenaltyItem({ ...p, ended: p.status === "active" ? null : p.status });
    item.appendChild(el("p", "penalty-meta", `付与: ${nameWithId(p.createdBy)}` + (p.revokedBy ? ` ・ 取り消し: ${nameWithId(p.revokedBy)}` : "")));
    if (p.status === "active" && !d.blocked) {
      const revoke = el("button", "header-btn", "取り消す");
      revoke.type = "button";
      revoke.addEventListener("click", () => {
        if (!confirm("この措置を取り消しますか？ステータスはすぐに元に戻ります。")) return;
        penaltyAction(() => api(`/api/admin/penalties/${p.id}`, { method: "DELETE" }));
      });
      item.appendChild(revoke);
    }
    list.appendChild(item);
  }
  body.appendChild(list);
  if (!d.blocked) body.appendChild(buildPenaltyForm(d));
}

function buildPenaltyForm(d) {
  const form = el("form", "penalty-form");
  const field = (labelText, control) => {
    const wrap = el("div", "field");
    const label = el("label", null, labelText);
    label.htmlFor = control.id;
    wrap.append(label, control);
    return { wrap, label };
  };
  const kind = el("select");
  kind.id = "penalty-kind";
  kind.append(new Option("警告(ポイントが加算されます)", "warn"), new Option("アカウント停止", "suspend"));
  const points = el("select");
  points.id = "penalty-points";
  points.append(new Option("1ポイント(軽微)", "1"), new Option("2ポイント(通常)", "2"), new Option("3ポイント(重大)", "3"));
  const days = el("select");
  days.id = "penalty-days";
  const reason = el("textarea");
  reason.id = "penalty-reason";
  reason.rows = 3;
  reason.maxLength = 200;
  reason.placeholder = "例: 他のユーザーへの迷惑行為のため";
  const flag = penaltyFlag && penaltyFlag.username === d.username ? penaltyFlag : null;
  if (flag) reason.value = "通話中の不適切な発言のため";
  const submit = el("button");
  submit.type = "submit";

  const kindField = field("措置の種類", kind);
  const pointsField = field("ポイント(5ポイントで「危険な状態」になります)", points);
  const daysField = field("", days);
  const reasonField = field("理由(本人に表示されます)", reason);
  // 種類に合わせて、ポイントの欄・期間の選択肢・ボタンを切り替える
  const sync = () => {
    const suspend = kind.value === "suspend";
    pointsField.wrap.classList.toggle("hidden", suspend);
    daysField.label.textContent = suspend ? "停止する期間" : "ポイントが有効な期間(過ぎると自動で外れます)";
    days.replaceChildren(...PENALTY_DAYS[kind.value].map(([v, text]) => new Option(text, v === null ? "" : String(v))));
    days.value = suspend ? "7" : "30";
    submit.textContent = suspend ? "アカウントを停止する" : "警告を付与する";
    submit.classList.toggle("suspend", suspend);
  };
  kind.addEventListener("change", sync);
  sync();

  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const suspend = kind.value === "suspend";
    const period = days.selectedOptions[0].textContent;
    const text = suspend
      ? `「${nameWithId(d.username)}」のアカウントを停止しますか？\n期間: ${period}\nログイン中の端末はすべてログアウトされ、停止中はログインできません。`
      : `「${nameWithId(d.username)}」に警告を付与しますか？\n${points.value}ポイント ・ 期間: ${period}`;
    if (!confirm(text)) return;
    penaltyAction(async () => {
      const result = await api("/api/admin/penalties", {
        method: "POST",
        json: { username: d.username, kind: kind.value, points: Number(points.value), days: days.value === "" ? null : Number(days.value), reason: reason.value, flagId: flag?.id },
      });
      if (flag) {
        penaltyFlag = null;
        refreshCallFlags();
        loadBootstrap().catch(() => {});
      }
      return result;
    });
  });
  const flagNote = flag ? [el("p", "note", `通話の安全確認 #${flag.id} に対する措置です。付与すると、この確認は「対応済み」になります。`)] : [];
  form.append(el("h4", "penalty-subhead", "新しい措置"), ...flagNote, kindField.wrap, pointsField.wrap, daysField.wrap, reasonField.wrap, submit);
  return form;
}

function renderCallHours(h) {
  if (!h) return;
  $("call-hours-enabled").checked = h.enabled;
  $("call-hours-start").value = h.start;
  $("call-hours-end").value = h.end;
  for (const box of document.querySelectorAll("#call-hours-days input")) box.checked = h.days.includes(Number(box.value));
}

function renderAdminSettings(d) {
  renderCallHours(d.callHours);
  for (const key of ["stars", "users"]) {
    $(`invite-${key}`).checked = d.invitePolicy[key];
    $(`invite-${key}`).disabled = false;
  }
  Object.assign(state.names, d.names);
  const userRows = (list, names, emptyText, removable, onRemove) => {
    list.replaceChildren();
    if (!names.length) list.appendChild(el("li", "note", emptyText));
    for (const name of names) {
      const li = el("li", "block-item");
      li.appendChild(setName(el("span"), name, "", nameWithId(name)));
      if (removable(name)) {
        const btn = el("button", "secondary small-green", "解除");
        btn.type = "button";
        btn.addEventListener("click", () => onRemove(name));
        li.appendChild(btn);
      }
      list.appendChild(li);
    }
  };
  userRows($("admin-stars"), d.stars, "指定されていません", () => true, (username) => saveAdmin("stars", { username, on: false }));
  userRows($("admin-friends"), d.friends, "指定されていません", () => true, (username) => saveAdmin("friends", { username, on: false }));

  const groups = $("admin-groups");
  groups.replaceChildren();
  if (!d.groups.length) groups.appendChild(el("p", "note", "参加しているグループがありません"));
  for (const g of d.groups) {
    const label = el("label", "setting-row");
    const box = el("input");
    box.type = "checkbox";
    box.checked = g.enabled;
    box.addEventListener("change", () => {
      box.disabled = true;
      saveAdmin("groups", { roomId: g.id, on: box.checked });
    });
    label.append(box, el("span", null, `${g.name} (${g.count})`));
    groups.appendChild(label);
  }

  const owners = new Set(d.admins.filter((a) => a.owner).map((a) => a.username));
  userRows($("admin-admins"), d.admins.map((a) => a.username), "", (name) => d.owner && !owners.has(name), (username) => {
    if (confirm(`「${nameWithId(username)}」を管理者から外しますか？`)) saveAdmin("admins", { username, on: false });
  });
  $("admin-admin-form").classList.toggle("hidden", !d.owner);
}

// 設定を読み込む。失敗したらエラーを出す
async function loadAdminSettings() {
  try {
    renderAdminSettings(await api("/api/admin"));
  } catch (e) {
    $("admin-error").textContent = e.message;
  }
}

async function saveAdmin(kind, json) {
  $("admin-error").textContent = "";
  try {
    renderAdminSettings(await api(`/api/admin/${kind}`, { method: "PUT", json }));
    return true;
  } catch (e) {
    await loadAdminSettings(); // チェックなどをサーバーの状態に戻す
    $("admin-error").textContent = e instanceof TypeError ? "保存できませんでした。ネットワーク接続を確認してください。" : e.message;
    return false;
  }
}

for (const key of ["stars", "users"]) {
  $(`invite-${key}`).addEventListener("change", (e) => {
    e.target.disabled = true;
    saveAdmin("invites", { [key]: e.target.checked });
  });
}

for (const [form, input, kind] of [["admin-friend-form", "admin-friend-input", "friends"], ["admin-star-form", "admin-star-input", "stars"], ["admin-admin-form", "admin-admin-input", "admins"]]) {
  $(form).addEventListener("submit", async (e) => {
    e.preventDefault();
    const username = $(input).value.trim().toLowerCase();
    if (username && (await saveAdmin(kind, { username, on: true }))) $(input).value = "";
  });
}

// ===== 通話(1対1・グループ) =====
// 音声は端末同士で直接つながり(WebRTC)、サーバーは呼び出しと接続情報の受け渡しだけを行う。
// グループ通話は、参加者全員が互いに1対1でつながる(人数の上限はサーバー側で6人)。
// つながったあとだけ、一定間隔で自分のマイクの音声を数秒分サーバーへ送り、AIが安全を確認する(問題なければ即破棄)
const CALL_SAMPLE_MS = 15000; // 1回に自動チェックへ送る音声の長さ(Groqは10秒未満でも10秒分で課金されるので、10秒以上にする)
const CALL_SAMPLE_EVERY_MS = 30000; // 自動チェックの間隔(長くするほど安く、短くするほど見逃しにくい)
const CALL_PING_MS = 20000; // 通話中であることをサーバーに知らせる間隔
const CALL_RING_MS = 45000; // 発信して応答がなければやめるまで
const CALL_CONNECT_MS = 25000; // つながるのを待つ時間
const CALL_ICE_WAIT_MS = 4000; // 接続先の候補を集める時間の上限
const VOICE_LEVEL = 0.015; // これ以上の音量を「声がある」とみなす(無音の区間は送らない)
const RECORDER_TYPES = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg;codecs=opus"];
const call = { phase: "idle" }; // idle / calling / incoming / connecting / active / ended
let callSeq = 0;

const callSupported = () =>
  !!(window.RTCPeerConnection && window.isSecureContext && navigator.mediaDevices?.getUserMedia && window.MediaRecorder && RECORDER_TYPES.some((t) => MediaRecorder.isTypeSupported(t)));

// 通話できない時間帯か(日本時間。管理者が設定する。最終的な判断はサーバーが行い、ここは事前の案内とボタンの表示に使う)
function callHoursBlocked() {
  const p = state.callPolicy;
  if (!p?.enabled || !p.days?.length) return false;
  const jst = new Date(Date.now() + 9 * 3600 * 1000);
  const d = jst.getUTCDay();
  const m = jst.getUTCHours() * 60 + jst.getUTCMinutes();
  const mins = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
  const s = mins(p.start);
  const e = mins(p.end);
  if (s === e) return false;
  if (s < e) return p.days.includes(d) && m >= s && m < e;
  return (p.days.includes(d) && m >= s) || (p.days.includes((d + 6) % 7) && m < e);
}

function setTimer(name, fn, ms, repeat = false) {
  call.timers = call.timers || {};
  clearTimer(name);
  call.timers[name] = (repeat ? setInterval : setTimeout)(fn, ms);
}
function clearTimer(name) {
  if (call.timers?.[name] === undefined) return;
  clearTimeout(call.timers[name]);
  clearInterval(call.timers[name]);
  delete call.timers[name];
}

function fmtDuration() {
  const s = Math.max(0, Math.floor((Date.now() - (call.startedAt || Date.now())) / 1000));
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}

// 呼び出し音(音声ファイルを使わず、ブラウザで鳴らす)
let ringCtx = null;
let ringTimer = null;
function startRing(incoming) {
  stopRing();
  try {
    ringCtx = ringCtx || new (window.AudioContext || window.webkitAudioContext)();
    ringCtx.resume?.().catch(() => {});
    const beep = () => {
      const osc = ringCtx.createOscillator();
      const gain = ringCtx.createGain();
      osc.frequency.value = incoming ? 660 : 440;
      gain.gain.value = 0.08;
      osc.connect(gain).connect(ringCtx.destination);
      osc.start();
      osc.stop(ringCtx.currentTime + 0.35);
    };
    beep();
    ringTimer = setInterval(beep, 1800);
  } catch {}
}
function stopRing() {
  clearInterval(ringTimer);
  ringTimer = null;
}

const connectedCount = () => [...(call.users?.values() || [])].filter((p) => p.state === "connected").length;

function renderCall() {
  const modal = $("call-modal");
  if (call.phase === "idle") {
    modal.classList.add("hidden");
    modal.classList.remove("in-call");
    document.body.classList.remove("has-call");
    return;
  }
  modal.classList.remove("hidden");
  // 通話中は画面上部のバーにする。バーの分だけ画面を下げるので、ヘッダーと重ならない(グループは、参加者を見たいときに広げられる)
  const bar = call.phase === "active" && !(call.group && call.expanded);
  modal.classList.toggle("in-call", bar);
  document.body.classList.toggle("has-call", bar);
  if (call.group) {
    $("call-name").textContent = call.title || "グループ通話";
    setAvatar($("call-avatar"), call.title, call.icon, true);
  } else {
    setName($("call-name"), call.peer);
    setAvatar($("call-avatar"), call.peer, state.users[call.peer]);
  }
  const total = (call.roster?.size || 0) + 1;
  let status = call.notice;
  if (!status) {
    if (call.phase === "incoming") status = call.group ? `${displayName(call.from)}さんが通話を始めました` : "着信中...";
    else if (call.phase === "calling") status = "呼び出し中...";
    else if (call.phase === "connecting") status = "接続中...";
    else if (call.phase === "active") status = call.group ? (total > 1 ? `${total}人で通話中 ${fmtDuration()}` : `参加者を待っています ${fmtDuration()}`) : `通話中 ${fmtDuration()}`;
  }
  $("call-status").textContent = status || "";

  const showList = call.group && (call.phase === "active" || call.phase === "connecting");
  const list = $("call-members");
  list.classList.toggle("hidden", !showList);
  if (showList) {
    list.replaceChildren(el("li", "call-member", `${displayName(state.me.username)} (あなた)${call.muted ? " 🎤🚫" : ""}`));
    for (const name of call.roster || []) {
      const ok = call.users.get(name)?.state === "connected";
      list.appendChild(el("li", "call-member" + (ok ? "" : " pending"), displayName(name) + (ok ? "" : " (接続中...)")));
    }
  }

  const ended = call.phase === "ended";
  const idle = call.phase === "incoming" || call.phase === "calling";
  $("call-accept").classList.toggle("hidden", call.phase !== "incoming");
  $("call-accept").textContent = call.group ? "参加" : "応答";
  $("call-mute").classList.toggle("hidden", ended || idle);
  $("call-speaker").classList.toggle("hidden", ended || idle);
  $("call-members-btn").classList.toggle("hidden", !call.group || call.phase !== "active");
  $("call-end").classList.toggle("hidden", ended);
  $("call-end").textContent = call.phase === "incoming" ? (call.group ? "無視" : "拒否") : call.phase === "calling" ? "キャンセル" : call.group ? "退出" : "切る";
  $("call-mute").textContent = call.muted ? "🎤🚫" : "🎤";
  $("call-mute").title = call.muted ? "マイクのミュートを解除" : "マイクをミュート";
  $("call-mute").setAttribute("aria-pressed", String(!!call.muted));
  $("call-speaker").textContent = call.deafened ? "🔇" : "🔊";
  $("call-speaker").title = call.deafened ? "スピーカーのミュートを解除" : "スピーカーをミュート(相手の声を聞こえなくする)";
  $("call-speaker").setAttribute("aria-pressed", String(!!call.deafened));
}

function resetCall() {
  for (const key of Object.keys(call)) delete call[key];
  call.phase = "idle";
  renderCall();
  if (state.me && state.active) renderRoomHeader();
}

function closePeer(name) {
  const p = call.users?.get(name);
  if (!p) return;
  clearTimeout(p.timer);
  clearTimeout(p.lostTimer);
  try { p.pc.close(); } catch {}
  p.audio.srcObject = null;
  p.audio.remove();
  call.users.delete(name);
}

// 通話で使っているものをすべて止める(画面の表示は残す)
function releaseCall() {
  for (const name of Object.keys(call.timers || {})) clearTimer(name);
  stopRing();
  if (call.recorder && call.recorder.state !== "inactive") {
    try { call.recorder.stop(); } catch {}
  }
  call.levelCtx?.close().catch(() => {});
  for (const name of [...(call.users?.keys() || [])]) closePeer(name);
  call.stream?.getTracks().forEach((t) => t.stop());
  call.stream = call.recorder = call.levelCtx = null;
  call.pending = [];
}

// 終わった理由の表示。自分で操作した場合は、何も出さない
function callEndText(reason) {
  if (call.group && call.phase === "incoming") return reason === "hours" ? "通話できない時間帯になりました" : "";
  const caller = call.role === "caller";
  if (reason === "hours") return "通話できない時間帯になったため、通話を終了しました";
  if (reason === "left") return "グループから退出したため、通話を終了しました";
  if (reason === "hangup") return call.startedAt ? `通話を終了しました (${fmtDuration()})` : "";
  if (reason === "declined") return caller ? "通話を拒否されました" : "";
  if (reason === "cancelled") return caller ? "" : "着信が取り消されました";
  if (reason === "timeout" || reason === "missed") return caller ? "応答がありませんでした" : "不在着信";
  if (reason === "failed") return "通話をつなげられませんでした。ネットワークを確認してください。";
  if (reason === "blocked" || reason === "suspended") return "通話を終了しました";
  return "";
}

// 通話を終える。notifyがtrueなら、サーバー(相手)にも知らせる
function endCall(reason, notify = true) {
  if (call.phase === "idle" || call.phase === "ended") return;
  // グループの着信を無視するだけなら、サーバーに知らせることはない(まだ参加していない)
  if (notify && call.id && !(call.group && call.phase === "incoming")) api(`/api/calls/${enc(call.id)}/end`, { method: "POST", json: { reason } }).catch(() => {});
  const text = callEndText(reason);
  releaseCall();
  if (!text) return resetCall();
  call.phase = "ended";
  call.notice = text;
  renderCall();
  setTimeout(() => {
    if (call.phase === "ended" && call.notice === text) resetCall();
  }, 2000);
}

// 通話を始められなかったとき
function abortCall(e) {
  releaseCall();
  resetCall();
  alert(e instanceof TypeError ? "通話を始められませんでした。ネットワーク接続を確認してください。" : e.message);
}

// 通話モードのルール。はじめて通話するときだけ表示し、同意が必要
const callRulesKey = () => `peerline-call-rules-v1:${state.me.username}`;
function askCallRules(agreeText) {
  try {
    if (localStorage.getItem(callRulesKey())) return Promise.resolve(true);
  } catch {}
  return new Promise((resolve) => {
    const modal = $("call-rules-modal");
    const agree = $("call-rules-agree");
    const cancel = $("call-rules-cancel");
    agree.textContent = agreeText;
    const done = (ok) => {
      modal.classList.add("hidden");
      agree.removeEventListener("click", yes);
      cancel.removeEventListener("click", no);
      if (ok) {
        try {
          localStorage.setItem(callRulesKey(), "1");
        } catch {}
      }
      resolve(ok);
    };
    const yes = () => done(true);
    const no = () => done(false);
    agree.addEventListener("click", yes);
    cancel.addEventListener("click", no);
    modal.classList.remove("hidden");
  });
}

// マイクを使う。許可されていなければ、その場で案内を出し、許可し直したら続きから通話できる。
// ブラウザは、一度「ブロック」された許可の確認を、ページから出し直すことはできない。
// そのため、ブラウザの設定を変えてもらい、この画面のまま「もう一度確認」できるようにしている
async function ensureMic() {
  const constraints = { audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }, video: false };
  for (let attempt = 0; ; attempt++) {
    let err;
    try {
      return await navigator.mediaDevices.getUserMedia(constraints);
    } catch (e) {
      err = e;
    }
    if (err?.name === "NotFoundError" || err?.name === "OverconstrainedError") throw new Error("マイクが見つかりません。");
    if (err?.name !== "NotAllowedError" && err?.name !== "SecurityError") throw new Error("マイクを使えませんでした。他のアプリがマイクを使っていないか確認してください。");
    // ブラウザの許可の状態を調べる(調べられないブラウザもある)
    let state = "unknown";
    try {
      state = (await navigator.permissions.query({ name: "microphone" })).state;
    } catch {}
    // ブラウザは「許可」なのに断られたときは、条件を減らして1回だけやり直す
    if (state === "granted" && attempt === 0) {
      try {
        return await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
      } catch (e) {
        err = e;
      }
    }
    console.warn("microphone denied", state, err?.name, err?.message);
    if (!(await askMicPermission(attempt > 0, state, err))) return null;
  }
}

// マイクの許可の案内。「もう一度確認」で true、やめるなら false。ブラウザの設定が変わったら、自動で進む
function askMicPermission(again, permState = "unknown", err = null) {
  return new Promise((resolve) => {
    const modal = $("call-mic-modal");
    const retry = $("call-mic-retry");
    const cancel = $("call-mic-cancel");
    let status = null;
    $("call-mic-again").classList.toggle("hidden", !again);
    // ブラウザの許可が「許可」なのに使えないときは、原因が別にある(OSの設定・他のアプリ・サイトの設定など)
    const granted = permState === "granted";
    $("call-mic-granted").classList.toggle("hidden", !granted);
    $("call-mic-steps").classList.toggle("hidden", granted);
    $("call-mic-detail").textContent = err ? `詳細: ${err.name || "Error"}${err.message ? " - " + err.message : ""}(ブラウザの許可: ${permState})` : "";
    const done = (ok) => {
      modal.classList.add("hidden");
      retry.removeEventListener("click", yes);
      cancel.removeEventListener("click", no);
      if (status) status.onchange = null;
      resolve(ok);
    };
    const yes = () => done(true);
    const no = () => done(false);
    retry.addEventListener("click", yes);
    cancel.addEventListener("click", no);
    try {
      navigator.permissions?.query({ name: "microphone" }).then((s) => {
        status = s;
        s.onchange = () => s.state !== "denied" && done(true);
      }).catch(() => {});
    } catch {}
    modal.classList.remove("hidden");
  });
}

async function startCall() {
  const r = state.rooms.get(state.active);
  if (!r || (r.kind !== "dm" && r.kind !== "group") || call.phase !== "idle" || !canPostTo(r.id)) return;
  if (callHoursBlocked()) return alert(state.callPolicy.text);
  if (!callSupported()) return alert("このブラウザは通話に対応していません。通話の安全確認に必要な機能が使えないためです。");
  if (!(await askCallRules("同意して通話する"))) return;
  if (call.phase !== "idle") return;
  const group = r.kind === "group";
  const token = ++callSeq;
  Object.assign(call, {
    phase: group ? "connecting" : "calling", token, group, role: "caller", roomId: r.id,
    peer: group ? null : roomTitle(r), title: group ? r.name : roomTitle(r), icon: group ? roomAvatarInfo(r).url : null,
    users: new Map(), pending: [], roster: new Set(),
  });
  audioPlayer.pause();
  renderCall();
  renderRoomHeader();
  try {
    const stream = await ensureMic();
    if (call.token !== token) return stream?.getTracks().forEach((t) => t.stop()); // 発信前にキャンセルされた
    if (!stream) {
      releaseCall();
      return resetCall();
    }
    call.stream = stream;
    const res = await api("/api/calls", { method: "POST", json: { roomId: r.id } });
    if (call.token !== token) {
      api(`/api/calls/${enc(res.call.id)}/end`, { method: "POST", json: {} }).catch(() => {});
      return;
    }
    call.id = res.call.id;
    call.ice = res;
    if (group) return joinedGroup(res);
    startRing(false);
    setTimer("ring", () => endCall("timeout"), CALL_RING_MS);
  } catch (e) {
    if (call.token === token) abortCall(e);
  }
}

function onIncomingCall(info) {
  if (call.phase !== "idle" || !state.me) return;
  const group = !!info.group;
  const room = state.rooms.get(info.roomId);
  Object.assign(call, {
    phase: "incoming", token: ++callSeq, id: info.id, roomId: info.roomId, role: "callee", group, from: info.from,
    peer: group ? null : info.from, title: group ? room?.name || info.name : null, icon: group && room ? roomAvatarInfo(room).url : null,
    users: new Map(), pending: [], roster: new Set(),
  });
  renderCall();
  renderRoomHeader();
  startRing(true);
  setTimer("ring", () => endCall("missed", false), CALL_RING_MS + 5000);
  if (document.hidden || !document.hasFocus()) {
    if (group) showOSNotification("グループ通話", `${call.title} で${displayName(info.from)}さんが通話を始めました`, info.roomId, state.users[info.from]);
    else showOSNotification("着信", `${displayName(info.from)} から通話です`, info.roomId, state.users[info.from]);
  }
}

async function acceptCall() {
  if (call.phase !== "incoming") return;
  const id = call.id;
  if (callHoursBlocked()) {
    alert(state.callPolicy.text);
    return endCall("declined");
  }
  if (!callSupported()) {
    alert("このブラウザは通話に対応していません。通話の安全確認に必要な機能が使えないためです。");
    return endCall("declined");
  }
  if (!(await askCallRules(call.group ? "同意して参加" : "同意して応答"))) return endCall("declined");
  if (call.id !== id || call.phase !== "incoming") return;
  // 応答の通知(別の端末の着信表示を消す合図)が先に届いても、この端末の画面が消えないよう、先に状態を変える
  call.phase = "connecting";
  clearTimer("ring");
  stopRing();
  audioPlayer.pause();
  renderCall();
  try {
    const stream = await ensureMic();
    if (call.id !== id || call.phase !== "connecting") return stream?.getTracks().forEach((t) => t.stop());
    if (!stream) return endCall("declined"); // マイクを許可しないまま、やめた
    call.stream = stream;
    const res = await api(`/api/calls/${enc(id)}/accept`, { method: "POST" });
    if (call.id !== id || call.phase !== "connecting") return;
    call.ice = res;
    if (call.group) return joinedGroup(res);
    addPeer(call.peer); // 発信した人からの接続の申し込みを待つ
    drainSignals();
  } catch (e) {
    if (call.id !== id) return;
    // マイクが使えないなど、こちらの都合で応答できなかったときは、拒否として相手に伝える
    if (!e.status) api(`/api/calls/${enc(id)}/end`, { method: "POST", json: {} }).catch(() => {});
    abortCall(e);
  }
}

// グループ通話に入れた: すでにいる人それぞれに、こちらから接続を申し込む(あとから入る人は、その人から申し込まれる)
function joinedGroup(res) {
  call.roster = new Set(res.participants || []);
  enterActive();
  for (const name of call.roster) offerTo(name);
  drainSignals();
}

// 相手1人ぶんの接続を用意する(同じ相手の古い接続は閉じる)
function addPeer(name) {
  closePeer(name);
  const { iceServers, relayOnly } = call.ice;
  const pc = new RTCPeerConnection({ iceServers, iceTransportPolicy: relayOnly ? "relay" : "all" });
  const audio = document.createElement("audio");
  audio.autoplay = true;
  audio.playsInline = true;
  audio.muted = !!call.deafened;
  document.body.appendChild(audio);
  const peer = { name, pc, audio, state: "connecting" };
  call.users.set(name, peer);
  for (const track of call.stream.getTracks()) pc.addTrack(track, call.stream);
  pc.ontrack = (e) => {
    audio.srcObject = e.streams[0] || new MediaStream([e.track]);
    audio.play().catch(() => {});
  };
  pc.onconnectionstatechange = () => {
    if (call.users?.get(name) !== peer) return;
    const s = pc.connectionState;
    if (s === "connected") {
      clearTimeout(peer.timer);
      clearTimeout(peer.lostTimer);
      peer.state = "connected";
      onPeerConnected();
    } else if (s === "failed") peerFailed(name, peer);
    else if (s === "disconnected") {
      clearTimeout(peer.lostTimer);
      peer.lostTimer = setTimeout(() => call.users?.get(name) === peer && pc.connectionState !== "connected" && peerFailed(name, peer), 8000);
    }
  };
  peer.timer = setTimeout(() => call.users?.get(name) === peer && peer.state !== "connected" && peerFailed(name, peer), CALL_CONNECT_MS);
  return peer;
}

// 1対1なら通話の失敗。グループなら、その人との接続だけをあきらめる(ほかの人との通話は続く)
function peerFailed(name, peer) {
  if (call.users?.get(name) !== peer) return;
  if (!call.group) return endCall("failed");
  closePeer(name);
  renderCall();
}

// 接続先の候補が集まる(または時間切れになる)のを待つ。まとめて送るので、候補を1つずつ送る手間がない
function waitIce(pc) {
  return new Promise((resolve) => {
    if (pc.iceGatheringState === "complete") return resolve();
    const done = () => {
      clearTimeout(timer);
      pc.removeEventListener("icegatheringstatechange", check);
      resolve();
    };
    const check = () => pc.iceGatheringState === "complete" && done();
    const timer = setTimeout(done, CALL_ICE_WAIT_MS);
    pc.addEventListener("icegatheringstatechange", check);
  });
}

const sendSignal = (id, pc, to) =>
  api(`/api/calls/${enc(id)}/signal`, { method: "POST", json: { to, sdp: { type: pc.localDescription.type, sdp: pc.localDescription.sdp } } });

// 接続を申し込む(1対1では発信した側、グループではあとから入った側)
async function offerTo(name) {
  const id = call.id;
  const peer = addPeer(name);
  try {
    await peer.pc.setLocalDescription(await peer.pc.createOffer());
    await waitIce(peer.pc);
    if (call.id !== id || call.users?.get(name) !== peer) return;
    await sendSignal(id, peer.pc, name);
  } catch (e) {
    console.error("offer failed", e);
    if (call.id === id) peerFailed(name, peer);
  }
}

async function handleSignal(from, sdp) {
  if (!call.ice) {
    call.pending.push({ from, sdp }); // 通話に入る準備ができるまで取っておく
    return;
  }
  const id = call.id;
  const name = call.group ? from : call.peer;
  if (!name) return;
  let peer = null;
  try {
    if (sdp.type === "offer") {
      peer = addPeer(name);
      if (call.group && !call.roster.has(name)) {
        call.roster.add(name);
        renderCall();
      }
      await peer.pc.setRemoteDescription(sdp);
      await peer.pc.setLocalDescription(await peer.pc.createAnswer());
      await waitIce(peer.pc);
      if (call.id !== id || call.users?.get(name) !== peer) return;
      await sendSignal(id, peer.pc, name);
    } else if (sdp.type === "answer") {
      peer = call.users.get(name);
      if (peer) await peer.pc.setRemoteDescription(sdp);
    }
  } catch (e) {
    console.error("signal failed", e);
    if (call.id === id && peer) peerFailed(name, peer);
  }
}

function drainSignals() {
  const list = call.pending || [];
  call.pending = [];
  for (const s of list) handleSignal(s.from, s.sdp);
}

// 通話中の状態に入る(1対1ではつながった時、グループでは入れた時)
function enterActive() {
  if (call.phase === "active") return;
  clearTimer("ring");
  stopRing();
  call.phase = "active";
  call.startedAt = Date.now();
  renderCall();
  renderRoomHeader();
  setTimer("tick", renderCall, 1000, true);
  setTimer("ping", pingCall, CALL_PING_MS, true);
}

function onPeerConnected() {
  if (call.phase === "connecting") enterActive();
  renderCall();
  // だれかとつながってから、安全の確認を始める(つながる前や、1人だけで待っている間は何も送らない)
  if (!call.safety) {
    call.safety = true;
    startSafetyCheck();
  }
}

async function pingCall() {
  const id = call.id;
  try {
    const res = await api(`/api/calls/${enc(id)}/ping`, { method: "POST" });
    if (call.id !== id) return;
    if (res.status !== "active") return endCall(res.reason || "hangup", false);
    if (call.group && res.participants) {
      const others = new Set(res.participants.filter((u) => u !== state.me.username));
      for (const name of [...call.users.keys()]) if (!others.has(name)) closePeer(name);
      call.roster = others;
      renderCall();
    }
  } catch {}
}

// 安全のための自動チェック: つながったあとだけ、一定間隔で自分のマイクの音声を数秒分サーバーへ送る。
// 声がない区間は送らない。サーバー側で文字起こし→判定し、問題がなければ音声も文字起こしも破棄する
function startSafetyCheck() {
  const id = call.id;
  const track = call.stream?.getAudioTracks()[0];
  const type = RECORDER_TYPES.find((t) => MediaRecorder.isTypeSupported(t));
  if (!track || !type) return;

  let voiced = 0;
  let levelOk = true;
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    ctx.resume?.().catch(() => {});
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 1024;
    ctx.createMediaStreamSource(new MediaStream([track])).connect(analyser);
    const samples = new Float32Array(analyser.fftSize);
    call.levelCtx = ctx;
    setTimer("level", () => {
      analyser.getFloatTimeDomainData(samples);
      let sum = 0;
      for (const v of samples) sum += v * v;
      if (Math.sqrt(sum / samples.length) > VOICE_LEVEL) voiced++;
    }, 200, true);
  } catch {
    levelOk = false; // 音量を調べられない端末は、すべて送る
  }

  const cycle = () => {
    if (call.id !== id || call.phase !== "active") return;
    if (!connectedCount()) return setTimer("sample", cycle, 5000); // だれともつながっていない間は録音しない
    voiced = 0;
    const chunks = [];
    let recorder;
    try {
      recorder = new MediaRecorder(new MediaStream([track]), { mimeType: type, audioBitsPerSecond: 24000 });
    } catch (e) {
      console.warn("recorder failed", e);
      return;
    }
    recorder.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    recorder.onstop = () => {
      if (call.recorder === recorder) call.recorder = null;
      if (call.id !== id) return;
      const blob = new Blob(chunks, { type });
      // 失敗しても通話は続ける
      if (blob.size > 2000 && connectedCount() && (!levelOk || voiced >= 3)) api(`/api/calls/${enc(id)}/audio`, { method: "POST", form: blob }).catch(() => {});
      if (call.phase === "active") setTimer("sample", cycle, CALL_SAMPLE_EVERY_MS - CALL_SAMPLE_MS);
    };
    call.recorder = recorder;
    recorder.start();
    setTimer("sampleStop", () => recorder.state !== "inactive" && recorder.stop(), CALL_SAMPLE_MS);
  };
  cycle();
}

function onCallEvent(d) {
  if (d.event === "incoming") return onIncomingCall(d.call);
  if (d.callId !== call.id) return;
  if (d.event === "accepted" && call.role === "caller" && call.phase === "calling") {
    // 1対1: 相手が応答したので、接続を申し込む
    call.phase = "connecting";
    clearTimer("ring");
    stopRing();
    renderCall();
    offerTo(call.peer);
  } else if (d.event === "signal") handleSignal(d.from, d.sdp);
  else if (d.event === "joined" && call.group) {
    closePeer(d.username); // 入り直した人は、新しい接続を申し込んでくる
    call.roster.add(d.username);
    renderCall();
  } else if (d.event === "left" && call.group) {
    closePeer(d.username);
    call.roster.delete(d.username);
    renderCall();
  } else if (d.event === "ended") {
    // 自分の別の端末で応答された: この端末が着信中のときだけ、表示を消す
    if (d.reason === "taken") {
      if (call.phase === "incoming") endCall("taken", false);
    } else endCall(d.reason, false);
  }
}

$("call-btn").addEventListener("click", startCall);
$("group-call-btn").addEventListener("click", startCall);
$("call-accept").addEventListener("click", acceptCall);
$("call-end").addEventListener("click", () => endCall(call.phase === "incoming" ? "declined" : call.phase === "calling" ? "cancelled" : "hangup"));
$("call-mute").addEventListener("click", () => {
  call.muted = !call.muted;
  for (const track of call.stream?.getAudioTracks() || []) track.enabled = !call.muted;
  renderCall();
});
// スピーカーのミュート: 相手の声が聞こえなくなる(自分の声は相手に届く)
$("call-speaker").addEventListener("click", () => {
  call.deafened = !call.deafened;
  for (const p of call.users?.values() || []) p.audio.muted = call.deafened;
  renderCall();
});
$("call-members-btn").addEventListener("click", () => {
  call.expanded = !call.expanded;
  renderCall();
});
// 通話できない時間帯に入ったり出たりしたとき、ボタンの表示を直す
setInterval(() => {
  if (state.me && state.active && call.phase === "idle") renderRoomHeader();
}, 60000);

// ----- 通話の安全確認(管理者用) -----
const callflagModal = $("callflag-modal");
const CALL_CATEGORY = { sexual: "性的な内容", violence: "暴力・脅迫", harassment: "嫌がらせ・差別", self_harm: "自傷・自殺", illegal: "違法行為", privacy: "個人情報", other: "その他" };
const CALL_FLAG_STATE = { pending: "未対応", dismissed: "問題なし", penalized: "ペナルティ付与" };
let callflagSeq = 0; // 画面を更新した後に届いた、古い応答を捨てる

function openCallFlagModal() {
  if (!state.me?.admin) return;
  callflagModal.classList.remove("hidden");
  refreshCallFlags();
}
$("call-hours-save").addEventListener("click", async () => {
  const error = $("call-hours-error");
  error.textContent = "";
  const days = [...document.querySelectorAll("#call-hours-days input:checked")].map((i) => Number(i.value));
  try {
    const res = await api("/api/admin/call-hours", {
      method: "PUT",
      json: { enabled: $("call-hours-enabled").checked, start: $("call-hours-start").value, end: $("call-hours-end").value, days },
    });
    state.callPolicy = res.callHours;
    renderCallHours(res.callHours);
    renderRoomHeader();
    error.textContent = "保存しました";
  } catch (e) {
    error.textContent = e instanceof TypeError ? "保存できませんでした。ネットワーク接続を確認してください。" : e.message;
  }
});
$("open-callflag-btn").addEventListener("click", openCallFlagModal);
$("open-callflag-btn2").addEventListener("click", openCallFlagModal);
$("callflag-close").addEventListener("click", () => callflagModal.classList.add("hidden"));

function onCallFlag() {
  loadBootstrap().catch(() => {});
  playSound("notification");
  if (!document.hidden) showInAppToast("通話の安全確認", "確認が必要な音声があります", null, null, openCallFlagModal);
  if (!callflagModal.classList.contains("hidden")) refreshCallFlags();
}

async function refreshCallFlags() {
  if (callflagModal.classList.contains("hidden")) return;
  const seq = ++callflagSeq;
  $("callflag-error").textContent = "";
  const body = $("callflag-body");
  try {
    const d = await api("/api/admin/call-flags");
    if (seq !== callflagSeq) return;
    Object.assign(state.names, d.names);
    const top = body.scrollTop;
    // 再生中の音声を途切れさせないよう、再生中は一覧を作り直さない
    if ([...body.querySelectorAll("audio")].some((a) => !a.paused)) return;
    body.replaceChildren();
    if (!d.flags.length) body.appendChild(el("p", "note", "確認が必要な通話はありません。"));
    for (const f of d.flags) body.appendChild(buildCallFlag(f));
    body.scrollTop = top;
  } catch (e) {
    if (seq === callflagSeq) $("callflag-error").textContent = e instanceof TypeError ? "読み込めませんでした。ネットワーク接続を確認してください。" : e.message;
  }
}

function buildCallFlag(f) {
  const card = el("section", "recovery-card callflag-card");
  const head = el("div", "callflag-head");
  head.append(el("strong", null, `#${f.id} ${CALL_CATEGORY[f.category] || "その他"}`), el("span", `penalty-state ${f.status === "pending" ? "active" : ""}`, CALL_FLAG_STATE[f.status] || f.status));
  card.append(
    head,
    el("p", "recovery-line", `発言した人: ${nameWithId(f.speaker)} ・ 通話相手: ${String(f.partner).split(",").filter(Boolean).map(nameWithId).join("、")}`),
    el("p", "penalty-meta", lastSeenYearFmt.format(new Date(f.createdAt)) + (f.handledBy ? ` ・ 対応: ${nameWithId(f.handledBy)}` : "")),
    el("p", "recovery-warn", `AIの判断: ${f.reason}`)
  );
  if (f.transcript) card.append(el("p", "callflag-label", "文字起こし(間違いを含むことがあります)"), el("p", "callflag-text", f.transcript));
  if (f.hasAudio) {
    const audio = document.createElement("audio");
    audio.controls = true;
    audio.preload = "none";
    audio.src = `${API_BASE}/admin/call-flags/${f.id}/audio`;
    card.appendChild(audio);
  } else if (f.status === "pending") card.appendChild(el("p", "note", "音声は保存されていません(文字起こしだけです)。"));
  if (f.status === "pending") {
    const actions = el("div", "callflag-actions");
    const dismiss = el("button", "header-btn", "問題なし(破棄)");
    dismiss.type = "button";
    dismiss.addEventListener("click", async () => {
      if (!confirm("この確認を「問題なし」にしますか？\n文字起こしと音声は削除されます。")) return;
      dismiss.disabled = true;
      try {
        await api(`/api/admin/call-flags/${f.id}`, { method: "PUT", json: { action: "dismiss" } });
        loadBootstrap().catch(() => {});
      } catch (e) {
        $("callflag-error").textContent = e.message;
      }
      refreshCallFlags();
    });
    const penalty = el("button", "header-btn danger-btn", "ペナルティを加える");
    penalty.type = "button";
    penalty.addEventListener("click", () => openPenaltyModal(f.speaker, f.id));
    actions.append(dismiss, penalty);
    card.appendChild(actions);
  }
  return card;
}

// モーダルの外側クリックで閉じる
const modals = [$("official-modal"), profileModal, viewerModal, videoModal, recoveryModal, callflagModal, penaltyModal, groupModal, membersModal, addMemberModal, readersModal, $("forward-modal"), $("emoji-modal"), stickerModal, userModal];
for (const modal of modals) {
  modal.addEventListener("mousedown", (e) => {
    if (e.target === modal) modal.classList.add("hidden");
  });
}
// Escで一番手前のモーダルを閉じる
document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape" || e.isComposing) return;
  modals.filter((modal) => !modal.classList.contains("hidden")).at(-1)?.classList.add("hidden");
});

// ===== 初期化 =====
async function bootPeerLINE() {
  registerAppServiceWorker().catch((e) => console.warn("service worker registration failed", e));
  $("account-nav-btn").classList.toggle("hidden", !isPWA());
  $("account-settings-row").classList.toggle("hidden", !isPWA());
  // アカウントを追加する間は、今のアカウントを開かずにログイン画面を出す
  if (isPWA() && addingAccount()) {
    showAuth();
    $("add-account-cancel").classList.remove("hidden");
    return renderSavedAccounts(false);
  }
  try {
    await startApp();
  } catch {
    showAuth();
    renderSavedAccounts();
  }
}