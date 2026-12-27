"use strict";

// オンライン広場。サーバー側は src/hub.js の「オンライン広場」
const API = "/peerapi";
const RADIUS = 24; // 歩ける広さ(src/hub.js の PLAZA_RADIUS と合わせる)
const FOUNTAIN = 3; // 噴水には入れない
const SPEED = 6; // 1秒に進む距離
const TURN = 1.8; // 1秒に向きが変わる角度
const SEND_MS = 200; // 位置を送る間隔(動いたときだけ)
const CHAT_MAX = 100;
const BUBBLE_MS = 7000;

const $ = (id) => document.getElementById(id);
const people = new Map(); // ID -> { name, avatar, group, target, ... }
const pressed = new Set();
const stick = { x: 0, y: 0 };
let me = null; // 自分のID
let socket = null;
let retries = 0;
let cameraYaw = 0;
let lastSent = { at: 0, x: NaN, z: NaN, r: NaN };

// ===== 画面の部品 =====
function notice(text, { retry = false, home = false } = {}) {
  $("notice").hidden = !text;
  $("notice-text").textContent = text || "";
  $("retry-btn").hidden = !retry;
  $("home-link").hidden = !home;
}

function log(text, { name, kind } = {}) {
  const box = $("chat-log");
  const atEnd = box.scrollHeight - box.scrollTop - box.clientHeight < 30;
  const line = document.createElement("li");
  if (kind) line.className = kind;
  if (name) {
    const who = document.createElement("b");
    who.textContent = `${name}: `;
    line.append(who);
  }
  line.append(text); // 文字として追加するので、HTMLとしては動かない
  box.append(line);
  while (box.children.length > 100) box.firstChild.remove();
  if (atEnd) box.scrollTop = box.scrollHeight;
}

function renderPeople() {
  $("people-count").textContent = people.size;
  $("people-list").replaceChildren(
    ...[...people].map(([id, p]) => {
      const row = document.createElement("li");
      const who = document.createElement("span");
      who.className = "who";
      who.textContent = id === me ? `${p.name}(あなた)` : p.name;
      const small = document.createElement("small");
      small.textContent = id;
      who.append(small);
      row.append(who);
      if (id !== me) {
        const block = document.createElement("button");
        block.type = "button";
        block.textContent = "ブロック";
        block.addEventListener("click", () => blockUser(id, p.name));
        row.append(block);
      }
      return row;
    })
  );
}

async function blockUser(id, name) {
  if (!confirm(`${name}(${id})をブロックしますか?\n広場でお互いに見えなくなり、トークも届かなくなります。解除はPeerLINEの設定からできます。`)) return;
  try {
    const res = await fetch(`${API}/blocks`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Account": me },
      body: JSON.stringify({ username: id }),
    });
    if (!res.ok) throw new Error((await res.json()).error);
  } catch (e) {
    log(e.message || "ブロックできませんでした。", { kind: "error" });
  }
}

// ===== 3D =====
let scene, camera, renderer;

