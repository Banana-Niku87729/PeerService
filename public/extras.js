"use strict";

// 演出用トークはこのページのメモリーだけに保持する。
const eggRooms = new Set();
let eggGame = null;
let stopEggGame = () => {};
const eggNames = { "2048": "2048", breakout: "Breakout" };

function renderEggRooms(list) {
  for (const key of eggRooms) {
    const row = el("li", "room-item" + (eggGame === key ? " active" : ""));
    const avatar = el("div", "avatar-circle egg-avatar", key === "2048" ? "2048" : "▦");
    const info = el("div", "room-info");
    info.append(el("div", "room-name", eggNames[key]), el("div", "room-preview", "ゲーム"));
    row.append(avatar, info);
    row.tabIndex = 0;
    row.setAttribute("role", "button");
    row.addEventListener("click", () => openEggGame(key));
    row.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        openEggGame(key);
      }
    });
    list.append(row);
  }
  return eggRooms.size;
}

function handleEggCommand(value, source) {
  const command = value.trim().toLowerCase();
  if (command === "!2048!" || command === "!breakout!") {
    const key = command.slice(1, -1);
    eggRooms.add(key);
    openEggGame(key);
    return true;
  }
  if (command === "!elonmusk!") {
    document.documentElement.classList.add("egg-x");
    return true;
  }
  if (source !== "friend") return false;
  if (command === "!dinnerbone!" || command === "!grumm!") {
    document.documentElement.classList.add("egg-upside");
    return true;
  }
  if (command === "!_jeb!") {
    document.documentElement.classList.add("egg-rainbow");
    return true;
  }
  if (command === "!grav!") {
    startGravityEgg();
    return true;
  }
  return false;
}

function closeEggGame() {
  if (!eggGame) return;
  stopEggGame();
  stopEggGame = () => {};
  eggGame = null;
  $("egg-game").replaceChildren();
  $("egg-game").classList.add("hidden");
  $("app").classList.remove("egg-game-open");
}

function openEggGame(key) {
  closeRoom();
  eggGame = key;
  $("app").classList.add("in-chat", "egg-game-open");
  const panel = $("egg-game");
  panel.classList.remove("hidden");
  const header = el("div", "egg-game-header");
  const back = el("button", "egg-back", "‹");
  back.type = "button";
  back.setAttribute("aria-label", "トーク一覧へ");
  back.addEventListener("click", closeRoom);
  header.append(back, el("strong", "", eggNames[key]));
  const content = el("div", "egg-game-content");
  panel.append(header, content);
  stopEggGame = key === "2048" ? mount2048(content) : mountBreakout(content);
  renderRoomList();
}

function gameControls(root, title) {
  const bar = el("div", "egg-controls");
  const score = el("span", "", "");
  const reset = el("button", "", "やり直す");
  bar.append(el("strong", "", title), score, reset);
  root.append(bar);
  return { score, reset };
}

