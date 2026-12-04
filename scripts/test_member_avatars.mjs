import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";
import { getPlatformProxy, unstable_splitSqlQuery } from "wrangler";
import { upsertWeChatUserAndCreateSession } from "../src/lib/auth.ts";
import { avatarGroups } from "../src/lib/avatars.ts";

test("member avatar draw, cross-platform login and later manual selection", async (t) => {
  const platform = await getPlatformProxy({ persist: false, remoteBindings: false });
  t.after(() => platform.dispose());
  const db = platform.env.DB_USER;
  const catalog = new Set(avatarGroups.flatMap(group => group.avatars.map(avatar => avatar.url)));
  const dir = new URL("../migrations/user/", import.meta.url);
  const draw = "0021_random_member_avatars.sql";
  for (const name of (await readdir(dir)).filter(name => name.endsWith(".sql") && name <= draw).sort()) {
    if (name === draw) {
      await db.prepare(`INSERT INTO users (id, role, avatar_url, points_balance) VALUES
        ('legacy', 'learner', '', 35), ('imported', 'learner', 'https://example.org/old.jpg', 50),
        ('staff', 'admin', '', 0)`).run();
    }
    const sql = await readFile(new URL(name, dir), "utf8");
    await db.batch(unstable_splitSqlQuery(sql).map(statement => db.prepare(statement)));
  }
  const existing = await db.prepare("SELECT avatar_url, points_balance FROM users WHERE role = 'learner' ORDER BY id").raw();
  assert.deepEqual(existing.map(([, points]) => points), [50, 35]);
  assert.ok(existing.every(([url]) => catalog.has(url)));
  assert.equal(await db.prepare("SELECT avatar_url FROM users WHERE id = 'staff'").first("avatar_url"), "");

  const web = { provider: "open_qr", openid: "desktop", unionid: "same-member", avatarUrl: "https://example.org/wx.jpg" };
  const mini = { provider: "mp_oauth", openid: "miniapp:phone", unionid: web.unionid };
  const first = (await upsertWeChatUserAndCreateSession(db, web)).user;
  assert.ok(catalog.has(first.avatarUrl));
  const linked = (await upsertWeChatUserAndCreateSession(db, mini)).user;
  assert.equal(linked.id, first.id);
  assert.equal(linked.avatarUrl, first.avatarUrl);
  const chosen = [...catalog].find(url => url !== first.avatarUrl);
  await db.prepare("UPDATE users SET avatar_url = ? WHERE id = ?").bind(chosen, first.id).run();
  const again = (await upsertWeChatUserAndCreateSession(db, web)).user;
  assert.equal(again.avatarUrl, chosen);
  const newMini = (await upsertWeChatUserAndCreateSession(db, { provider: "mp_oauth", openid: "miniapp:another" })).user;
  assert.ok(catalog.has(newMini.avatarUrl));
});
