"""Exercise the account-deletion migration against an isolated user database."""

import sqlite3
import unittest
from pathlib import Path


class MemberDeletionTest(unittest.TestCase):
    def setUp(self):
        self.db = sqlite3.connect(":memory:")
        self.addCleanup(self.db.close)
        self.db.execute("PRAGMA foreign_keys = ON")
        for migration in sorted((Path(__file__).resolve().parents[1] / "migrations/user").glob("*.sql")):
            self.db.executescript(migration.read_text())
        self.db.executescript("""
            INSERT INTO users (id, role) VALUES ('staff', 'admin'), ('a', 'learner'), ('b', 'learner');
            INSERT INTO site_messages (id, sender_id, title, body) VALUES ('news', 'a', '公告', '正文');
            INSERT INTO errata_reports (id, user_id, entity_type, entity_id, description)
            VALUES ('correction', 'a', 'question', 'q', '勘误');
            UPDATE reward_items SET stock = 3, redeemed_count = 5 WHERE id = 'gift-essay-review';
        """)
        for member in ('a', 'b'):
            self.db.execute("INSERT INTO wechat_identities (provider, openid, user_id) VALUES ('mp_code', ?, ?)", (member, member))
            self.db.execute("INSERT INTO wechat_login_codes(code, openid, expires_at) VALUES (?, ?, '2099')", (member, member))
            self.db.execute("INSERT INTO wechat_magic_tokens(token_hash, openid, expires_at) VALUES (?, ?, '2099')", (member, member))
            self.db.execute("INSERT INTO drafts(user_id, target_type, target_id) VALUES (?, 'case', 'c')", (member,))
            self.db.execute("INSERT INTO sessions(token_hash, user_id, expires_at) VALUES (?, ?, '2099')", (member, member))
            self.db.execute("INSERT INTO article_view_logs(id, article_id, user_id, visitor_key) VALUES (?, 'doc', ?, 'u:' || ?)",
                            (member, member, member))
        for i, (member, status) in enumerate([('a', 'pending'), ('a', 'pending'), ('a', 'fulfilled'), ('b', 'pending')]):
            self.db.execute("""INSERT INTO redemptions(id, voucher_code, user_id, reward_id, reward_title, points_spent, status)
                               VALUES (?, ?, ?, 'gift-essay-review', '测试', 0, ?)""", (str(i), str(i), member, status))

    def test_deletion_is_scoped_and_releases_only_pending_reservations(self):
        self.db.execute("DELETE FROM self_service_member_accounts WHERE id = 'staff'")
        for _ in range(2):
            self.db.execute("DELETE FROM self_service_member_accounts WHERE id = 'a'")
        for table in ('sessions', 'drafts', 'wechat_identities', 'redemptions', 'article_view_logs'):
            self.assertEqual(self.db.execute(f"SELECT user_id FROM {table}").fetchall(), [('b',)], table)
        for table in ('wechat_login_codes', 'wechat_magic_tokens'):
            self.assertEqual(self.db.execute(f"SELECT openid FROM {table}").fetchall(), [('b',)], table)
        self.assertEqual(self.db.execute("SELECT id FROM users ORDER BY id").fetchall(), [('b',), ('staff',)])
        self.assertEqual(self.db.execute("SELECT sender_id FROM site_messages WHERE id = 'news'").fetchone(), ('staff',))
        self.assertEqual(self.db.execute("SELECT user_id FROM errata_reports").fetchone(), (None,))
        self.assertEqual(self.db.execute("SELECT stock, redeemed_count FROM reward_items WHERE id = 'gift-essay-review'").fetchone(), (5, 3))
        self.assertEqual(self.db.execute("PRAGMA foreign_key_check").fetchall(), [])

    def test_cleanup_rolls_back_if_the_account_cannot_be_deleted(self):
        self.db.execute("CREATE TABLE retained (owner TEXT REFERENCES users(id) ON DELETE RESTRICT)")
        self.db.execute("INSERT INTO retained VALUES ('a')")
        with self.assertRaises(sqlite3.IntegrityError):
            self.db.execute("DELETE FROM self_service_member_accounts WHERE id = 'a'")
        self.assertEqual(self.db.execute("SELECT count(*) FROM wechat_login_codes").fetchone(), (2,))
        self.assertEqual(self.db.execute("SELECT count(*) FROM redemptions").fetchone(), (4,))
        self.assertEqual(self.db.execute("SELECT stock FROM reward_items WHERE id = 'gift-essay-review'").fetchone(), (3,))


if __name__ == "__main__":
    unittest.main()
