CREATE INDEX IF NOT EXISTS idx_bookmarks_article
ON bookmarks(entity_id, user_id)
WHERE entity_type = 'article';