function mount2048(root) {
  const { score, reset } = gameControls(root, "2048");
  const board = el("div", "tiles-board");
  board.setAttribute("aria-label", "2048 ゲーム盤");
  const status = el("p", "egg-status", "矢印キー、スワイプ、または下のボタンで移動します。");
  const arrows = el("div", "egg-arrows");
  root.append(board, status, arrows);
  let cells, points;
  function spawn() {
    const empty = cells.flatMap((v, i) => v ? [] : [i]);
    if (empty.length) cells[empty[Math.floor(Math.random() * empty.length)]] = Math.random() < 0.9 ? 2 : 4;
  }
  function draw() {
    board.replaceChildren(...cells.map((v) => {
      const tile = el("div", "tile", v ? String(v) : "");
      tile.dataset.value = String(v);
      return tile;
    }));
    score.textContent = "スコア " + points;
    const moves = cells.some((v, i) => !v || (i % 4 < 3 && v === cells[i + 1]) || (i < 12 && v === cells[i + 4]));
    status.textContent = !moves ? "ゲームオーバー" : cells.includes(2048) ? "2048 に到達しました！" : "矢印キー、スワイプ、または下のボタンで移動します。";
  }
  function start() {
    cells = Array(16).fill(0);
    points = 0;
    spawn();
    spawn();
    draw();
  }
  function move(direction) {
    const before = cells.join(",");
    for (let line = 0; line < 4; line++) {
      const indices = Array.from({ length: 4 }, (_, n) => {
        const p = direction === "right" || direction === "down" ? 3 - n : n;
        return direction === "left" || direction === "right" ? line * 4 + p : p * 4 + line;
      });
      const values = indices.map((i) => cells[i]).filter(Boolean);
      const merged = [];
      for (let n = 0; n < values.length; n++) {
        if (values[n] === values[n + 1]) {
          merged.push(values[n] * 2);
          points += values[n] * 2;
          n++;
        } else merged.push(values[n]);
      }
      indices.forEach((i, n) => { cells[i] = merged[n] || 0; });
    }
    if (before !== cells.join(",")) {
      spawn();
      draw();
    }
  }
  const keys = { ArrowLeft: "left", ArrowRight: "right", ArrowUp: "up", ArrowDown: "down" };
  const keydown = (e) => {
    if (keys[e.key] && !document.querySelector(".modal-overlay:not(.hidden)")) {
      e.preventDefault();
      move(keys[e.key]);
    }
  };
  document.addEventListener("keydown", keydown);
  let touch;
  board.addEventListener("pointerdown", (e) => {
    touch = [e.clientX, e.clientY];
    board.setPointerCapture(e.pointerId);
  });
  board.addEventListener("pointerup", (e) => {
    if (!touch) return;
    const dx = e.clientX - touch[0], dy = e.clientY - touch[1];
    touch = null;
    if (Math.max(Math.abs(dx), Math.abs(dy)) < 20) return;
    move(Math.abs(dx) > Math.abs(dy) ? dx > 0 ? "right" : "left" : dy > 0 ? "down" : "up");
  });
  for (const [label, dir] of [["←", "left"], ["↑", "up"], ["↓", "down"], ["→", "right"]]) {
    const button = el("button", "", label);
    button.addEventListener("click", () => move(dir));
    arrows.append(button);
  }
  reset.addEventListener("click", start);
  start();
  return () => document.removeEventListener("keydown", keydown);
}

