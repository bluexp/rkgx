CREATE TRIGGER notify_new_study_partner_request
AFTER INSERT ON study_partner_requests
WHEN NEW.status = 'pending'
BEGIN
  INSERT INTO site_messages
    (id, sender_id, recipient_user_id, category, title, body, link_url, created_at, updated_at)
  SELECT 'msg_partner_request_' || NEW.request_id, id, NEW.recipient_id, 'personal',
         '收到学习搭子申请', '「' || nickname || '」申请成为你的学习搭子。打开「学习搭子」处理申请。',
         '/me/partners/#incoming-requests',
         strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
  FROM users WHERE id = NEW.sender_id
  ON CONFLICT(id) DO NOTHING;
END;

CREATE TRIGGER notify_renewed_study_partner_request
AFTER UPDATE OF request_id ON study_partner_requests
WHEN NEW.status = 'pending' AND NEW.request_id <> OLD.request_id
BEGIN
  INSERT INTO site_messages
    (id, sender_id, recipient_user_id, category, title, body, link_url, created_at, updated_at)
  SELECT 'msg_partner_request_' || NEW.request_id, id, NEW.recipient_id, 'personal',
         '收到学习搭子申请', '「' || nickname || '」申请成为你的学习搭子。打开「学习搭子」处理申请。',
         '/me/partners/#incoming-requests',
         strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
  FROM users WHERE id = NEW.sender_id
  ON CONFLICT(id) DO NOTHING;
END;

CREATE TRIGGER notify_accepted_study_partner_request
AFTER UPDATE OF status ON study_partner_requests
WHEN OLD.status = 'pending' AND NEW.status = 'accepted'
BEGIN
  INSERT INTO site_messages
    (id, sender_id, recipient_user_id, category, title, body, link_url, created_at, updated_at)
  SELECT 'msg_partner_accept_' || NEW.request_id, id, NEW.sender_id, 'personal',
         '学习搭子申请已接受', '「' || nickname || '」接受了你的申请，你们可以互相查看学习进度和点赞了。',
         '/me/partners/#my-partners',
         strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
  FROM users WHERE id = NEW.recipient_id
  ON CONFLICT(id) DO NOTHING;
END;

-- A new daily like, its recipient's credit, and the inbox message commit together.
CREATE TRIGGER award_and_notify_study_partner_like
AFTER INSERT ON study_partner_likes
BEGIN
  UPDATE users
  SET points_balance = points_balance + 10, points_lifetime = points_lifetime + 10,
      updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
  WHERE id = NEW.recipient_id;

  INSERT INTO point_ledger
    (id, user_id, event_type, event_key, delta, balance_after, title, biz_date, created_at)
  SELECT 'pt_' || lower(hex(randomblob(10))), id, 'partner_like', 'partner_like:' || NEW.sender_id || ':' || NEW.liked_on,
         10, points_balance, '收到学习搭子点赞', NEW.liked_on, updated_at
  FROM users WHERE id = NEW.recipient_id;

  INSERT INTO site_messages
    (id, sender_id, recipient_user_id, category, title, body, link_url, created_at, updated_at)
  SELECT 'msg_partner_like_' || lower(hex(randomblob(10))), id, NEW.recipient_id, 'personal',
         '学习搭子给你点赞了', '「' || nickname || '」给你点了赞，你已获得 10 学分。',
         '/me/partners/#my-partners',
         strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
  FROM users WHERE id = NEW.sender_id;
END;
