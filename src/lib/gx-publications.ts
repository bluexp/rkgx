import { z } from "zod";
import { GX_PUBLICATIONS, type GxPublicationKind } from "./gx-publication-options";
import { randomHex } from "./auth";

export const GxPublicationKindSchema = z.enum(["career", "social"]);
export const GxPublicationSchema = z.object({
  accountId: z.string().min(1).max(128),
  requestId: z.string().min(16).max(64).regex(/^[a-z0-9-]+$/i),
  kind: GxPublicationKindSchema,
  title: z.string().trim().min(2, "标题至少需要 2 个字。").max(60),
  city: z.string().trim().min(2, "请填写所在城市或远程。").max(30),
  body: z.string().trim().min(10, "介绍至少需要 10 个字。").max(600),
  contactViaPartner: z.boolean().default(false),
});
export const GxWithdrawalSchema = z.object({
  accountId: z.string().min(1).max(128),
  id: z.string().regex(/^[a-f0-9]{32}$/),
});

export interface GxPublication {
  id: string;
  title: string;
  city: string;
  body: string;
  contact_via_partner: number;
  student_number: number | null;
}

export interface OwnGxPublication {
  id: string;
  title: string;
  gx_cost: number;
  status: "pending" | "published" | "rejected" | "withdrawn";
  review_note: string;
}

interface PendingGxPublication extends Omit<GxPublication, "student_number"> {
  kind: GxPublicationKind;
  author: string;
  gx_cost: number;
  gx_balance: number;
}

export async function listGxPublications(db: D1Database, userId: string, kind: GxPublicationKind) {
  const [directory, own] = await db.batch([
    db.prepare(
      `SELECT p.id, p.title, p.city, p.body, p.contact_via_partner,
              CASE WHEN p.contact_via_partner = 1 AND COALESCE(profile.discoverable_by_number, 1) = 1
                   THEN numbers.number END AS student_number
       FROM gx_publications p
       LEFT JOIN learner_student_numbers numbers ON numbers.user_id = p.user_id
       LEFT JOIN member_profile_details profile ON profile.user_id = p.user_id
       WHERE p.kind = ? AND p.status = 'published'
       ORDER BY p.reviewed_at DESC, p.id DESC LIMIT 50`,
    ).bind(kind),
    db.prepare(
      `SELECT id, title, gx_cost, status, review_note FROM gx_publications
       WHERE user_id = ?1 AND kind = ?2 AND (
         status IN ('pending', 'published') OR id IN (
           SELECT id FROM gx_publications WHERE user_id = ?1 AND kind = ?2
           AND status IN ('rejected', 'withdrawn') ORDER BY created_at DESC LIMIT 20
         )
       ) ORDER BY created_at DESC`,
    ).bind(userId, kind),
  ]);
  return { directory: directory.results as unknown as GxPublication[], own: own.results as unknown as OwnGxPublication[] };
}

export async function submitGxPublication(db: D1Database, userId: string, input: {
  kind: GxPublicationKind;
  title: string;
  city: string;
  body: string;
  contactViaPartner: boolean;
  requestId: string;
}) {
  const cost = GX_PUBLICATIONS[input.kind].cost;
  const [, result] = await db.batch<{ id: string | null; gxBalance: number }>([
    db.prepare(
      `INSERT INTO gx_publications (id, user_id, request_key, kind, title, city, body, contact_via_partner, gx_cost, created_at)
       SELECT ?1, id, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9
       FROM users WHERE id = ?10 AND gx_coins_balance >= ?8
       ON CONFLICT DO NOTHING`,
    ).bind(randomHex(16), input.requestId, input.kind, input.title, input.city, input.body,
      Number(input.contactViaPartner), cost, new Date().toISOString(), userId),
    db.prepare(
      `SELECT p.id, u.gx_coins_balance AS gxBalance
       FROM users u LEFT JOIN gx_publications p ON p.user_id = u.id AND p.request_key = ?
       WHERE u.id = ?`,
    ).bind(input.requestId, userId),
  ]);
  const receipt = result.results[0];
  if (receipt?.id) return { ok: true as const, id: receipt.id };
  const gxBalance = receipt?.gxBalance ?? 0;
  return {
    ok: false as const,
    gxBalance,
    error: gxBalance < cost ? `GX 币不足，提交还差 ${Number((cost - gxBalance).toFixed(1))} GX。` : "该类别已有一条待审核的发布。",
  };
}

export async function withdrawGxPublication(db: D1Database, userId: string, id: string) {
  const result = await db.prepare(
    `UPDATE gx_publications SET status = 'withdrawn'
     WHERE id = ? AND user_id = ? AND status IN ('pending', 'published')`,
  ).bind(id, userId).run();
  return result.meta.changes > 0;
}

export async function listPendingGxPublications(db: D1Database) {
  const { results } = await db.prepare(
    `SELECT p.id, p.kind, p.title, p.city, p.body, p.contact_via_partner, p.gx_cost,
            u.nickname AS author, u.gx_coins_balance AS gx_balance
     FROM gx_publications p JOIN users u ON u.id = p.user_id
     WHERE p.status = 'pending' ORDER BY (u.gx_coins_balance >= p.gx_cost) DESC, p.created_at, p.id LIMIT 50`,
  ).all<PendingGxPublication>();
  return results;
}

export async function reviewGxPublication(
  db: D1Database,
  id: string,
  status: "published" | "rejected",
  note: string,
) {
  const result = await db.prepare(
    `UPDATE gx_publications AS p SET status = ?1, review_note = ?2, reviewed_at = ?3
     WHERE p.id = ?4 AND p.status = 'pending'
       AND (?1 = 'rejected' OR EXISTS (
         SELECT 1 FROM users u WHERE u.id = p.user_id AND u.gx_coins_balance >= p.gx_cost
       ))`,
  ).bind(status, note, new Date().toISOString(), id).run();
  if (result.meta.changes > 0) return "reviewed";
  const current = await db.prepare("SELECT status FROM gx_publications WHERE id = ?").bind(id).first<string>("status");
  return current === "pending" ? "insufficient" : "closed";
}
