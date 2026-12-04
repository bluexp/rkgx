import { extractSessionToken, getSessionUser, sha256Hex, timingSafeEqual } from "./auth";

const AUDIO_CONTROL = "/__rkgx_audio_control/";
const M4A_FILE = /^((?:study|notes)-\d{3})-aac40-v[1-9]\d*\.m4a$/;
const GRANT = /^(\d{10})\.([0-9a-f]{64})\.([0-9a-f]{64})$/;
const GRANT_SECONDS = 2 * 60 * 60;
const PRIVATE_HEADERS = { "Cache-Control": "private, no-store" };

interface AudioBindings {
  DB_USER: D1Database;
  SESSION_SECRET?: string;
}

async function signature(secret: string, file: string, expires: number, sessionHash: string) {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"],
  );
  const data = encoder.encode(`rkgx-article-audio-v1:${file}:${expires}:${sessionHash}`);
  const bytes = new Uint8Array(await crypto.subtle.sign("HMAC", key, data));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function serveArticleAudioControl(
  request: Request, path: string, env: AudioBindings,
): Promise<Response | null> {
  if (!path.startsWith(AUDIO_CONTROL)) return null;
  const status = (code: number) => new Response(null, { status: code, headers: PRIVATE_HEADERS });
  if (request.method !== "GET" && request.method !== "HEAD") return status(405);

  const file = request.headers.get("X-RKGX-Audio-File") || "";
  const match = M4A_FILE.exec(file);
  const cookie = request.headers.get("Cookie");
  const secret = env.SESSION_SECRET;

  // The web player uses its regular session cookie. The native player sends a scoped grant.
  if (path === AUDIO_CONTROL + "access") {
    const grant = request.headers.get("X-RKGX-Audio-Grant");
    if (!grant) return status(await getSessionUser(env.DB_USER, cookie) ? 204 : 401);
    const claims = GRANT.exec(grant);
    if (!match || !claims || !secret) return status(401);
    const [, expiry, sessionHash, mac] = claims;
    const expires = Number(expiry);
    if (expires <= Math.floor(Date.now() / 1000) ||
        !timingSafeEqual(mac, await signature(secret, file, expires, sessionHash))) return status(401);
    const session = await env.DB_USER.prepare(
      `SELECT 1 FROM sessions s JOIN users u ON u.id = s.user_id
        WHERE s.token_hash = ? AND s.expires_at > ? LIMIT 1`,
    ).bind(sessionHash, new Date().toISOString()).first();
    return status(session ? 204 : 401);
  }

  if (path !== AUDIO_CONTROL + "metadata" || !match) return status(404);
  const authorization = request.headers.get("Authorization");
  const user = await getSessionUser(env.DB_USER, cookie, authorization);
  if (!user) return Response.json({ ok: true, audio: null }, { headers: PRIVATE_HEADERS });
  const audio = { articleId: match[1], file, protected: true };
  if (request.headers.get("X-RKGX-Audio-Play") !== "1") {
    return Response.json({ ok: true, audio }, { headers: PRIVATE_HEADERS });
  }

  const token = extractSessionToken(cookie, authorization);
  if (!token || !secret) return status(503);
  const expires = Math.floor(Date.now() / 1000) + GRANT_SECONDS;
  const sessionHash = await sha256Hex(token);
  const mac = await signature(secret, file, expires, sessionHash);
  return Response.json({
    ok: true, audio, grant: `${expires}.${sessionHash}.${mac}`, expiresAt: expires * 1000,
  }, { headers: PRIVATE_HEADERS });
}
