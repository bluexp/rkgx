-- Move legacy administrator credentials into the shared sign-in store.
-- Keep existing credentials for users who already sign in through that store.
INSERT INTO user_credentials (user_id, login_id, password_hash, created_at, updated_at)
SELECT a.user_id, lower(a.username), a.password_hash, a.created_at, a.created_at
FROM admin_accounts a
JOIN users u ON u.id = a.user_id
WHERE u.role = 'admin'
ON CONFLICT(user_id) DO NOTHING;
