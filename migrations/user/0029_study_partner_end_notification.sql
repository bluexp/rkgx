ALTER TABLE study_partner_requests ADD COLUMN ended_by TEXT CHECK (
  ended_by IS NULL OR (status = 'accepted' AND ended_at IS NOT NULL AND ended_by IN (sender_id, recipient_id))
);

CREATE TRIGGER notify_ended_study_partnership
AFTER UPDATE OF ended_at ON study_partner_requests
WHEN OLD.ended_at IS NULL AND NEW.ended_at IS NOT NULL AND NEW.ended_by IS NOT NULL
BEGIN
  INSERT INTO site_messages
    (id, sender_id, recipient_user_id, category, title, body, link_url, created_at, updated_at)
  SELECT 'msg_partner_end_' || NEW.request_id, id,
         CASE WHEN id = NEW.sender_id THEN NEW.recipient_id ELSE NEW.sender_id END,
         'personal', '学习搭子关系已解除',
         '「' || nickname || '」已解除与你的学习搭子关系。你可以在「学习搭子」查看当前状态。',
         '/me/partners/#my-partners',
         strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
  FROM users WHERE id = NEW.ended_by
  ON CONFLICT(id) DO NOTHING;
END;
