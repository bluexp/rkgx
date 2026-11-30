const CACHE_PAGES = "rkgx-reading-pages-v2";
const LEGACY_PAGE_CACHE = "rkgx-reading-pages-v1";
const CACHE_ASSETS = "rkgx-reading-assets-v1";

const READING_PATH_PREFIXES = [
  "/study",
  "/notes",
  "/blog",
  "/cases",
  "/calculations",
  "/supplement",
  "/figures",
];

function isReadingPage(pathname) {
  if (pathname === "/") return true;
  return READING_PATH_PREFIXES.some((p) => pathname === p || pathname.startsWith(p + "/"));
}

function isStaticAsset(pathname) {
  return (
    pathname.startsWith("/_astro/") ||
    pathname.startsWith("/media/") ||
    pathname === "/favicon.svg" ||
    pathname === "/apple-touch-icon.png" ||
    /\.(css|js|svg|png|jpe?g|webp|woff2?)$/i.test(pathname)
  );
}

self.addEventListener("install", (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k === LEGACY_PAGE_CACHE)
            .map((k) => caches.delete(k))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (req.method === "POST" && url.pathname === "/api/v1/auth/logout") {
    event.respondWith(fetch(req).then(async (response) => {
      if (response.ok) await caches.delete(LEGACY_PAGE_CACHE).catch(() => {});
      return response;
    }));
    return;
  }
  if (req.method !== "GET") return;
  if (url.pathname.startsWith("/api/") || url.pathname.startsWith("/admin/") || url.pathname.startsWith("/login")) {
    return;
  }

  // Static assets: Stale-While-Revalidate
  if (isStaticAsset(url.pathname)) {
    event.respondWith(
      caches.open(CACHE_ASSETS).then((cache) =>
        cache.match(req).then((cached) => {
          const networkPromise = fetch(req)
            .then((res) => {
              if (res && res.ok) {
                cache.put(req, res.clone()).catch(() => {});
              }
              return res;
            })
            .catch(() => cached);
          return cached || networkPromise;
        })
      )
    );
    return;
  }

  // Reading HTML pages: Network-First with Offline Cache Fallback
  const accept = req.headers.get("accept") || "";
  if (req.mode === "navigate" || accept.includes("text/html")) {
    if (!isReadingPage(url.pathname)) return;
    event.respondWith(
      caches.open(CACHE_PAGES).then((cache) =>
        fetch(req)
          .then((res) => {
            if (res.ok && !res.redirected && res.type === "basic" && res.headers.get("X-RKGX-Offline") === "public") {
              cache.put(req, res.clone()).catch(() => {});
            }
            return res;
          })
          .catch(() =>
            cache.match(req).then((cached) => {
              if (cached) return cached;
              return new Response(
                '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>当前处于离线状态 · rkgx.cc</title><style>body{font-family:-apple-system,BlinkMacSystemFont,sans-serif;background:#faf9f5;color:#141413;display:grid;place-items:center;min-height:100vh;margin:0;padding:24px;text-align:center}.card{max-width:420px;background:#fff;border:1px solid #e6e4dd;border-radius:16px;padding:28px 24px}h1{font-size:18px;margin:0 0 10px}p{font-size:14px;color:#6b6a64;line-height:1.65;margin:0 0 18px}a{display:inline-block;padding:10px 18px;border-radius:999px;background:#115e3c;color:#fff;text-decoration:none;font-size:14px;font-weight:600}</style></head><body><div class="card"><h1>当前处于离线状态</h1><p>该页面尚未缓存到本地。您可以返回之前打开过的学习笔记或教材改写版继续离线阅读。</p><a href="javascript:history.back()">返回上一页</a></div></body></html>',
                { status: 503, headers: { "Content-Type": "text/html; charset=utf-8" } }
              );
            })
          )
      )
    );
  }
});
