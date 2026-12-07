/**
 * WeChat-only authentication & Web Crypto session helpers for Cloudflare Workers.
 * Uses only Web Crypto APIs (zero Node crypto dependency, constant-time comparisons).
 */

export const SESSION_COOKIE = "rkgx_session";
export const OAUTH_STATE_COOKIE = "rkgx_wx_state";
export const SESSION_TTL_DAYS = 180;
const SLIDING_RENEW_THRESHOLD_MS = 150 * 86400 * 1000;

export interface SessionUser {
  id: string;
  nickname: string;
  avatarUrl: string;
  role: string;
  targetExam: string;
  dailyGoal: number;
  pointsBalance: number;
  pointsLifetime: number;
  gxCoinsBalance: number;
  gxCoinsLifetime: number;
  checkinStreak: number;
  lastCheckinDate: string;
}

export function randomHex(bytes = 24): string {
  const arr = new Uint8Array(bytes);
  crypto.getRandomValues(arr);
  return Array.from(arr, (b) => b.toString(16).padStart(2, "0")).join("");
}

export async function sha256Hex(input: string): Promise<string> {
  const data = new TextEncoder().encode(input);
  const hash = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, "0")).join("");
}

export function timingSafeEqual(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const ab = enc.encode(a);
  const bb = enc.encode(b);
  if (ab.length !== bb.length) return false;
  let diff = 0;
  for (let i = 0; i < ab.length; i++) {
    diff |= ab[i] ^ bb[i];
  }
  return diff === 0;
}

function hexToBytes(hex: string): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(new ArrayBuffer(hex.length / 2));
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

/**
 * Hashes a password with Web Crypto PBKDF2-HMAC-SHA256 (100,000 iterations + 16-byte random salt).
 * Format: pbkdf2_sha256$<iterations>$<salt_hex>$<hash_hex>
 */
export async function hashPassword(password: string): Promise<string> {
  const iterations = 100000;
  const saltBytes = new Uint8Array(new ArrayBuffer(16));
  crypto.getRandomValues(saltBytes);
  const saltHex = Array.from(saltBytes, (b) => b.toString(16).padStart(2, "0")).join("");

  const keyMaterial = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(password),
    "PBKDF2",
    false,
    ["deriveBits"]
  );
  const bits = await crypto.subtle.deriveBits(
    {
      name: "PBKDF2",
      salt: saltBytes,
      iterations,
      hash: "SHA-256",
    },
    keyMaterial,
    256
  );
  const hashHex = Array.from(new Uint8Array(bits), (b) => b.toString(16).padStart(2, "0")).join("");
  return `pbkdf2_sha256$${iterations}$${saltHex}$${hashHex}`;
}

/**
 * Verifies password against stored format: pbkdf2_sha256$<iterations>$<salt_hex>$<hash_hex>
 * Uses Web Crypto PBKDF2-HMAC-SHA256 + constant-time comparison.
 */
export async function verifyPassword(password: string, storedHash: string): Promise<boolean> {
  const parts = storedHash.split("$");
  if (parts.length !== 4 || parts[0] !== "pbkdf2_sha256") return false;
  const iterations = Number.parseInt(parts[1], 10);
  const saltHex = parts[2];
  const expectedHex = parts[3];
  if (!Number.isFinite(iterations) || iterations < 10000 || iterations > 600000 || !saltHex || !expectedHex) {
    return false;
  }

  const keyMaterial = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(password),
    "PBKDF2",
    false,
    ["deriveBits"]
  );
  const bits = await crypto.subtle.deriveBits(
    {
      name: "PBKDF2",
      salt: hexToBytes(saltHex),
      iterations,
      hash: "SHA-256",
    },
    keyMaterial,
    256
  );
  const derivedHex = Array.from(new Uint8Array(bits), (b) => b.toString(16).padStart(2, "0")).join("");
  return timingSafeEqual(derivedHex, expectedHex);
}

