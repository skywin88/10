// Cloudflare Worker: proxy cho TheMovieDB.
//
// Vi sao can: mot so ISP (vi du o Viet Nam) chan api.themoviedb.org theo SNI/DPI -
// ket noi bi reset ngay luc bat tay TLS, du DNS da tra dung IP. Worker chay tren
// *.workers.dev (khong bi chan) dung lam cau noi: backend/trinh duyet goi Worker,
// Worker goi thang TMDB roi tra ve.
//
// Duong dan:
//   /3/...    ->  https://api.themoviedb.org/3/...     (REST API)
//   /t/p/...  ->  https://image.tmdb.org/t/p/...       (CDN anh)
//
// Backend giu nguyen viec gan token (header Authorization hoac ?api_key) - Worker
// chi chuyen tiep, khong dung/luu token.

const API = "https://api.themoviedb.org";
const IMG = "https://image.tmdb.org";
const ALLOWED_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

export default {
  async fetch(request) {
    if (!ALLOWED_METHODS.has(request.method)) {
      return new Response("Method Not Allowed", {
        status: 405,
        headers: {
          "content-type": "text/plain; charset=utf-8",
          allow: "GET, HEAD, OPTIONS",
        },
      });
    }

    const url = new URL(request.url);
    const isImage = url.pathname.startsWith("/t/p/");
    const isApi = url.pathname.startsWith("/3/");

    if (request.method === "OPTIONS") {
      const preflightHeaders = { allow: "GET, HEAD, OPTIONS" };
      if (isImage) {
        preflightHeaders["Access-Control-Allow-Origin"] = "*";
        preflightHeaders["Access-Control-Allow-Methods"] = "GET, HEAD, OPTIONS";
      }
      return new Response(null, { status: 204, headers: preflightHeaders });
    }

    let upstream;
    if (isImage) {
      upstream = IMG + url.pathname + url.search;
    } else if (isApi) {
      upstream = API + url.pathname + url.search;
    } else {
      return new Response("RapPhim TMDB proxy. Dung /3/... (API) hoac /t/p/... (anh).", {
        status: 200,
        headers: { "content-type": "text/plain; charset=utf-8" },
      });
    }

    // Chi chuyen cac header can thiet len TMDB (tranh header rieng cua Cloudflare).
    const headers = new Headers();
    for (const name of ["authorization", "accept", "content-type"]) {
      const value = request.headers.get(name);
      if (value) headers.set(name, value);
    }

    const upstreamRequest = new Request(upstream, {
      method: request.method,
      headers,
      redirect: "follow",
    });

    let response;
    try {
      response = await fetch(upstreamRequest);
    } catch {
      return new Response("Bad Gateway", {
        status: 502,
        headers: { "content-type": "text/plain; charset=utf-8" },
      });
    }

    const outHeaders = new Headers(response.headers);
    // Khong chuyen tiep set-cookie tu upstream.
    outHeaders.delete("set-cookie");
    // Chi bat CORS mo cho anh /t/p/ de frontend (next/image) tai anh qua Worker.
    if (isImage) {
      outHeaders.set("Access-Control-Allow-Origin", "*");
    } else {
      outHeaders.delete("access-control-allow-origin");
    }
    return new Response(response.body, { status: response.status, headers: outHeaders });
  },
};