function buildWorld() {
  renderer = new THREE.WebGLRenderer({ canvas: $("view"), antialias: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  scene = new THREE.Scene();
  scene.background = new THREE.Color(0x87ceeb);
  scene.fog = new THREE.Fog(0x87ceeb, 35, 75);
  camera = new THREE.PerspectiveCamera(65, 1, 0.1, 120);
  camera.position.set(0, 6, 18); // 入る前は、全体を眺める
  camera.lookAt(0, 1, 0);
  scene.add(new THREE.HemisphereLight(0xffffff, 0x88aa77, 0.75));
  const sun = new THREE.DirectionalLight(0xfff4dd, 0.35);
  sun.position.set(10, 20, 8);
  scene.add(sun);

  const add = (geometry, color, x, y, z) => {
    const mesh = new THREE.Mesh(geometry, new THREE.MeshLambertMaterial({ color }));
    mesh.position.set(x, y, z);
    scene.add(mesh);
    return mesh;
  };
  add(new THREE.CircleGeometry(80, 48), 0x5fa04e, 0, -0.02, 0).rotation.x = -Math.PI / 2;
  add(new THREE.CircleGeometry(12, 48), 0xc9b893, 0, 0, 0).rotation.x = -Math.PI / 2;
  // 噴水
  add(new THREE.CylinderGeometry(2.4, 2.6, 0.6, 32), 0x9aa0a8, 0, 0.3, 0);
  add(new THREE.CylinderGeometry(2.1, 2.1, 0.1, 32), 0x4aa8e0, 0, 0.6, 0);
  add(new THREE.CylinderGeometry(0.3, 0.45, 1.6, 16), 0x9aa0a8, 0, 1.2, 0);
  add(new THREE.SphereGeometry(0.45, 16, 12), 0x8fd3ff, 0, 2.1, 0);
  // 広場のまわりの木
  for (let i = 0; i < 28; i++) {
    const angle = (i / 28) * Math.PI * 2;
    const far = RADIUS + 3 + (i % 3) * 2;
    const x = Math.sin(angle) * far;
    const z = Math.cos(angle) * far;
    add(new THREE.CylinderGeometry(0.25, 0.35, 2, 8), 0x7a5230, x, 1, z);
    add(new THREE.ConeGeometry(1.7, 3.6, 10), i % 2 ? 0x2f7d3b : 0x3d8f48, x, 3.6, z);
  }

  const resize = () => {
    renderer.setSize(innerWidth, innerHeight, false);
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
  };
  addEventListener("resize", resize);
  resize();
}

// 文字やアイコンを描いた、いつもカメラを向く板
function makeSprite(width, height, draw, scale) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  draw(ctx);
  const texture = new THREE.CanvasTexture(canvas);
  texture.minFilter = THREE.LinearFilter;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, transparent: true, depthWrite: false }));
  sprite.scale.set((width / 100) * scale, (height / 100) * scale, 1);
  return { sprite, texture, ctx };
}

function dispose(object) {
  object.traverse((o) => {
    if (o.geometry && !o.isSprite) o.geometry.dispose(); // 板(Sprite)の形は全員で共有しているので残す
    o.material?.map?.dispose();
    o.material?.dispose();
  });
  object.parent?.remove(object);
}

const FONT = "system-ui, 'Hiragino Sans', 'Yu Gothic UI', Meiryo, sans-serif";

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function nameTag(name, avatar, color) {
  const measure = document.createElement("canvas").getContext("2d");
  measure.font = `bold 32px ${FONT}`;
  const textWidth = Math.min(420, Math.ceil(measure.measureText(name).width));
  const width = textWidth + 92;
  const tag = makeSprite(width, 68, (ctx) => {
    ctx.fillStyle = "rgba(30,34,42,.8)";
    roundRect(ctx, 0, 0, width, 68, 34);
    ctx.fill();
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(34, 34, 28, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#fff";
    ctx.font = `bold 32px ${FONT}`;
    ctx.textBaseline = "middle";
    ctx.fillText(name, 72, 36, textWidth);
    ctx.textAlign = "center";
    ctx.fillText([...name][0].toUpperCase(), 34, 36);
  }, 0.62);
  if (avatar) {
    const img = new Image();
    img.onload = () => {
      const side = Math.min(img.naturalWidth, img.naturalHeight);
      tag.ctx.save();
      tag.ctx.beginPath();
      tag.ctx.arc(34, 34, 28, 0, Math.PI * 2);
      tag.ctx.clip();
      tag.ctx.drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 6, 6, 56, 56);
      tag.ctx.restore();
      tag.texture.needsUpdate = true;
    };
    img.src = avatar;
  }
  return tag.sprite;
}

function bubble(text) {
  const measure = document.createElement("canvas").getContext("2d");
  measure.font = `30px ${FONT}`;
  const lines = [""];
  for (const char of text) {
    if (measure.measureText(lines[lines.length - 1] + char).width > 400) lines.push("");
    lines[lines.length - 1] += char;
  }
  if (lines.length > 4) {
    lines.length = 4;
    lines[3] = `${[...lines[3]].slice(0, -1).join("")}…`;
  }
  const width = Math.ceil(Math.max(...lines.map((l) => measure.measureText(l).width))) + 44;
  const height = lines.length * 40 + 28;
  const { sprite } = makeSprite(width, height, (ctx) => {
    ctx.fillStyle = "#fff";
    roundRect(ctx, 0, 0, width, height, 22);
    ctx.fill();
    ctx.fillStyle = "#222";
    ctx.font = `30px ${FONT}`;
    ctx.textBaseline = "middle";
    lines.forEach((l, i) => ctx.fillText(l, 22, 35 + i * 40));
  }, 0.62);
  sprite.position.y = 2.65 + sprite.scale.y / 2;
  return sprite;
}