export async function createSessionForUserId(
  dbUser: D1Database,
  userId: string,
  userAgent: string
): Promise<string> {
  const sessionToken = randomHex(32);
  const tokenHash = await sha256Hex(sessionToken);
  const nowIso = new Date().toISOString();
  const expiresAt = new Date(Date.now() + SESSION_TTL_DAYS * 86400 * 1000).toISOString();

  await dbUser
    .prepare(
      `INSERT INTO sessions (token_hash, user_id, user_agent, expires_at, created_at)
       VALUES (?, ?, ?, ?, ?)`
    )
    .bind(tokenHash, userId, userAgent.slice(0, 200), expiresAt, nowIso)
    .run();
  return sessionToken;
}

export function parseCookieHeader(cookieHeader: string | null): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(";")) {
    const idx = part.indexOf("=");
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    try {
      out[key] = decodeURIComponent(val);
    } catch {
      out[key] = val;
    }
  }
  return out;
}

export function buildSessionCookie(token: string, secure: boolean, maxAgeSec = SESSION_TTL_DAYS * 86400): string {
  const flags = [
    `${SESSION_COOKIE}=${encodeURIComponent(token)}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${maxAgeSec}`,
  ];
  if (secure) flags.push("Secure");
  return flags.join("; ");
}

export function buildClearSessionCookie(secure: boolean): string {
  return buildSessionCookie("", secure, 0);
}

export function isWeChatBrowser(userAgent: string | null): boolean {
  return Boolean(userAgent && /MicroMessenger/i.test(userAgent));
}

export function safeNextUrl(raw: string | null | undefined): string {
  if (!raw) return "/";
  if (!raw.startsWith("/") || raw.startsWith("//") || raw.startsWith("/\\")) return "/";
  return raw;
}

export function passwordLoginUrl(next: string): string {
  return `/login/?tab=password&next=${encodeURIComponent(next)}`;
}

export function denyAdminPage(user: SessionUser | null, url: URL): Response {
  const headers = new Headers({ "Cache-Control": "private, no-store" });
  if (user) {
    headers.set("Content-Type", "text/plain; charset=utf-8");
    return new Response("此页面仅限管理员访问。", { status: 403, headers });
  }
  headers.set("Location", passwordLoginUrl(url.pathname + url.search));
  return new Response(null, { status: 303, headers });
}

export function extractSessionToken(
  cookieHeader: string | null,
  authHeader?: string | null
): string | null {
  if (authHeader) {
    const m = authHeader.match(/^Bearer\s+([A-Za-z0-9._-]{32,128})$/i);
    if (m?.[1]) return m[1];
  }
  const cookies = parseCookieHeader(cookieHeader);
  const cookieToken = cookies[SESSION_COOKIE];
  if (cookieToken && cookieToken.length >= 32) return cookieToken;
  return null;
}

