// リンクのプレビュー(OGP)と、トークに送られたHTMLの表示に使う処理

const UA = "Mozilla/5.0 (compatible; PeerLINEBot/1.0)";
const FETCH_MS = 6000;
const MAX_PAGE = 512 * 1024; // OGPを探すために読む量
const MAX_IMAGE = 3 * 1024 * 1024;

// 外のサイトのURLだけを受け付ける。使えないものは null
export function safeUrl(text) {
  if (typeof text !== "string" || text.length > 2000) return null;
  let url;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.port) return null;
  const host = url.hostname.replace(/\.$/, "");
  // IPアドレスや、内部向けの名前には接続しない
  if (!host.includes(".") || host.startsWith("[") || /^[\d.]+$/.test(host) || /\.(local|localhost|internal|lan|home\.arpa)$/.test(host)) return null;
  // PeerLINE自身のページ(再設定用の個別のURLなど)は読みに行かない
  if (host === "rec877.com" && /^\/peer(line|api)(\/|$)/.test(url.pathname)) return null;
  url.hash = "";
  return url;
}

const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
function decodeEntities(text) {
  return text.replace(/&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|([a-z]{2,5}));/gi, (all, dec, hex, name) => {
    if (name) return ENTITIES[name.toLowerCase()] ?? all;
    const code = dec ? Number(dec) : parseInt(hex, 16);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "";
  });
}
const clean = (text, max) => [...String(text ?? "").replace(/\s+/g, " ").trim()].slice(0, max).join("");

// OGPが設定されていなければ null
async function parseOgp(html, base) {
  const meta = {};
  let pageTitle = "";
  await new HTMLRewriter()
    .on("meta", {
      element(tag) {
        const name = (tag.getAttribute("property") || tag.getAttribute("name") || "").trim().toLowerCase();
        const content = tag.getAttribute("content");
        if (name && content) meta[name] ??= decodeEntities(content.slice(0, 5000));
      },
    })
    .on("head > title", {
      text(chunk) {
        if (pageTitle.length < 1000) pageTitle += chunk.text;
      },
    })
    .transform(new Response(html, { headers: { "Content-Type": "text/html; charset=utf-8" } }))
    .arrayBuffer();
  const title = clean(meta["og:title"] || meta["twitter:title"], 200);
  const image = meta["og:image:secure_url"] || meta["og:image"] || meta["og:image:url"] || meta["twitter:image"] || meta["twitter:image:src"];
  if (!title && !image) return null;
  let imageUrl = null;
  try {
    if (image) imageUrl = safeUrl(new URL(image.trim(), base).href)?.href ?? null;
  } catch {}
  return {
    title: title || clean(decodeEntities(pageTitle), 200) || new URL(base).hostname,
    description: clean(meta["og:description"] || meta["twitter:description"] || meta.description, 300),
    site: clean(meta["og:site_name"], 60) || new URL(base).hostname,
    image: imageUrl,
  };
}

