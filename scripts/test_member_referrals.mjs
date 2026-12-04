// Run from cloud-app: node --experimental-strip-types --test scripts/test_member_referrals.mjs
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";
import { getPlatformProxy, unstable_splitSqlQuery } from "wrangler";
import { bindMemberReferrer, ensureMemberReferral, readMemberReferral } from "../src/lib/member-referrals.ts";

const migrations = new URL("../migrations/user/", import.meta.url);

async function applyMigration(db, name) {
  const sql = await readFile(new URL(name, migrations), "utf8");
  await db.batch(unstable_splitSqlQuery(sql).map((statement) => db.prepare(statement)));
}

async function openUserDb(t, stopAfter) {
  const platform = await getPlatformProxy({ persist: false, remoteBindings: false });
  t.after(() => platform.dispose());
  const db = platform.env.DB_USER;
  for (const name of (await readdir(migrations)).filter((name) => name.endsWith(".sql")).sort()) {
    await applyMigration(db, name);
    if (name === stopAfter) break;
  }
  return db;
}

test("five-character codes and one-time referral chains in local D1", async (t) => {
  const db = await openUserDb(t);
  await db.prepare("INSERT INTO users (id) VALUES ('a'), ('b'), ('c'), ('d')").run();
  const [a, b, c, d, again] = await Promise.all(
    ["a", "b", "c", "d", "a"].map((id) => ensureMemberReferral(db, id))
  );
  const codes = [a.code, b.code, c.code, d.code];
  assert.equal(new Set(codes).size, 4);
  for (const code of codes) {
    assert.match(code, /^[A-Z0-9]{5}$/);
    assert.match(code, /[A-Z]/);
    assert.match(code, /[0-9]/);
  }
  assert.equal(again.code, a.code);
  assert.equal(await bindMemberReferrer(db, "a", a.code), null);
  assert.equal(await bindMemberReferrer(db, "b", a.code, "c"), null);
  assert.equal(await bindMemberReferrer(db, "b", a.code, "a"), "b");
  assert.equal(await bindMemberReferrer(db, "c", b.code), "c");
  assert.equal(await bindMemberReferrer(db, "a", c.code), null);
  const competing = await Promise.all([
    bindMemberReferrer(db, "d", a.code), bindMemberReferrer(db, "d", b.code),
  ]);
  assert.equal(competing.filter(Boolean).length, 1);
  assert.equal(await bindMemberReferrer(db, "b", a.code), null);
  const earnings = await db.prepare(
    "SELECT id, gx_coins_balance, gx_coins_lifetime FROM users ORDER BY id"
  ).raw();
  const aEarned = competing[0] ? 0.2 : 0.1;
  const bEarned = competing[1] ? 0.2 : 0.1;
  assert.deepEqual(earnings, [["a", aEarned, aEarned], ["b", bEarned, bEarned], ["c", 0, 0], ["d", 0, 0]]);
  assert.equal(await db.prepare("SELECT count(*) FROM gx_coin_ledger WHERE event_type = 'referral' AND delta = 0.1").first("count(*)"), 3);
  assert.equal((await readMemberReferral(db, "a")).referral_gx, aEarned);
  await db.prepare("DELETE FROM self_service_member_accounts WHERE id = 'a'").run();
  const retained = await readMemberReferral(db, "b");
  assert.equal(retained.referrer_id, null);
  assert.ok(retained.referred_at);
  assert.equal(await bindMemberReferrer(db, "b", d.code), null);
});

test("the GX migration settles existing referrals once and a failed credit rolls back the binding", async (t) => {
  const db = await openUserDb(t, "0018_member_referrals.sql");
  await db.prepare("INSERT INTO users (id) VALUES ('host'), ('first'), ('second'), ('third')").run();
  await db.prepare("UPDATE users SET gx_coins_balance = 4, gx_coins_lifetime = 9 WHERE id = 'host'").run();
  await db.prepare(`INSERT INTO member_referrals (user_id, code, referrer_id, referred_at) VALUES
    ('host', 'GX2AB', NULL, NULL), ('first', 'GX3AB', 'host', datetime('now')),
    ('second', 'GX4AB', 'host', datetime('now')), ('third', 'GX5AB', NULL, NULL)`).run();
  await applyMigration(db, "0020_member_referral_gx.sql");
  // Replay settlement, then delete a referred account. Earned GX stays on the referrer's ledger.
  await applyMigration(db, "0020_member_referral_gx.sql");
  await db.prepare("DELETE FROM self_service_member_accounts WHERE id = 'first'").run();
  const member = await readMemberReferral(db, "host");
  assert.equal(member.referral_count, 1);
  assert.equal(member.referral_gx, 2);
  assert.deepEqual(await db.prepare(
    "SELECT delta, balance_after FROM gx_coin_ledger WHERE user_id = 'host' ORDER BY balance_after"
  ).raw(), [[1, 5], [1, 6]]);
  await db.prepare(`CREATE TRIGGER simulate_ledger_failure BEFORE INSERT ON gx_coin_ledger
    BEGIN SELECT RAISE(ABORT, 'ledger_unavailable'); END`).run();
  await assert.rejects(bindMemberReferrer(db, "third", member.code), /ledger_unavailable/);
  assert.equal((await readMemberReferral(db, "third")).referred_at, null);
  assert.deepEqual(await db.prepare(
    "SELECT gx_coins_balance, gx_coins_lifetime FROM users WHERE id = 'host'"
  ).raw(), [[6, 11]]);
  await db.prepare("DROP TRIGGER simulate_ledger_failure").run();
  assert.equal(await bindMemberReferrer(db, "third", member.code), "third");
  assert.equal((await readMemberReferral(db, "host")).referral_gx, 3);
});

test("fractional referral awards accumulate exactly and preserve older credits", async (t) => {
  const db = await openUserDb(t, "0033_gx_publications.sql");
  await db.prepare("INSERT INTO users (id) VALUES ('host'), ('legacy-referral')").run();
  const host = await ensureMemberReferral(db, "host");
  await ensureMemberReferral(db, "legacy-referral");
  assert.equal(await bindMemberReferrer(db, "legacy-referral", host.code), "legacy-referral");
  await applyMigration(db, "0034_referral_reward_tenth_gx.sql");

  for (let i = 0; i < 10; i++) {
    const id = `new-referral-${i}`;
    await db.prepare("INSERT INTO users (id) VALUES (?)").bind(id).run();
    await ensureMemberReferral(db, id);
    assert.equal(await bindMemberReferrer(db, id, host.code), id);
    assert.equal(await bindMemberReferrer(db, id, host.code), null);
  }

  assert.equal((await readMemberReferral(db, "host")).referral_gx, 2);
  assert.deepEqual(await db.prepare(
    "SELECT gx_coins_balance, gx_coins_lifetime FROM users WHERE id = 'host'"
  ).raw(), [[2, 2]]);
  assert.deepEqual(await db.prepare(
    "SELECT delta, count(*) FROM gx_coin_ledger WHERE user_id = 'host' GROUP BY delta ORDER BY delta"
  ).raw(), [[0.1, 10], [1, 1]]);
});