export async function getSessionUserWithRenewal(
  dbUser: D1Database,
  cookieHeader: string | null,
  secure: boolean,
  authHeader?: string | null
): Promise<{ user: SessionUser | null; renewedSetCookie: string | null }> {
  const rawToken = extractSessionToken(cookieHeader, authHeader);
  if (!rawToken || rawToken.length < 32) return { user: null, renewedSetCookie: null };

  const tokenHash = await sha256Hex(rawToken);
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();

  const row = await dbUser
    .prepare(
      `SELECT s.expires_at, u.id, u.nickname, u.avatar_url, u.role, u.target_exam, u.daily_goal,
              u.points_balance, u.points_lifetime, u.gx_coins_balance, u.gx_coins_lifetime,
              u.checkin_streak, u.last_checkin_date
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ? AND s.expires_at > ?
       LIMIT 1`
    )
    .bind(tokenHash, nowIso)
    .first<{
      expires_at: string;
      id: string;
      nickname: string;
      avatar_url: string;
      role: string;
      target_exam: string;
      daily_goal: number;
      points_balance: number;
      points_lifetime: number;
      gx_coins_balance: number;
      gx_coins_lifetime: number;
      checkin_streak: number;
      last_checkin_date: string;
    }>();

  if (!row) return { user: null, renewedSetCookie: null };

  let renewedSetCookie: string | null = null;
  const expiresMs = Date.parse(row.expires_at);
  if (Number.isFinite(expiresMs) && expiresMs - nowMs < SLIDING_RENEW_THRESHOLD_MS) {
    const newExpiresIso = new Date(nowMs + SESSION_TTL_DAYS * 86400 * 1000).toISOString();
    await dbUser
      .prepare("UPDATE sessions SET expires_at = ? WHERE token_hash = ?")
      .bind(newExpiresIso, tokenHash)
      .run();
    renewedSetCookie = buildSessionCookie(rawToken, secure);
  }

  return {
    user: {
      id: row.id,
      nickname: row.nickname,
      avatarUrl: row.avatar_url,
      role: row.role,
      targetExam: row.target_exam,
      dailyGoal: row.daily_goal,
      pointsBalance: row.points_balance ?? 0,
      pointsLifetime: row.points_lifetime ?? 0,
      gxCoinsBalance: row.gx_coins_balance ?? 0,
      gxCoinsLifetime: row.gx_coins_lifetime ?? 0,
      checkinStreak: row.checkin_streak ?? 0,
      lastCheckinDate: row.last_checkin_date ?? "",
    },
    renewedSetCookie,
  };
}

export async function getSessionUser(
  dbUser: D1Database,
  cookieHeader: string | null,
  authHeader?: string | null
): Promise<SessionUser | null> {
  const { user } = await getSessionUserWithRenewal(dbUser, cookieHeader, true, authHeader);
  return user;
}

const DEFAULT_PLACEHOLDER_NAMES = new Set([
  "",
  "微信备考学伴",
  "公众号备考学伴",
  "备考学伴",
  "微信学伴",
  // Older login clients can still send these placeholder names.
  "微信备考学员",
  "公众号备考学员",
  "备考学员",
  "微信学员",
]);

export async function generateMomoNickname(dbUser: D1Database): Promise<string> {
  const bytes = new Uint8Array(2);
  for (let i = 0; i < 8; i++) {
    crypto.getRandomValues(bytes);
    const num = ((bytes[0] << 8) | bytes[1]) % 10000;
    const candidate = `Momo${String(num).padStart(4, "0")}`;
    const exists = await dbUser
      .prepare("SELECT 1 FROM users WHERE nickname = ? LIMIT 1")
      .bind(candidate)
      .first();
    if (!exists) return candidate;
  }
  crypto.getRandomValues(bytes);
  return `Momo${String(((bytes[0] << 8) | bytes[1]) % 10000).padStart(4, "0")}`;
}

