const wechatApi = "https://api.weixin.qq.com";
const page = "subpackages/reading/article-detail/index";
const imageCache = "public, max-age=86400";

type Series = "study" | "notes";
type CodeEnv = Pick<Env, "DB_CONTENT" | "MEDIA_PUBLIC" | "WECHAT_MINIAPP_APP_ID" | "WECHAT_MINIAPP_APP_SECRET">;
type TokenResult = { access_token?: string; expires_in?: number; errcode?: number };
class CodeServiceError extends Error {}
let cachedToken: { appId: string; value: string; expiresAt: number } | undefined;

async function accessToken(appId: string, secret: string): Promise<string> {
  if (cachedToken?.appId === appId && Date.now() < cachedToken.expiresAt) return cachedToken.value;
  const response = await fetch(`${wechatApi}/cgi-bin/stable_token`, {
    method: "POST",
    signal: AbortSignal.timeout(12000),
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ grant_type: "client_credential", appid: appId, secret, force_refresh: false }),
  });
  const result: TokenResult = await response.json();
  if (!response.ok || !result.access_token) throw new CodeServiceError(`WeChat stable_token: ${Number(result.errcode ?? response.status)}`);
  cachedToken = { appId, value: result.access_token, expiresAt: Date.now() + Math.max(0, (result.expires_in ?? 0) - 120) * 1000 };
  return result.access_token;
}

async function generateCode(appId: string, secret: string, series: Series, slug: string) {
  const token = await accessToken(appId, secret);
  const response = await fetch(`${wechatApi}/wxa/getwxacode?access_token=${encodeURIComponent(token)}`, {
    method: "POST",
    signal: AbortSignal.timeout(12000),
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ path: `${page}?series=${series}&slug=${slug}`, env_version: "release", width: 430 }),
  });
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (response.ok && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return { bytes, type: "image/jpeg" };
  if (response.ok && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return { bytes, type: "image/png" };
  let errorCode: number | undefined;
  try { errorCode = JSON.parse(new TextDecoder().decode(bytes)).errcode; } catch {}
  if ([40001, 40014, 42001].includes(errorCode ?? 0)) cachedToken = undefined;
  throw new CodeServiceError(`WeChat getwxacode: ${Number(errorCode ?? response.status)}`);
}

export async function articleMiniappCode(env: CodeEnv, series: string, slug: string): Promise<Response> {
  const missing = () => new Response("文章不存在", { status: 404, headers: { "Cache-Control": "no-store" } });
  if ((series !== "study" && series !== "notes") || !/^(?:\d{1,3}|r-[0-9a-f]{16})$/.test(slug)) return missing();
  const article = await env.DB_CONTENT.prepare("SELECT id FROM routed_articles WHERE series = ? AND route_slug = ? LIMIT 1")
    .bind(series, slug).first<{ id: string }>();
  if (!article) return missing();

  try {
    const appId = env.WECHAT_MINIAPP_APP_ID?.trim();
    if (!appId) throw new CodeServiceError("Missing miniapp AppID");
    const key = `article-codes/${appId}/release/${series}/${slug}`;
    const stored = await env.MEDIA_PUBLIC.get(key);
    if (stored) return new Response(stored.body, {
      headers: { "Content-Type": stored.httpMetadata?.contentType ?? "image/jpeg", "Cache-Control": imageCache },
    });
    const secret = env.WECHAT_MINIAPP_APP_SECRET?.trim();
    if (!secret) throw new CodeServiceError("Missing miniapp secret");
    const { bytes, type } = await generateCode(appId, secret, series, slug);
    await env.MEDIA_PUBLIC.put(key, bytes, { httpMetadata: { contentType: type } });
    return new Response(bytes, { headers: { "Content-Type": type, "Cache-Control": imageCache } });
  } catch (error) {
    // A fetch error may include the access token in its URL. Log only our sanitized diagnostics.
    console.warn("Article miniapp code unavailable", error instanceof CodeServiceError ? error.message : "upstream error");
    return new Response("微信小程序码暂时无法加载，请稍后刷新重试。", {
      status: 503, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store", "Retry-After": "60" },
    });
  }
}
