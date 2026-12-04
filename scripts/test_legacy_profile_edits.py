"""Run with python3 scripts/test_legacy_profile_edits.py."""
import sqlite3
import unittest
from pathlib import Path

MIGRATIONS = Path(__file__).resolve().parents[1] / "migrations/user"
BACKFILL = MIGRATIONS / "0019_legacy_profile_edits.sql"


class LegacyProfileEditsTest(unittest.TestCase):
    def test_only_confirmable_edits_are_marked_without_credit(self):
        with sqlite3.connect(":memory:") as db:
            for migration in sorted(MIGRATIONS.glob("*.sql")):
                if migration.name >= BACKFILL.name:
                    break
                db.executescript(migration.read_text())
            for member, provider, nickname in [
                ("legacy", "mp_code", "曾改名"),
                ("generated", "mp_code", "Momo1234"),
                ("imported", "mp_oauth", "微信昵称"),
                ("paid", "mp_code", "已改名"),
            ]:
                db.execute("INSERT INTO users(id, nickname, points_balance, points_lifetime) VALUES (?, ?, 35, 85)",
                           (member, nickname))
                db.execute("""INSERT INTO wechat_identities(provider, openid, user_id, created_at)
                              SELECT ?, id, id, created_at FROM users WHERE id = ?""", (provider, member))
            db.execute("UPDATE users SET target_exam = '长期系统学习' WHERE id = 'legacy'")
            db.execute("UPDATE users SET daily_goal = 30 WHERE id = 'imported'")
            db.execute("""INSERT INTO point_ledger(id, user_id, event_type, event_key, delta, balance_after, title, biz_date)
                          VALUES ('original', 'paid', 'profile', 'profile:nickname', 50, 50, '首次修改昵称', '2026-11-28')""")
            for _ in range(2):
                db.executescript(BACKFILL.read_text())
            self.assertEqual(db.execute("SELECT DISTINCT points_balance, points_lifetime FROM users").fetchall(), [(35, 85)])
            self.assertEqual(db.execute("""SELECT user_id, event_key, delta, balance_after FROM point_ledger
                                           ORDER BY user_id, event_key""").fetchall(), [
                ("imported", "profile:daily_goal", 0, 35),
                ("legacy", "profile:nickname", 0, 35),
                ("legacy", "profile:target_exam", 0, 35),
                ("paid", "profile:nickname", 50, 50),
            ])


if __name__ == "__main__":
    unittest.main()