// 文字コードの指定を探す。知らない名前なら fallback
function charsetOf(contentType, bytes, fallback = "utf-8") {
  const start = new TextDecoder("latin1").decode(bytes.subarray(0, 2048));
  const name = String(contentType || "").match(/charset\s*=\s*["']?([\w-]+)/i)?.[1] || start.match(/<meta\b[^>]*charset\s*=\s*["']?\s*([\w-]+)/i)?.[1];
  try {
    return name ? new TextDecoder(name).encoding : fallback;
  } catch {
    return fallback;
  }
}

// 上限まで読む。strictなら、上限を超えたとき null を返す
async function readUpTo(res, max, strict) {
  if (!res.body) return new Uint8Array();
  const reader = res.body.getReader();
  const parts = [];
  let size = 0;
  while (size < max) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    size += value.length;
  }
  reader.cancel().catch(() => {});
  if (strict && size >= max) return null;
  const all = new Uint8Array(size);
  let at = 0;
  for (const part of parts) {
    all.set(part, at);
    at += part.length;
  }
  return all.subarray(0, max);
}

const get = (url, accept) =>
  fetch(url, { headers: { "User-Agent": UA, Accept: accept, "Accept-Language": "ja,en;q=0.8" }, signal: AbortSignal.timeout(FETCH_MS) });

const OEMBED = [
  [/^(www\.|m\.|music\.)?youtube\.com$|^youtu\.be$/, "YouTube", (u) => `https://www.youtube.com/oembed?format=json&url=${u}`],
  [/^open\.spotify\.com$/, "Spotify", (u) => `https://open.spotify.com/oembed?url=${u}`],
];

// ページの情報を取得する。情報が無ければ null、通信に失敗したら例外
export async function fetchPreview(url) {
  const service = OEMBED.find(([host]) => host.test(url.hostname));
  if (service) {
    const res = await get(service[2](encodeURIComponent(url.href)), "application/json");
    if (res.ok) {
      const d = await res.json().catch(() => null);
      if (d?.title) return { title: clean(d.title, 200), description: clean(d.author_name, 100), site: service[1], image: safeUrl(d.thumbnail_url)?.href ?? null };
    } else await res.body?.cancel();
  }
  const res = await get(url.href, "text/html,application/xhtml+xml");
  const type = res.headers.get("Content-Type") || "";
  if (!res.ok || !/^(text\/html|application\/xhtml\+xml)\b/i.test(type)) {
    await res.body?.cancel();
    if (res.status >= 500 || res.status === 429) throw new Error(`status ${res.status}`);
    return null;
  }
  const bytes = await readUpTo(res, MAX_PAGE);
  return await parseOgp(new TextDecoder(charsetOf(type, bytes)).decode(bytes), res.url || url.href);
}

// 表示してよい画像の種類(中身で判定する)。SVGは含めない
function rasterType(b) {
  const text = String.fromCharCode(...b.subarray(0, 12));
  if (text.startsWith("\x89PNG\r\n\x1a\n")) return "image/png";
  if (text.startsWith("\xff\xd8\xff")) return "image/jpeg";
  if (text.startsWith("GIF8")) return "image/gif";
  if (text.startsWith("RIFF") && text.slice(8) === "WEBP") return "image/webp";
  if (text.startsWith("\0\0\x01\0")) return "image/x-icon";
  if (/^ftypavi[fs]$/.test(text.slice(4))) return "image/avif";
  return null;
}

// 外のサイトの画像。使えなければ null
export async function fetchImage(url) {
  const res = await get(url.href, "image/avif,image/webp,image/png,image/jpeg,image/*;q=0.8");
  if (!res.ok || Number(res.headers.get("Content-Length")) > MAX_IMAGE) {
    await res.body?.cancel();
    return null;
  }
  const bytes = await readUpTo(res, MAX_IMAGE, true);
  const type = bytes && rasterType(bytes);
  return type ? { bytes, type } : null;
}

// ----- トークに送られたHTML -----
// 送った人が作ったページなので、必ずPeerLINEから切り離した状態(オリジンなしのsandbox)で動かす
export const PAGE_CSP = "sandbox allow-scripts allow-forms allow-modals allow-popups allow-popups-to-escape-sandbox allow-downloads allow-pointer-lock; frame-ancestors 'self'";

// ページの最初に足すスクリプト。切り離した状態では使えない localStorage などを一時的なもので補い(閉じると消える)、
// 題名とファビコンをPeerLINEの画面へ伝える
const PAGE_SCRIPT = `<script>(()=>{
for(const k of["localStorage","sessionStorage"]){try{window[k]}catch{const m=new Map,b={getItem:n=>m.has(n=String(n))?m.get(n):null,setItem:(n,v)=>{m.set(String(n),String(v))},removeItem:n=>{m.delete(String(n))},clear:()=>m.clear(),key:i=>[...m.keys()][i]??null};
Object.defineProperty(window,k,{configurable:true,value:new Proxy(b,{get:(t,p)=>p==="length"?m.size:p in t?t[p]:m.get(p),set:(t,p,v)=>(m.set(String(p),String(v)),true),has:(t,p)=>p in t||m.has(p),deleteProperty:(t,p)=>(m.delete(p),true),ownKeys:()=>[...m.keys()],getOwnPropertyDescriptor:(t,p)=>m.has(p)?{value:m.get(p),writable:true,enumerable:true,configurable:true}:undefined})})}}
const s=()=>{const i=document.querySelector('link[rel~="icon" i]');parent.postMessage({peerlinePage:{title:document.title,icon:i?i.href:""}},"*")};
addEventListener("DOMContentLoaded",()=>{s();new MutationObserver(s).observe(document.head,{childList:true,subtree:true,characterData:true,attributes:true})});addEventListener("load",s);document.currentScript.remove()
})()</script>`;

export const PAGE_HEAD = 2048;
// 先頭部分を調べて、スクリプトを差し込む位置と文字コードを決める
export function preparePage(head) {
  // UTF-16のページには差し込まない(文字化けするため)
  if ((head[0] === 0xff && head[1] === 0xfe) || (head[0] === 0xfe && head[1] === 0xff)) return { at: 0, script: new Uint8Array(), charset: "utf-16" };
  const text = new TextDecoder("latin1").decode(head);
  // <!DOCTYPE html> より前に置くと表示が崩れるので、その直後に入れる
  const at = text.match(/^(?:\xef\xbb\xbf|ï»¿)?\s*(?:<!--[\s\S]*?-->\s*)*<!doctype[^>]*>/i)?.[0].length ?? (head[0] === 0xef && head[1] === 0xbb && head[2] === 0xbf ? 3 : 0);
  return { at, script: new TextEncoder().encode(PAGE_SCRIPT), charset: at >= 3 && head[0] === 0xef && head[1] === 0xbb ? "utf-8" : charsetOf("", head) };
}