function mountBreakout(root) {
  const { score, reset } = gameControls(root, "Breakout");
  const canvas = document.createElement("canvas");
  canvas.width = 480;
  canvas.height = 360;
  canvas.className = "breakout-board";
  canvas.tabIndex = 0;
  canvas.setAttribute("aria-label", "ブロック崩し。左右キーまたはポインターでパドルを動かします");
  const status = el("p", "egg-status", "左右キー、マウス、またはタッチでパドルを動かします。");
  root.append(canvas, status);
  const ctx = canvas.getContext("2d");
  let paddle, ball, bricks, points, lives, ended, frame, last;
  function serve() {
    ball = { x: 240, y: 285, vx: 150, vy: -195 };
  }
  function start() {
    paddle = 240;
    points = 0;
    lives = 3;
    ended = false;
    bricks = Array.from({ length: 40 }, (_, i) => ({ x: 10 + i % 8 * 58, y: 35 + Math.floor(i / 8) * 21, live: true }));
    serve();
    status.textContent = "左右キー、マウス、またはタッチでパドルを動かします。";
  }
  function update(dt) {
    if (ended) return;
    if (held.has("ArrowLeft")) paddle -= 300 * dt;
    if (held.has("ArrowRight")) paddle += 300 * dt;
    paddle = Math.max(38, Math.min(442, paddle));
    ball.x += ball.vx * dt;
    ball.y += ball.vy * dt;
    if (ball.x < 6 || ball.x > 474) {
      ball.x = Math.max(6, Math.min(474, ball.x));
      ball.vx *= -1;
    }
    if (ball.y < 6) { ball.y = 6; ball.vy = Math.abs(ball.vy); }
    if (ball.vy > 0 && ball.y + 6 >= 322 && ball.y - 6 <= 334 && Math.abs(ball.x - paddle) < 44) {
      ball.y = 315;
      const angle = (ball.x - paddle) / 44 * 1.1;
      ball.vx = 245 * Math.sin(angle);
      ball.vy = -245 * Math.cos(angle);
    }
    for (const brick of bricks) {
      if (brick.live && ball.x + 6 > brick.x && ball.x - 6 < brick.x + 54 && ball.y + 6 > brick.y && ball.y - 6 < brick.y + 17) {
        brick.live = false;
        ball.vy *= -1;
        points += 10;
        break;
      }
    }
    if (bricks.every((b) => !b.live)) { ended = true; status.textContent = "クリア！"; }
    if (ball.y > 366) {
      lives--;
      if (!lives) { ended = true; status.textContent = "ゲームオーバー"; }
      else serve();
    }
  }
  function draw() {
    ctx.fillStyle = "#182438";
    ctx.fillRect(0, 0, 480, 360);
    bricks.forEach((b, i) => {
      if (b.live) {
        ctx.fillStyle = ["#f17979", "#f7ab63", "#efd567", "#69c99a", "#72a9ee"][Math.floor(i / 8)];
        ctx.fillRect(b.x, b.y, 54, 17);
      }
    });
    ctx.fillStyle = "#8eddbb";
    ctx.fillRect(paddle - 38, 322, 76, 12);
    ctx.beginPath();
    ctx.arc(ball.x, ball.y, 6, 0, Math.PI * 2);
    ctx.fillStyle = "#fff";
    ctx.fill();
    score.textContent = `スコア ${points} · 残り ${lives}`;
  }
  function tick(now) {
    const dt = last ? Math.min((now - last) / 1000, 0.025) : 0;
    last = now;
    update(dt);
    draw();
    frame = requestAnimationFrame(tick);
  }
  const held = new Set();
  const down = (e) => {
    if ((e.key === "ArrowLeft" || e.key === "ArrowRight") && !document.querySelector(".modal-overlay:not(.hidden)")) {
      e.preventDefault();
      held.add(e.key);
    }
  };
  const up = (e) => held.delete(e.key);
  const blur = () => held.clear();
  const pointer = (e) => {
    const rect = canvas.getBoundingClientRect();
    paddle = Math.max(38, Math.min(442, (e.clientX - rect.left) * 480 / rect.width));
  };
  canvas.addEventListener("pointermove", pointer);
  canvas.addEventListener("pointerdown", (e) => { canvas.setPointerCapture(e.pointerId); pointer(e); });
  document.addEventListener("keydown", down);
  document.addEventListener("keyup", up);
  window.addEventListener("blur", blur);
  reset.addEventListener("click", start);
  start();
  frame = requestAnimationFrame(tick);
  return () => {
    cancelAnimationFrame(frame);
    document.removeEventListener("keydown", down);
    document.removeEventListener("keyup", up);
    window.removeEventListener("blur", blur);
  };
}

function startGravityEgg() {
  if (document.getElementById("gravity-egg")) return;
  const overlay = el("div", "gravity-egg");
  overlay.id = "gravity-egg";
  const close = el("button", "gravity-close", "演出を閉じる");
  overlay.append(close);
  const pieces = [];
  const targets = document.querySelectorAll(".nav-rail button:not(.hidden), .sidebar-header, .search-box, .room-item, .room-header, .compose-area, .msg-row, .empty-state");
  for (const target of targets) {
    const rect = target.getBoundingClientRect();
    if (rect.width < 10 || rect.height < 10 || rect.bottom < 0 || rect.top > innerHeight) continue;
    const piece = el("div", "gravity-piece");
    const snapshot = target.cloneNode(true);
    snapshot.removeAttribute("id");
    snapshot.querySelectorAll("[id]").forEach((node) => node.removeAttribute("id"));
    snapshot.inert = true;
    piece.append(snapshot);
    const style = getComputedStyle(target);
    piece.style.cssText = `left:${rect.left}px;top:${rect.top}px;width:${rect.width}px;height:${rect.height}px;background:${style.backgroundColor === "rgba(0, 0, 0, 0)" ? "#526476" : style.backgroundColor};color:${style.color}`;
    const p = { node: piece, x: rect.left, y: rect.top, w: rect.width, h: rect.height, vx: (Math.random() - .5) * 100, vy: 0, drag: null };
    piece.addEventListener("pointerdown", (e) => {
      p.drag = { x: e.clientX - p.x, y: e.clientY - p.y, lastX: e.clientX, lastY: e.clientY };
      piece.setPointerCapture(e.pointerId);
    });
    piece.addEventListener("pointermove", (e) => {
      if (!p.drag) return;
      p.vx = (e.clientX - p.drag.lastX) * 35;
      p.vy = (e.clientY - p.drag.lastY) * 35;
      p.x = e.clientX - p.drag.x;
      p.y = e.clientY - p.drag.y;
      p.drag.lastX = e.clientX;
      p.drag.lastY = e.clientY;
    });
    for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) piece.addEventListener(type, () => { p.drag = null; });
    pieces.push(p);
    overlay.append(piece);
  }
  document.body.append(overlay);
  let frame, last;
  function tick(now) {
    const dt = last ? Math.min((now - last) / 1000, .03) : 0;
    last = now;
    for (const p of pieces) {
      if (!p.drag) {
        const previousBottom = p.y + p.h;
        p.vy += 850 * dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        const right = Math.max(0, innerWidth - p.w), floor = Math.max(0, innerHeight - p.h);
        if (p.x < 0 || p.x > right) { p.x = Math.max(0, Math.min(right, p.x)); p.vx *= -.65; }
        if (p.y > floor) { p.y = floor; p.vy *= -.45; p.vx *= .94; }
        for (const other of pieces) {
          if (other === p || other.drag || p.vy <= 0) continue;
          if (p.x < other.x + other.w && p.x + p.w > other.x && previousBottom <= other.y && p.y + p.h >= other.y) {
            p.y = other.y - p.h;
            p.vy *= -.35;
            p.vx *= .9;
          }
        }
      }
      p.node.style.left = p.x + "px";
      p.node.style.top = p.y + "px";
    }
    frame = requestAnimationFrame(tick);
  }
  const finish = () => {
    cancelAnimationFrame(frame);
    overlay.remove();
    document.removeEventListener("keydown", escape);
  };
  const escape = (e) => { if (e.key === "Escape") finish(); };
  close.addEventListener("click", finish);
  document.addEventListener("keydown", escape);
  close.focus();
  frame = requestAnimationFrame(tick);
}