function addPerson(p) {
  removePerson(p.u);
  let hash = 0;
  for (const c of p.u) hash = (hash * 31 + c.charCodeAt(0)) % 360;
  const color = `hsl(${hash}, 65%, 45%)`;
  const group = new THREE.Group();
  const part = (geometry, tint, x, y, z) => {
    const mesh = new THREE.Mesh(geometry, new THREE.MeshLambertMaterial({ color: new THREE.Color(tint) }));
    mesh.position.set(x, y, z);
    group.add(mesh);
  };
  // 顔は -z の向き
  part(new THREE.SphereGeometry(0.5, 24, 16), color, 0, 0.5, 0);
  part(new THREE.SphereGeometry(0.4, 24, 16), "#ffe0d0", 0, 1.3, 0);
  part(new THREE.SphereGeometry(0.06, 8, 8), "#222222", -0.14, 1.38, -0.36);
  part(new THREE.SphereGeometry(0.06, 8, 8), "#222222", 0.14, 1.38, -0.36);
  part(new THREE.SphereGeometry(0.07, 8, 8), "#e2574c", 0, 1.27, -0.4);
  const tag = nameTag(p.name, p.avatar, color);
  tag.position.y = 2.25;
  group.add(tag);
  group.position.set(p.x, 0, p.z);
  group.rotation.y = p.r;
  scene.add(group);
  people.set(p.u, { name: p.name, group, target: { x: p.x, z: p.z, r: p.r }, bubble: null, bubbleUntil: 0 });
}

function removePerson(id) {
  const p = people.get(id);
  if (!p) return;
  dispose(p.group);
  people.delete(id);
}

function say(id, text) {
  const p = people.get(id);
  if (!p) return;
  if (p.bubble) dispose(p.bubble);
  p.bubble = bubble(text);
  p.bubbleUntil = performance.now() + BUBBLE_MS;
  p.group.add(p.bubble);
  log(text, { name: p.name });
}

const turnToward = (from, to, amount) => {
  const diff = Math.atan2(Math.sin(to - from), Math.cos(to - from));
  return from + diff * Math.min(1, amount);
};

let lastFrame = performance.now();
function frame(now) {
  requestAnimationFrame(frame);
  // 画面の更新の速さが違っても、同じ速さで歩くようにする
  const dt = Math.min(0.1, (now - lastFrame) / 1000);
  lastFrame = now;
  const mine = people.get(me);
  if (mine && socket?.readyState === WebSocket.OPEN) walk(mine, dt);
  for (const [id, p] of people) {
    if (id !== me) {
      const k = 1 - Math.exp(-10 * dt);
      p.group.position.x += (p.target.x - p.group.position.x) * k;
      p.group.position.z += (p.target.z - p.group.position.z) * k;
      p.group.rotation.y = turnToward(p.group.rotation.y, p.target.r, k);
    }
    if (p.bubble && now > p.bubbleUntil) {
      dispose(p.bubble);
      p.bubble = null;
    }
  }
  if (mine) {
    const { x, z } = mine.group.position;
    camera.position.set(x + Math.sin(cameraYaw) * 6, 3.6, z + Math.cos(cameraYaw) * 6);
    camera.lookAt(x, 1.5, z);
  }
  renderer.render(scene, camera);
}