export async function upsertWeChatUserAndCreateSession(
  dbUser: D1Database,
  params: {
    provider: "mp_oauth" | "open_qr" | "mp_code" | "miniapp" | "dev_mock";
    openid: string;
    unionid?: string | null;
    nickname?: string | null;
    avatarUrl?: string | null;
    userAgent?: string | null;
  }
): Promise<{ user: SessionUser; sessionToken: string }> {
  const nowIso = new Date().toISOString();
  const unionid = params.unionid?.trim() || null;
  const rawNickname = params.nickname?.trim() || "";
  const avatarUrl = params.avatarUrl?.trim() || "";

  // 1. Try existing identity by (provider, openid)
  const existingIdentity = await dbUser
    .prepare("SELECT user_id FROM wechat_identities WHERE provider = ? AND openid = ? LIMIT 1")
    .bind(params.provider, params.openid)
    .first<{ user_id: string }>();

  let userId = existingIdentity?.user_id || null;

  // 2. If not found, merge by unionid across WeChat MP & Open Platform
  if (!userId && unionid) {
    const byUnion = await dbUser
      .prepare("SELECT id FROM users WHERE wechat_unionid = ? LIMIT 1")
      .bind(unionid)
      .first<{ id: string }>();
    if (byUnion) {
      userId = byUnion.id;
    }
  }

  // 3. Create new learner account if still none
  if (!userId) {
    userId = `wx_${randomHex(10)}`;
    const nickname = DEFAULT_PLACEHOLDER_NAMES.has(rawNickname)
      ? await generateMomoNickname(dbUser)
      : rawNickname;
    await dbUser
      .prepare(
        `INSERT INTO users (id, wechat_unionid, nickname, avatar_url, role, target_exam, daily_goal, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'learner', '2026年下半年', 15, ?, ?)`
      )
      .bind(userId, unionid, nickname, avatarUrl, nowIso, nowIso)
      .run();
  } else {
    // Update unionid/avatar if newly available
    await dbUser
      .prepare(
        `UPDATE users
         SET wechat_unionid = COALESCE(wechat_unionid, ?),
             avatar_url = CASE WHEN ? <> '' AND avatar_url NOT LIKE '/media/avatars/%' THEN ? ELSE avatar_url END,
             updated_at = ?
         WHERE id = ?`
      )
      .bind(unionid, avatarUrl, avatarUrl, nowIso, userId)
      .run();
  }

  // 4. Upsert wechat_identities link
  await dbUser
    .prepare(
      `INSERT INTO wechat_identities (provider, openid, unionid, user_id, created_at, last_login_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(provider, openid) DO UPDATE SET
         unionid = COALESCE(excluded.unionid, wechat_identities.unionid),
         last_login_at = excluded.last_login_at`
    )
    .bind(params.provider, params.openid, unionid, userId, nowIso, nowIso)
    .run();

  // 5. Issue fresh opaque session token (only SHA-256 hash stored in D1)
  const sessionToken = randomHex(32);
  const tokenHash = await sha256Hex(sessionToken);
  const expiresAt = new Date(Date.now() + SESSION_TTL_DAYS * 86400 * 1000).toISOString();

  await dbUser
    .prepare(
      `INSERT INTO sessions (token_hash, user_id, user_agent, expires_at, created_at)
       VALUES (?, ?, ?, ?, ?)`
    )
    .bind(tokenHash, userId, (params.userAgent || "").slice(0, 200), expiresAt, nowIso)
    .run();

  const userRow = await dbUser
    .prepare(
      `SELECT id, nickname, avatar_url, role, target_exam, daily_goal,
              points_balance, points_lifetime, gx_coins_balance, gx_coins_lifetime,
              checkin_streak, last_checkin_date
       FROM users WHERE id = ?`
    )
    .bind(userId)
    .first<{
      id: string;
      nickname: string;
      avatar_url: string;
      role: string;
      target_exam: string;
      daily_goal: number;
      points_balance: number;
      points_lifetime: number;
      gx_coins_balance: number;
      gx_coins_lifetime: number;
      checkin_streak: number;
      last_checkin_date: string;
    }>();

  if (!userRow) throw new Error("Failed to load created user");
  return {
    user: {
      id: userRow.id,
      nickname: userRow.nickname,
      avatarUrl: userRow.avatar_url,
      role: userRow.role,
      targetExam: userRow.target_exam,
      dailyGoal: userRow.daily_goal,
      pointsBalance: userRow.points_balance ?? 0,
      pointsLifetime: userRow.points_lifetime ?? 0,
      gxCoinsBalance: userRow.gx_coins_balance ?? 0,
      gxCoinsLifetime: userRow.gx_coins_lifetime ?? 0,
      checkinStreak: userRow.checkin_streak ?? 0,
      lastCheckinDate: userRow.last_checkin_date ?? "",
    },
    sessionToken,
  };
}