// テーマと季節の設定はこのブラウザに保存する。
function readAppearance(key, fallback) {
  try { return localStorage.getItem(key) ?? fallback; } catch { return fallback; }
}
function saveAppearance(key, value) {
  try { localStorage.setItem(key, value); } catch {}
}
const themeSelect = $("appearance-theme");
const seasonSelect = $("appearance-season");
const systemDark = matchMedia("(prefers-color-scheme: dark)");
themeSelect.value = readAppearance("peerline-theme", "system");
// 季節テーマ。期間は日本時間で、サーバー(hub.js の seasonThemes)と同じにする
const SEASONS = {
  halloween: ["ハロウィン", "10/25〜31"],
  christmas: ["クリスマス", "12/20〜26"],
  countdown: ["新年カウントダウン", "12/27〜31"],
  newyear: ["お正月", "1/1〜7"],
};
const JST = 9 * 3600 * 1000;
const jstNow = () => new Date(Date.now() + JST);
function seasonOf(date) {
  const month = date.getUTCMonth() + 1, day = date.getUTCDate();
  return month === 10 && day >= 25 ? "halloween"
    : month === 12 && day >= 20 && day <= 26 ? "christmas"
    : month === 12 && day >= 27 ? "countdown"
    : month === 1 && day <= 7 ? "newyear" : "";
}
let lastSeason = seasonOf(jstNow());
let seasonOptions = "";

// "auto"(期間中のテーマ) / "off" / テーマ名
function seasonChoice() {
  const value = readAppearance("peerline-season", "auto");
  return value === "off" || Object.hasOwn(SEASONS, value) ? value : "auto";
}

// 選択肢を作り直す。まだ解放していないテーマは選べないようにして、解放できる日を出す
function renderSeasonSelect(current) {
  const unlocked = new Set(state.me?.themes || []);
  if (current) unlocked.add(current);
  const options = [["auto", "自動（期間中のテーマ）", true], ["off", "なし", true]];
  for (const [key, [name, period]] of Object.entries(SEASONS))
    options.push([key, unlocked.has(key) ? name : `🔒 ${name}（${period}に開くと解放）`, unlocked.has(key)]);
  const signature = JSON.stringify(options);
  if (signature !== seasonOptions) {
    seasonOptions = signature;
    seasonSelect.replaceChildren(...options.map(([value, text, enabled]) => {
      const option = new Option(text, value);
      option.disabled = !enabled;
      return option;
    }));
  }
  const choice = seasonChoice();
  const usable = choice === "auto" || choice === "off" || unlocked.has(choice);
  seasonSelect.value = usable ? choice : "auto";
  return seasonSelect.value;
}

