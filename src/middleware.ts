import { defineMiddleware } from "astro:middleware";
import { SESSION_COOKIE, getSessionUserWithRenewal, parseCookieHeader } from "@/lib/auth";
import { getCachedContentStamp } from "@/lib/cache";

const PUBLIC_CACHEABLE_PREFIXES = ["/study/", "/notes/", "/blog/", "/exams/", "/learn/"];
const ALLOWED_CACHE_PARAMS = ["chapter", "paper"];

function isPublicReadPage(pathname: string): boolean {
  if (pathname === "/") return true;
  return PUBLIC_CACHEABLE_PREFIXES.some((p) => pathname.startsWith(p));
}

function buildNormalizedCacheUrl(url: URL, contentStamp: string): string {
  const normalized = new URL(url.origin + url.pathname);
  for (const key of ALLOWED_CACHE_PARAMS) {
    const val = url.searchParams.get(key);
    if (val) normalized.searchParams.set(key, val);
  }
  normalized.searchParams.set("__cv", contentStamp);
  return normalized.toString();
}

export const onRequest = defineMiddleware(async (context, next) => {
  const { request } = context;
  const url = new URL(request.url);
  const cookieHeader = request.headers.get("cookie");
  const cookies = parseCookieHeader(cookieHeader);
  const hasSessionCookie = Boolean(cookies[SESSION_COOKIE]);
  const hasAuthHeader = Boolean(request.headers.get("authorization"));
  const isPublicPath = isPublicReadPage(url.pathname);
  const env = context.locals.runtime?.env;

  // Bypass shared cache BEFORE lookup if session Cookie or Authorization header is present
  const canEdgeCache = request.method === "GET" && isPublicPath && !hasSessionCookie && !hasAuthHeader;
  const edgeCache = canEdgeCache
    ? (globalThis.caches as unknown as { default?: Cache } | undefined)?.default
    : undefined;

  let cacheKey: Request | null = null;
  if (canEdgeCache && edgeCache) {
    try {
      const stamp = await getCachedContentStamp(env?.DB_CONTENT);
      cacheKey = new Request(buildNormalizedCacheUrl(url, stamp), { method: "GET" });
      const cached = await edgeCache.match(cacheKey);
      if (cached) {
        const hitHeaders = new Headers(cached.headers);
        hitHeaders.set("Cache-Control", "public, max-age=60, s-maxage=300, stale-while-revalidate=300");
        hitHeaders.set("Vary", "Cookie, Authorization");
        hitHeaders.set("X-RKGX-Cache", "HIT");
        return new Response(cached.body, {
          status: cached.status,
          statusText: cached.statusText,
          headers: hitHeaders,
        });
      }
    } catch {
      cacheKey = null;
    }
  }

  let renewedCookie: string | null = null;
  if (env?.DB_USER && hasSessionCookie) {
    try {
      const secure = url.protocol === "https:";
      const res = await getSessionUserWithRenewal(env.DB_USER, cookieHeader, secure);
      context.locals.user = res.user;
      renewedCookie = res.renewedSetCookie;
    } catch {
      context.locals.user = null;
    }
  } else {
    context.locals.user = null;
  }

  const response = await next();

  // Never cache responses with Set-Cookie or non-200 status
  if (canEdgeCache && response.status === 200 && !response.headers.has("Set-Cookie")) {
    const bodyBuf = await response.arrayBuffer();

    // Store clean cacheable copy (avoid Vary: Cookie inside Workers Cache API store)
    if (edgeCache && cacheKey) {
      try {
        const storeHeaders = new Headers(response.headers);
        storeHeaders.delete("Set-Cookie");
        storeHeaders.delete("Vary");
        storeHeaders.set("Cache-Control", "public, max-age=300");
        const toStore = new Response(bodyBuf.slice(0), {
          status: 200,
          headers: storeHeaders,
        });
        const ctx = context.locals.runtime?.ctx;
        if (ctx?.waitUntil) {
          ctx.waitUntil(edgeCache.put(cacheKey, toStore).catch(() => {}));
        } else {
          await edgeCache.put(cacheKey, toStore).catch(() => {});
        }
      } catch {}
    }

    const outHeaders = new Headers(response.headers);
    outHeaders.set("Cache-Control", "public, max-age=60, s-maxage=300, stale-while-revalidate=300");
    outHeaders.set("Vary", "Cookie, Authorization");
    outHeaders.set("X-RKGX-Cache", "MISS");
    return new Response(bodyBuf, {
      status: response.status,
      statusText: response.statusText,
      headers: outHeaders,
    });
  }

  // Keep authenticated, Set-Cookie, or private HTML responses strictly private
  const isHtml = (response.headers.get("content-type") || "").includes("text/html");
  if (isHtml || hasSessionCookie || hasAuthHeader || response.headers.has("Set-Cookie")) {
    const outHeaders = new Headers(response.headers);
    if (!outHeaders.has("Cache-Control")) {
      outHeaders.set("Cache-Control", "private, no-store");
    }
    if (isHtml) {
      outHeaders.set("X-RKGX-Cache", "BYPASS");
    }
    if (renewedCookie && !outHeaders.has("Set-Cookie")) {
      outHeaders.append("Set-Cookie", renewedCookie);
    }
    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers: outHeaders,
    });
  }

  return response;
});