function walk(mine, dt) {
  const held = (...codes) => (codes.some((c) => pressed.has(c)) ? 1 : 0);
  const side = held("ArrowRight", "KeyD") - held("ArrowLeft", "KeyA") + stick.x;
  const ahead = held("ArrowUp", "KeyW") - held("ArrowDown", "KeyS") + stick.y;
  const power = Math.min(1, Math.hypot(side, ahead));
  const { position, rotation } = mine.group;
  if (power > 0.1) {
    cameraYaw -= Math.max(-1, Math.min(1, side)) * TURN * dt * (ahead < 0 ? 0.4 : 1);
    const heading = cameraYaw + Math.atan2(-side, ahead);
    rotation.y = turnToward(rotation.y, heading, 12 * dt);
    let x = position.x - Math.sin(heading) * SPEED * power * dt;
    let z = position.z - Math.cos(heading) * SPEED * power * dt;
    const far = Math.hypot(x, z) || 1;
    const limit = Math.max(FOUNTAIN, Math.min(RADIUS, far)) / far;
    x *= limit;
    z *= limit;
    position.set(x, 0, z);
  }
  const now = performance.now();
  const moved = Math.abs(position.x - lastSent.x) > 0.02 || Math.abs(position.z - lastSent.z) > 0.02 || Math.abs(rotation.y - lastSent.r) > 0.03;
  if (moved && now - lastSent.at >= SEND_MS) {
    lastSent = { at: now, x: position.x, z: position.z, r: rotation.y };
    socket.send(JSON.stringify({ t: "move", x: position.x, z: position.z, r: rotation.y }));
  }
}

// ===== 通信 =====
const CLOSED = {
  4001: ["ログアウトされました。もう一度ログインしてください。", { home: true }],
  4003: ["このアカウントは停止されています。", { home: true }],
  4008: ["広場は今、満員です。少し待ってからお試しください。", { retry: true }],
  4009: ["別の画面で広場を開いたため、この画面は切断しました。", { retry: true }],
  4029: ["通信の回数が多すぎるため、切断しました。", { retry: true }],
};

// 切断された理由を案内して、自動ではつなぎ直さない(案内のない理由なら false)
function ended(code) {
  if (!CLOSED[code]) return false;
  socket = null;
  notice(...CLOSED[code]);
  return true;
}

