import { ChatHub } from "./hub.js";

export { ChatHub };

// 通話にはマイクが必要。配信ヘッダー(Permissions-Policy)で microphone が禁止されていると、
// ブラウザの設定で許可していても「許可されていません」になる。このアプリのページでは自分自身にだけ許可する
// (ほかの項目の設定はそのまま残す)
function allowMicrophone(res) {
  const out = new Response(res.body, res);
  const rest = (out.headers.get("Permissions-Policy") || "")
    .split(",")
    .map((x) => x.trim())
    .filter((x) => x && !/^microphone\s*=/.test(x));
  out.headers.set("Permissions-Policy", [...rest, "microphone=(self)"].join(", "));
  out.headers.delete("Feature-Policy");
  return out;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/peerline") {
      url.pathname = "/peerline/";
      return Response.redirect(url, 308);
    }
    if (url.pathname.startsWith("/peerapi/")) {
      // 全APIを単一の Durable Object に集約(強い一貫性・WebSocket配信・SQLite保存)
      // 公開URLの /peerapi/ を内部APIパス /api/ に変換する
      url.pathname = "/api/" + url.pathname.slice("/peerapi/".length);
      const stub = env.HUB.get(env.HUB.idFromName("main"));
      return stub.fetch(new Request(url, request));
    }
    if (url.pathname === "/peerapi") return new Response("not found", { status: 404 });
    // ID・パスワードを忘れた人のページ(申請・結果の確認・再設定を1つのHTMLで表示する)
    if (url.pathname === "/peerline/forgot" || url.pathname === "/peerline/forgot/") {
      url.pathname = "/peerline/forgot/form";
      return Response.redirect(url, 302);
    }
    if (/^\/peerline\/forgot\/(form|(receive|reset)\/[A-Za-z0-9_-]+)\/?$/.test(url.pathname)) {
      url.pathname = "/forgot";
      return env.ASSETS.fetch(new Request(url, request));
    }
    // Eugenolから戻ってきたら、結果を付けてアプリを開く(処理はログイン中の本人の画面から行う)
    if (url.pathname === "/peerline/eugenol/callback") {
      const query = new URLSearchParams({ eugenol: "1" });
      for (const name of ["code", "state", "iss", "error"]) if (url.searchParams.has(name)) query.set(name, url.searchParams.get(name));
      return new Response(null, { status: 302, headers: { Location: `/peerline/?${query}`, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } });
    }
    if (url.pathname === "/peerline/" || url.pathname.startsWith("/peerline/")) {
      url.pathname = url.pathname.slice("/peerline".length) || "/";
      return allowMicrophone(await env.ASSETS.fetch(new Request(url, request)));
    }
    return env.ASSETS.fetch(request);
  },
};