"use strict";
// ID・パスワードを忘れた人のページ。URLで表示を切り替える
//   /peerline/forgot/form           申請フォーム
//   /peerline/forgot/receive/<ID>   結果の確認
//   /peerline/forgot/reset/<ID>     再設定

const $ = (id) => document.getElementById(id);
const VAPID_PUBLIC_KEY = "BJiZEEy-L6CgxcJ6OCTXh4sdrPnD-OoqI-9ICAKsaWfHRqYGAVTFxeXPnEfLRNQr160-lAE1es0QhMO0KmRvyoc";
const [, page, token] = location.pathname.match(/\/forgot\/(\w+)(?:\/([A-Za-z0-9_-]+))?/) || [];
const show = (id, on = true) => $(id).classList.toggle("hidden", !on);
const dateFmt = new Intl.DateTimeFormat("ja-JP", { year: "numeric", month: "long", day: "numeric", hour: "2-digit", minute: "2-digit" });

async function api(path, body) {
  let res;
  try {
    res = await fetch(`/peerapi/recovery${path}`, {
      method: body ? "POST" : "GET",
      credentials: "same-origin",
      headers: body ? { "Content-Type": "application/json" } : {},
      body: body && JSON.stringify(body),
    });
  } catch {
    throw new Error("通信できませんでした。ネットワーク接続を確認してください。");
  }
  const data = await res.json().catch(() => null);
  if (!res.ok) throw Object.assign(new Error(data?.error || `エラーが発生しました (${res.status})`), { status: res.status });
  return data;
}

// ===== 申請 =====
const MAX_MESSAGES = 10;

function addMessageField() {
  const box = $("past-messages");
  const n = box.children.length + 1;
  const input = document.createElement("textarea");
  input.rows = 1;
  input.maxLength = 4000;
  input.placeholder = `${n}件目`;
  input.setAttribute("aria-label", `過去に送信したメッセージ ${n}件目`);
  box.appendChild(input);
  show("add-message", n < MAX_MESSAGES);
  return input;
}

const splitLines = (text) => text.split("\n").map((s) => s.trim()).filter(Boolean);
const selectedKind = () => document.querySelector('input[name="kind"]:checked')?.value;

function initForm() {
  document.title = "ID・パスワードを忘れた方 - PeerLINE";
  $("page-title").textContent = "ID・パスワードを忘れた方";
  show("request-form");
  for (let i = 0; i < 5; i++) addMessageField();
  $("add-message").addEventListener("click", () => addMessageField().focus());
  for (const radio of document.querySelectorAll('input[name="kind"]')) {
    radio.addEventListener("change", () => show("id-field", selectedKind() === "password"));
  }
  show("id-field", selectedKind() === "password"); // 戻るボタンで選択が残っている場合
  for (const [check, field] of [["no-names", "past-names"], ["no-files", "past-files"]]) {
    const update = () => ($(field).disabled = $(check).checked);
    $(check).addEventListener("change", update);
    update();
  }

  $("request-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const error = $("request-error");
    error.textContent = "";
    const kind = selectedKind();
    const data = {
      kind,
      id: $("account-id").value.trim(),
      noNames: $("no-names").checked,
      names: $("no-names").checked ? [] : splitLines($("past-names").value),
      noFiles: $("no-files").checked,
      files: $("no-files").checked ? [] : splitLines($("past-files").value),
      messages: [...$("past-messages").children].map((input) => input.value.trim()).filter(Boolean),
      comment: $("comment").value.trim(),
    };
    if (!kind) return void (error.textContent = "何を忘れたかを選んでください。");
    if (kind === "password" && !data.id) return void (error.textContent = "IDを入力してください。");
    $("request-submit").disabled = true;
    try {
      const result = await api("", data);
      location.assign(`/peerline/forgot/receive/${result.token}`);
    } catch (err) {
      error.textContent = err.message;
      $("request-submit").disabled = false;
    }
  });
}

// ===== 結果の確認 =====
const KIND_TEXT = { password: "パスワード", id: "ID", both: "IDとパスワード" };
let pollTimer = null;

async function loadStatus() {
  clearTimeout(pollTimer);
  try {
    const d = await api(`/${token}`);
    $("page-error").textContent = "";
    renderStatus(d);
    if (d.status === "pending") pollTimer = setTimeout(loadStatus, 30000);
  } catch (e) {
    $("page-error").textContent = e.message;
    if (e.status !== 404) pollTimer = setTimeout(loadStatus, 30000);
  }
}

