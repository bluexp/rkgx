// Run from cloud-app: node --test scripts/test_gx_market.mjs
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";
import { build } from "esbuild";
import { getPlatformProxy, unstable_splitSqlQuery } from "wrangler";

const bundle = await build({
  stdin: {
    contents: 'export * from "./src/lib/gx-exchange"; export * from "./src/lib/gx-publications";',
    resolveDir: process.cwd(),
  },
  bundle: true,
  platform: "node",
  format: "esm",
  write: false,
});
const {
  exchangePointsForGx, listGxPublications, submitGxPublication,
  withdrawGxPublication, reviewGxPublication,
} = await import(`data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].contents).toString("base64")}`);

const migrations = new URL("../migrations/user/", import.meta.url);

async function openDb(t) {
  const platform = await getPlatformProxy({ persist: false, remoteBindings: false });
  t.after(() => platform.dispose());
  const db = platform.env.DB_USER;
  const names = (await readdir(migrations)).filter(name => name.endsWith(".sql")).sort();
  for (const name of names) {
    const sql = await readFile(new URL(name, migrations), "utf8");
    await db.batch(unstable_splitSqlQuery(sql).map(statement => db.prepare(statement)));
  }
  return db;
}

async function wallet(db) {
  return (await db.prepare(
    "SELECT points_balance, points_lifetime, gx_coins_balance, gx_coins_lifetime FROM users WHERE id = 'member'"
  ).raw())[0];
}

test("exchange updates both ledgers and wallet once under concurrent retry", async (t) => {
  const db = await openDb(t);
  await db.prepare("INSERT INTO users (id, points_balance, points_lifetime) VALUES ('member', 2500, 3750)").run();
  const [a, b] = await Promise.all([
    exchangePointsForGx(db, "member", 2, "same-request-marker"),
    exchangePointsForGx(db, "member", 2, "same-request-marker"),
  ]);
  assert.equal(a.ok, true);
  assert.deepEqual(a, b);
  assert.equal(a.pointsEntry.delta, -2000);
  assert.equal(a.gxEntry.delta, 2);
  assert.deepEqual(await wallet(db), [500, 3750, 2, 2]);
  assert.equal((await exchangePointsForGx(db, "member", 1, "same-request-marker")).ok, false);
  assert.equal((await exchangePointsForGx(db, "member", 1, "insufficient-points")).ok, false);
  assert.equal(await db.prepare("SELECT count(*) FROM point_ledger WHERE event_type = 'points_to_gx'").first("count(*)"), 1);
  assert.equal(await db.prepare("SELECT count(*) FROM gx_coin_ledger WHERE event_type = 'points_to_gx'").first("count(*)"), 1);
});

test("the GX ledger failure rolls back the entire exchange", async (t) => {
  const db = await openDb(t);
  await db.prepare("INSERT INTO users (id, points_balance, points_lifetime) VALUES ('member', 1000, 1700)").run();
  await db.prepare(`CREATE TRIGGER failing_gx_ledger BEFORE INSERT ON gx_coin_ledger
    BEGIN SELECT RAISE(ABORT, 'gx_ledger_unavailable'); END`).run();
  await assert.rejects(exchangePointsForGx(db, "member", 1, "same-request-marker"), /gx_ledger_unavailable/);
  assert.deepEqual(await wallet(db), [1000, 1700, 0, 0]);
  assert.equal(await db.prepare("SELECT count(*) FROM point_ledger WHERE event_type = 'points_to_gx'").first("count(*)"), 0);
  await db.prepare("DROP TRIGGER failing_gx_ledger").run();
  assert.equal((await exchangePointsForGx(db, "member", 1, "same-request-marker")).ok, true);
});

function submit(db, kind, requestId, contactViaPartner = false) {
  return submitGxPublication(db, "member", {
    kind, requestId, contactViaPartner,
    title: kind === "career" ? "项目经理" : "找同城同行",
    city: "杭州",
    body: "希望跟杭州的项目管理同行交流，了解交付和转岗方向。",
  });
}

