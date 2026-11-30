-- Store the new learner and their personal welcome message in the same transaction.
CREATE TRIGGER IF NOT EXISTS users_send_learner_welcome
AFTER INSERT ON users
WHEN NEW.role = 'learner'
BEGIN
  INSERT INTO site_messages
    (id, sender_id, recipient_user_id, category, title, body, link_url, created_at, updated_at)
  VALUES (
    'msg_welcome_' || NEW.id,
    COALESCE((SELECT id FROM users WHERE role = 'admin' ORDER BY created_at, id LIMIT 1), NEW.id),
    NEW.id,
    'personal',
    '欢迎加入软考高项自学站',
    '备考可以从第 1 章的学习笔记开始。遇到难懂的知识点，可以对照同章的教材改写版，再用章节练习检验掌握情况。

微信小程序已上线。在 rkgx.cc 首页找到「微信小程序」二维码，用微信扫一扫，或在微信里打开首页后长按识别。学习笔记和教材改写版各前 6 篇可直接试读，也可以试做真题。',
    '/#home-miniapp-title',
    NEW.created_at,
    NEW.created_at
  )
  ON CONFLICT(id) DO NOTHING;
END;