function renderStatus(d) {
  const what = KIND_TEXT[d.kind];
  const texts = {
    pending: ["確認待ち", "管理者の確認をお待ちください。このページは自動で更新されます。"],
    approved: ["承認されました", `本人だと確認できました。${dateFmt.format(new Date(d.expiresAt || 0))} までに再設定してください。`],
    rejected: ["承認されませんでした", "内容を見直して、もう一度申請できます。"],
    expired: ["期限切れ", "再設定できる期間が過ぎました。もう一度申請してください。"],
    done: ["再設定済み", "この申請での再設定は終わっています。"],
  };
  show("receive");
  $("receive-status").textContent = texts[d.status][0];
  $("receive-status").dataset.status = d.status;
  $("receive-text").textContent = texts[d.status][1];
  show("receive-message", !!d.message);
  $("receive-message").textContent = d.message ? `管理者より: ${d.message}` : "";
  show("save-url", d.status === "pending" || d.status === "approved");
  const link = $("reset-link");
  const again = d.status === "rejected" || d.status === "expired";
  show("reset-link", d.status === "approved" || again);
  link.href = again ? "/peerline/forgot/form" : `/peerline/forgot/reset/${token}`;
  link.textContent = again ? "もう一度申請する" : `${what}を再設定する`;
  $("receive-number").textContent = `申請番号: ${d.id} ・ ${what}の再設定 ・ ${dateFmt.format(new Date(d.createdAt))}`;
  const canPush = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window && window.isSecureContext;
  show("push-btn", d.status === "pending" && canPush && !d.push);
  if (d.status === "pending") $("push-message").textContent = d.push ? "結果が出たら、この申請で登録した端末に通知します。" : "";
  else $("push-message").textContent = "";
}

async function enablePush() {
  const message = $("push-message");
  $("push-btn").disabled = true;
  try {
    if ((await Notification.requestPermission()) !== "granted") {
      message.textContent = "通知が許可されていません。ブラウザの設定で許可してください。";
      return;
    }
    const registration = await navigator.serviceWorker.register("/peerline/sw.js", { scope: "/peerline/" });
    await navigator.serviceWorker.ready;
    const key = Uint8Array.from(atob(VAPID_PUBLIC_KEY.replace(/-/g, "+").replace(/_/g, "/") + "="), (c) => c.charCodeAt(0));
    const subscription = (await registration.pushManager.getSubscription()) ||
      (await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key }));
    await api(`/${token}/push`, subscription.toJSON());
    await loadStatus();
  } catch (e) {
    console.error(e);
    message.textContent = "通知を設定できませんでした。このページのURLから結果を確認してください。";
  } finally {
    $("push-btn").disabled = false;
  }
}

function initReceive() {
  $("page-title").textContent = "申請の結果";
  $("receive-url").value = location.origin + location.pathname;
  $("receive-url").addEventListener("focus", (e) => e.target.select());
  $("copy-url").addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText($("receive-url").value);
      $("copy-url").textContent = "コピーしました";
    } catch {
      $("receive-url").focus();
    }
  });
  $("push-btn").addEventListener("click", enablePush);
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) loadStatus();
  });
  loadStatus();
}

// ===== 再設定 =====
async function initReset() {
  $("page-title").textContent = "再設定";
  let d;
  try {
    d = await api(`/${token}`);
  } catch (e) {
    $("page-error").textContent = e.message;
    return;
  }
  if (d.status !== "approved") return location.replace(`/peerline/forgot/receive/${token}`);
  const withPassword = d.kind !== "id";
  const withId = d.kind !== "password";
  $("page-title").textContent = `${KIND_TEXT[d.kind]}の再設定`;
  $("reset-intro").textContent = withId ? `あなたのIDは「${d.username}」です。` : `「${d.username}」の新しいパスワードを決めてください。`;
  show("new-id-field", withId && d.canRename);
  show("new-password-field", withPassword);
  $("new-id").value = d.username;
  show("reset-form");

  $("reset-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const error = $("reset-error");
    error.textContent = "";
    const password = $("new-password").value;
    if (withPassword && password.length < 8) return void (error.textContent = "パスワードは8文字以上にしてください。");
    if (withPassword && password !== $("new-password2").value) return void (error.textContent = "確認用のパスワードが一致しません。");
    $("reset-submit").disabled = true;
    try {
      const body = {};
      if (withPassword) body.password = password;
      if (withId) body.newId = $("new-id").value.trim();
      const { username } = await api(`/${token}/reset`, body);
      $("new-password").value = $("new-password2").value = "";
      show("reset-form", false);
      show("reset-done");
      $("done-id").textContent = username;
    } catch (err) {
      error.textContent = err.message;
      $("reset-submit").disabled = false;
    }
  });
}

if (page === "receive" && token) initReceive();
else if (page === "reset" && token) initReset();
else initForm();