test("approval charges 10 and 2 GX exactly once, pending and rejected entries stay private", async (t) => {
  const db = await openDb(t);
  await db.prepare("INSERT INTO users (id, gx_coins_balance, gx_coins_lifetime) VALUES ('member', 11, 11), ('reader', 0, 0)").run();
  const { id: career } = await submit(db, "career", "career-submission");
  assert.ok(career);
  assert.deepEqual(await submit(db, "career", "career-submission"), { ok: true, id: career });
  assert.equal((await submit(db, "career", "other-career-submission")).ok, false);
  const { id: social } = await submit(db, "social", "social-submission", true);
  assert.ok(social);
  assert.deepEqual(await wallet(db), [0, 0, 11, 11]);
  assert.deepEqual(await listGxPublications(db, "reader", "career"), { directory: [], own: [] });
  assert.equal((await listGxPublications(db, "member", "career")).own[0].status, "pending");
  const approvals = await Promise.all([
    reviewGxPublication(db, career, "published", ""),
    reviewGxPublication(db, career, "published", ""),
  ]);
  assert.deepEqual(approvals.sort(), ["closed", "reviewed"]);
  assert.deepEqual(await wallet(db), [0, 0, 1, 11]);
  assert.equal(await reviewGxPublication(db, social, "published", ""), "insufficient");
  assert.equal((await listGxPublications(db, "member", "social")).own[0].status, "pending");
  await db.prepare("UPDATE users SET gx_coins_balance = 2 WHERE id = 'member'").run();
  assert.equal(await reviewGxPublication(db, social, "published", ""), "reviewed");
  const socialDirectory = (await listGxPublications(db, "reader", "social")).directory;
  assert.equal(socialDirectory[0].id, social);
  assert.ok(socialDirectory[0].student_number);
  await db.prepare("INSERT INTO member_profile_details (user_id, discoverable_by_number) VALUES ('member', 0)").run();
  assert.equal((await listGxPublications(db, "reader", "social")).directory[0].student_number, null);

  await db.prepare("UPDATE users SET gx_coins_balance = 10 WHERE id = 'member'").run();
  const { id: next } = await submit(db, "career", "another-career-post");
  assert.equal(await reviewGxPublication(db, next, "rejected", "请补充岗位方向"), "reviewed");
  assert.equal((await listGxPublications(db, "reader", "career")).directory.length, 1);
  assert.equal((await listGxPublications(db, "member", "career")).own.find(x => x.id === next).review_note, "请补充岗位方向");
  assert.deepEqual(await wallet(db), [0, 0, 10, 11]);
  assert.deepEqual(await db.prepare(
    "SELECT delta FROM gx_coin_ledger WHERE event_type = 'publication' ORDER BY delta"
  ).raw(), [[-10], [-2]]);
  assert.equal(await withdrawGxPublication(db, "reader", career), false);
  assert.equal(await withdrawGxPublication(db, "member", career), true);
  assert.equal((await listGxPublications(db, "reader", "career")).directory.length, 0);
});

test("submission requires the exact balance without charging, and replay survives a later spend", async (t) => {
  const db = await openDb(t);
  await db.prepare("INSERT INTO users (id) VALUES ('member')").run();
  for (const [kind, cost] of [["career", 10], ["social", 2]]) {
    const requestId = `${kind}-low-balance-request`;
    await db.prepare("UPDATE users SET gx_coins_balance = ? WHERE id = 'member'").bind(cost - 1).run();
    assert.deepEqual(await submit(db, kind, requestId), {
      ok: false, gxBalance: cost - 1, error: "GX 币不足，提交还差 1 GX。",
    });
    assert.equal((await listGxPublications(db, "member", kind)).own.length, 0);

    await db.prepare("UPDATE users SET gx_coins_balance = ? WHERE id = 'member'").bind(cost).run();
    const result = await submit(db, kind, requestId);
    assert.equal(result.ok, true);
    assert.equal((await wallet(db))[2], cost);
    assert.equal(await reviewGxPublication(db, result.id, "published", ""), "reviewed");
    assert.equal((await wallet(db))[2], 0);
    assert.deepEqual(await submit(db, kind, requestId), result);
  }
});

test("failed approval does not debit GX or publish", async (t) => {
  const db = await openDb(t);
  await db.prepare("INSERT INTO users (id, gx_coins_balance, gx_coins_lifetime) VALUES ('member', 10, 10)").run();
  const { id } = await submit(db, "career", "career-submission");
  await db.prepare(`CREATE TRIGGER failing_gx_ledger BEFORE INSERT ON gx_coin_ledger
    BEGIN SELECT RAISE(ABORT, 'gx_ledger_unavailable'); END`).run();
  await assert.rejects(reviewGxPublication(db, id, "published", ""), /gx_ledger_unavailable/);
  assert.deepEqual(await wallet(db), [0, 0, 10, 10]);
  assert.equal((await listGxPublications(db, "member", "career")).own[0].status, "pending");
});
