import { VideoHub } from "./hub.js";
import { cookie, err, HEADERS, sameOrigin } from "./util.js";

export { VideoHub };

const BASE = "/peervideo";

function parseRange(header, size) {
  const m = /^bytes=(\d*)-(\d*)$/.exec(header || "");
  if (!m || (!m[1] && !m[2])) return null;
  const start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]));
  const end = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
  if (m[1] && m[2] && Number(m[2]) < start) return null;
  return start > end ? "invalid" : { offset: start, length: end - start + 1 };
}

// 動画・サムネイル・アイコンの配信。中身はDurable Objectを通さず、R2から直接流す(DOの利用時間を増やさないため)
async function serveMedia(request, env, hub, kind, id, download) {
  const file = await hub.media(cookie(request, "session"), kind, id, download);
  if (file.error) return err(file.status, file.error);
  const headers = {
    "Accept-Ranges": "bytes",
    "Content-Type": file.type,
    "Content-Disposition": download ? `attachment; filename="PeerVIDEO_${id}.${file.type === "video/webm" ? "webm" : "mp4"}"` : "inline",
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "default-src 'none'; sandbox",
    "Cache-Control": "private, max-age=86400",
  };
  if (request.method === "HEAD") return new Response(null, { headers: { ...headers, "Content-Length": String(file.size) } });
  const range = parseRange(request.headers.get("Range"), file.size);
  if (range === "invalid") return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${file.size}` } });
  const obj = await env.VIDEOS.get(file.key, range ? { range } : undefined);
  if (!obj) return err(404, "ファイルが見つかりません。");
  return new Response(obj.body, {
    status: range ? 206 : 200,
    headers: {
      ...headers,
      "Content-Length": String(range ? range.length : file.size),
      ...(range && { "Content-Range": `bytes ${range.offset}-${range.offset + range.length - 1}/${file.size}` }),
    },
  });
}

// 動画の一部分を受け取り、メモリに載せずR2へ流し込む
async function uploadPart(request, env, hub, id, n) {
  const token = cookie(request, "session");
  const length = Number(request.headers.get("Content-Length") || 0);
  const target = await hub.partTarget(token, id, n, length);
  if (target.error) return err(target.status, target.error);
  if (!request.body) return err(400, "動画を受け取れませんでした。");
  try {
    const { readable, writable } = new FixedLengthStream(length);
    const [, part] = await Promise.all([
      request.body.pipeTo(writable),
      env.VIDEOS.resumeMultipartUpload(target.key, target.r2Id).uploadPart(n, readable),
    ]);
    await hub.partDone(id, n, part.etag);
  } catch (e) {
    console.error("part upload failed", e?.message || e);
    return err(500, "動画の送信に失敗しました。");
  }
  return new Response(null, { status: 204, headers: HEADERS });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === BASE) {
      url.pathname = `${BASE}/`;
      return Response.redirect(url, 308);
    }
    if (!url.pathname.startsWith(`${BASE}/`)) return new Response("not found", { status: 404 });
    const path = url.pathname.slice(BASE.length);
    const hub = env.VIDEO_HUB.get(env.VIDEO_HUB.idFromName("main"));

    const media = path.match(/^\/media\/(video|thumb|avatar)\/([A-Za-z0-9_-]{16})$/);
    if (media) {
      if (request.method !== "GET" && request.method !== "HEAD") return err(405, "method not allowed");
      return serveMedia(request, env, hub, media[1], media[2], url.searchParams.get("download") === "1");
    }
    if (path.startsWith("/api/")) {
      if (!sameOrigin(request, url)) return err(403, "forbidden");
      const part = request.method === "PUT" && path.match(/^\/api\/uploads\/([A-Za-z0-9_-]{16})\/parts\/(\d{1,2})$/);
      if (part) return uploadPart(request, env, hub, part[1], Number(part[2]));
      url.pathname = path;
      return hub.fetch(new Request(url, request));
    }
    url.pathname = path;
    return env.ASSETS.fetch(new Request(url, request));
  },
};