function connect() {
  notice(retries ? "接続が切れました。つなぎ直しています..." : "広場に接続しています...");
  const ws = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}${API}/plaza`);
  socket = ws;
  let entered = false;
  const ping = setInterval(() => ws.readyState === WebSocket.OPEN && ws.send("ping"), 25000);
  ws.onmessage = (event) => {
    if (event.data === "pong" || socket !== ws) return;
    const d = JSON.parse(event.data);
    if (d.t === "closed") return ended(d.code);
    if (d.t === "welcome") {
      const again = people.get(me);
      // つなぎ直したときは、さっきまでいた場所から続ける
      const spot = again && me === d.me.u ? { x: again.group.position.x, z: again.group.position.z, r: again.group.rotation.y } : null;
      for (const id of [...people.keys()]) removePerson(id);
      me = d.me.u;
      addPerson({ ...d.me, ...spot });
      d.people.forEach(addPerson);
      if (!spot) {
        cameraYaw = d.me.r;
        log("ここでの会話は、広場にいる人全員に見えます。保存はされません。", { kind: "info" });
      }
      lastSent = { at: 0, x: d.me.x, z: d.me.z, r: d.me.r };
      entered = true;
      retries = 0;
      notice("");
    } else if (d.t === "join") {
      const known = people.has(d.person.u);
      addPerson(d.person);
      if (!known) log(`${d.person.name}さんが来ました`, { kind: "info" });
    } else if (d.t === "leave") {
      const gone = people.get(d.u);
      if (gone) log(`${gone.name}さんがいなくなりました`, { kind: "info" });
      removePerson(d.u);
    } else if (d.t === "move") {
      for (const [u, x, z, r] of d.m) if (people.has(u)) people.get(u).target = { x, z, r };
      return;
    } else if (d.t === "chat") return say(d.u, d.text);
    else if (d.t === "error") return log(d.error, { kind: "error" });
    renderPeople();
  };
  ws.onclose = async (event) => {
    clearInterval(ping);
    if (socket !== ws) return;
    if (ended(event.code)) return;
    if (!entered) {
      // 入れなかった理由(ログインしていない・停止中)を確かめる
      try {
        const res = await fetch(`${API}/me/standing`);
        if (res.status === 401) return notice("広場に入るには、PeerLINEにログインしてください。", { home: true });
        if (res.status === 403) return notice((await res.json()).error, { home: true });
      } catch {}
    }
    if (++retries > 8) return notice("広場につながりませんでした。", { retry: true });
    notice("接続が切れました。つなぎ直しています...");
    setTimeout(() => socket === ws && connect(), Math.min(15000, 1000 * 2 ** (retries - 1)));
  };
}

// ===== 操作 =====
const MOVE_KEYS = /^(Arrow(Up|Down|Left|Right)|Key[WASD])$/;
addEventListener("keydown", (e) => {
  if (e.target instanceof HTMLInputElement || e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.key === "Enter" && e.target === document.body) {
    e.preventDefault();
    return $("chat-input").focus();
  }
  if (!MOVE_KEYS.test(e.code)) return;
  e.preventDefault();
  pressed.add(e.code);
});
addEventListener("keyup", (e) => pressed.delete(e.code));
addEventListener("blur", () => pressed.clear());

// 画面をなぞると、見る向きが変わる
let drag = null;
$("view").addEventListener("pointerdown", (e) => {
  if (drag) return;
  document.activeElement?.blur();
  drag = { id: e.pointerId, x: e.clientX };
  $("view").setPointerCapture(e.pointerId);
});
$("view").addEventListener("pointermove", (e) => {
  if (drag?.id !== e.pointerId) return;
  cameraYaw -= (e.clientX - drag.x) * 0.006;
  drag.x = e.clientX;
});
for (const type of ["pointerup", "pointercancel"]) $("view").addEventListener(type, (e) => drag?.id === e.pointerId && (drag = null));

let stickPointer = null;
function moveStick(e) {
  const box = $("stick").getBoundingClientRect();
  let x = (e.clientX - box.left - box.width / 2) / 45;
  let y = (e.clientY - box.top - box.height / 2) / 45;
  const over = Math.max(1, Math.hypot(x, y));
  x /= over;
  y /= over;
  stick.x = x;
  stick.y = -y;
  $("knob").style.transform = `translate(${x * 34}px, ${y * 34}px)`;
}
$("stick").addEventListener("pointerdown", (e) => {
  if (stickPointer !== null) return;
  stickPointer = e.pointerId;
  $("stick").setPointerCapture(e.pointerId);
  moveStick(e);
});
$("stick").addEventListener("pointermove", (e) => e.pointerId === stickPointer && moveStick(e));
for (const type of ["pointerup", "pointercancel"])
  $("stick").addEventListener(type, (e) => {
    if (e.pointerId !== stickPointer) return;
    stickPointer = null;
    stick.x = stick.y = 0;
    $("knob").style.transform = "";
  });

$("chat-form").addEventListener("submit", (e) => {
  e.preventDefault();
  const text = $("chat-input").value.trim();
  if (!text) return $("chat-input").blur(); // 空のままEnterで、歩く操作に戻る
  if ([...text].length > CHAT_MAX) return log(`チャットは${CHAT_MAX}文字までです。`, { kind: "error" });
  if (socket?.readyState !== WebSocket.OPEN) return log("つながっていないため、送信できませんでした。", { kind: "error" });
  socket.send(JSON.stringify({ t: "chat", text }));
  $("chat-input").value = "";
});
$("people-btn").addEventListener("click", () => {
  const panel = $("people-panel");
  panel.hidden = !panel.hidden;
  $("people-btn").setAttribute("aria-expanded", String(!panel.hidden));
});
$("retry-btn").addEventListener("click", () => {
  retries = 0;
  connect();
});
$("close-btn").addEventListener("click", () => {
  window.close();
  setTimeout(() => location.assign("./"), 200); // タブを閉じられないときは、PeerLINEに戻る
});

try {
  if (!window.THREE) throw new Error("3Dの部品を読み込めませんでした。通信環境や広告ブロックの設定をご確認ください。");
  try {
    buildWorld();
  } catch {
    throw new Error("この端末では3Dを表示できませんでした。");
  }
  requestAnimationFrame(frame);
  connect();
} catch (e) {
  notice(e.message, { home: true });
}