function applyAppearance() {
  const root = document.documentElement;
  root.classList.toggle("theme-dark", themeSelect.value === "dark" || (themeSelect.value === "system" && systemDark.matches));
  tellShell({ t: "theme", dark: root.classList.contains("theme-dark") });
  const current = seasonOf(jstNow());
  const choice = renderSeasonSelect(current);
  const season = choice === "off" ? "" : choice === "auto" ? current : choice;
  if (root.dataset.season !== season) root.dataset.season = season;
  // 季節のテーマの間は、タブのアイコンも差し替える(年末年始は同じアイコン)
  const icon = document.querySelector('link[rel="icon"]');
  const href = { christmas: "peerline_xmas.png", countdown: "peerline-countdown.png", newyear: "peerline-countdown.png" }[season] || "peerline.png";
  if (icon.getAttribute("href") !== href) icon.setAttribute("href", href);
  updateCountdown();
  if (current !== lastSeason) {
    lastSeason = current;
    // 開いたまま期間に入ったときも、解放を記録してもらう
    if (current && state.me) loadBootstrap().catch(() => {});
  }
}

// ----- 新年のカウントダウン -----
let lastRemaining = null;
let greetingTimer = null;
function updateCountdown() {
  const show = document.documentElement.dataset.season === "countdown";
  const now = jstNow();
  const year = now.getUTCFullYear() + 1;
  const remaining = Math.ceil((Date.UTC(year, 0, 1) - now.getTime()) / 1000);
  const two = (n) => String(n).padStart(2, "0");
  const days = Math.floor(remaining / 86400);
  const clock = `${two(Math.floor(remaining / 3600) % 24)}:${two(Math.floor(remaining / 60) % 60)}:${two(remaining % 60)}`;
  for (const box of document.querySelectorAll(".countdown")) {
    box.classList.toggle("hidden", !show);
    box.querySelector(".countdown-label").textContent = `${year}年まで あと`;
    box.querySelector(".countdown-time").textContent = days ? `${days}日 ${clock}` : clock;
  }
}

// 最後の10秒は大きく数えて、0時になったら新年のあいさつを出す
function tickCountdown() {
  const overlay = $("newyear-overlay");
  const now = jstNow();
  const eve = seasonOf(now) === "countdown";
  const remaining = eve ? Math.ceil((Date.UTC(now.getUTCFullYear() + 1, 0, 1) - now.getTime()) / 1000) : null;
  const enabled = seasonChoice() !== "off";
  // 直前まで10秒を切っていて、年が明けた
  const crossed = lastRemaining !== null && lastRemaining <= 10 && !eve && now.getUTCMonth() === 0 && now.getUTCDate() === 1;
  lastRemaining = remaining;
  if (crossed) {
    applyAppearance();
    if (!enabled) return overlay.classList.add("hidden");
    overlay.replaceChildren(el("strong", "", String(now.getUTCFullYear())), el("span", "", "あけましておめでとうございます"));
    overlay.className = "newyear-overlay greeting";
    greetingTimer = setTimeout(() => { overlay.className = "newyear-overlay hidden"; greetingTimer = null; }, 10000);
    return;
  }
  if (enabled && eve && remaining <= 10) {
    overlay.textContent = String(remaining);
    overlay.className = "newyear-overlay";
  } else if (!greetingTimer) overlay.classList.add("hidden");
  updateCountdown();
}
setInterval(tickCountdown, 250);

themeSelect.addEventListener("change", () => { saveAppearance("peerline-theme", themeSelect.value); applyAppearance(); });
seasonSelect.addEventListener("change", () => { saveAppearance("peerline-season", seasonSelect.value); applyAppearance(); });
systemDark.addEventListener("change", applyAppearance);

// 送信音・受信音(鳴らすかどうかの判定は app.js の playSound)
for (const kind of ["send", "receive"]) {
  const check = $(`sound-${kind}`);
  check.checked = readAppearance(`peerline-sound-${kind}`, "on") !== "off";
  check.addEventListener("change", () => saveAppearance(`peerline-sound-${kind}`, check.checked ? "on" : "off"));
}
document.addEventListener("visibilitychange", applyAppearance);
setInterval(applyAppearance, 60000);
applyAppearance();
bootPeerLINE();