// Run from cloud-app: node --test scripts/test_mp_partners.mjs
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";
import { build } from "esbuild";
import { getPlatformProxy, unstable_splitSqlQuery } from "wrangler";

const bundle = await build({
  stdin: {
    contents: 'export { default as api } from "./src/api/app"; export { sha256Hex } from "./src/lib/auth";',
    resolveDir: process.cwd(),
  },
  bundle: true, platform: "node", format: "esm", write: false,
});
const { api, sha256Hex } = await import(`data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].contents).toString("base64")}`);

test("native partner actions share the site's pairing, billing and visibility rules", async (t) => {
  const platform = await getPlatformProxy({ persist: false, remoteBindings: false });
  t.after(() => platform.dispose());
  const db = platform.env.DB_USER;
  const migrations = new URL("../migrations/user/", import.meta.url);
  for (const filename of (await readdir(migrations)).filter(name => name.endsWith(".sql")).sort()) {
    const sql = await readFile(new URL(filename, migrations), "utf8");
    await db.batch(unstable_splitSqlQuery(sql).map(statement => db.prepare(statement)));
  }

  const tokens = new Map();
  for (const id of ["reader", "partner", "unrelated"]) {
    await db.prepare("INSERT INTO users (id, nickname, role, points_balance) VALUES (?, ?, 'learner', 50)").bind(id, id).run();
    const token = `fixture-${id}-no-real-account-1234567890`;
    tokens.set(id, token);
    await db.prepare("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)")
      .bind(await sha256Hex(token), id, new Date(Date.now() + 160 * 86400000).toISOString()).run();
  }
  await db.prepare(`INSERT INTO member_profile_details (user_id, gender, province, show_gender, show_province)
    VALUES ('partner', 'female', '江苏', 0, 1)`).run();

  async function call(who, query = "", data) {
    const headers = new Headers(data ? { "Content-Type": "application/json" } : {});
    if (who) headers.set("Authorization", `Bearer ${tokens.get(who)}`);
    const response = await api.request(`https://xxxtxmgls.com/api/v1/mp/me/partners${query}`, {
      method: data ? "POST" : "GET",
      headers,
      body: data ? JSON.stringify({ accountId: who, ...data }) : undefined,
    }, platform.env);
    assert.match(response.headers.get("content-type") ?? "", /json/, `HTTP ${response.status}`);
    assert.equal(response.headers.get("cache-control"), "private, no-store");
    return { status: response.status, data: await response.json() };
  }

  const action = (who, action, fields) => call(who, "", { action, ...fields });
  assert.equal((await call(null)).status, 401);
  const { studentNumber: number } = (await call("partner")).data;
  assert.match(number, /^\d{6,16}$/);
  const query = `?number=${number}`;
  const search = await call("reader", query);
  assert.equal(search.status, 200);
  assert.equal(search.data.candidate.details, null);
  assert.equal(search.data.candidate.hasDetails, true);
  assert.ok(!JSON.stringify(search.data).includes("江苏"));
  assert.equal((await action("reader", "follow", { number, accountId: "partner" })).status, 409);
  assert.equal((await action("reader", "follow", { number })).status, 200);
  assert.equal((await call("reader")).data.followed.length, 1);
  assert.equal((await action("reader", "details", { number })).status, 200);
  assert.equal((await action("reader", "details", { number })).status, 200);
  assert.equal(await db.prepare("SELECT points_balance FROM users WHERE id = 'reader'").first("points_balance"), 45);
  assert.deepEqual((await call("reader", query)).data.candidate.details, { birthMonth: null, gender: null, province: "江苏" });

  assert.equal((await action("reader", "request", { number })).status, 200);
  const requestId = (await call("partner")).data.incoming[0].id;
  assert.equal((await action("unrelated", "accept", { requestId })).status, 409);
  assert.equal((await action("partner", "accept", { requestId })).status, 200);
  assert.equal((await call("reader")).data.partner.number, number);
  assert.equal((await action("reader", "like", { requestId })).status, 200);
  assert.equal((await action("reader", "like", { requestId })).status, 200);
  assert.equal((await call("reader")).data.progress.likedToday, true);
  assert.equal(await db.prepare("SELECT count(*) AS n FROM study_partner_likes").first("n"), 1);

  assert.equal((await action("partner", "visibility", { discoverable: false })).status, 200);
  assert.equal((await call("reader", query)).status, 404);
  assert.equal((await call("reader")).data.partner.id, requestId);
  assert.equal((await action("reader", "unfollow", { number })).status, 200);
  assert.equal((await call("reader")).data.followed.length, 0);
  assert.equal((await action("reader", "end", { requestId })).status, 200);
  assert.equal((await call("partner")).data.partner, null);
});
