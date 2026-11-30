-- Keep route keys when a content export replaces the article rows.
CREATE TABLE IF NOT EXISTS article_route_keys (
  article_id TEXT PRIMARY KEY,
  route_key TEXT NOT NULL UNIQUE DEFAULT ('r-' || lower(hex(randomblob(8))))
);

INSERT INTO article_route_keys (article_id)
SELECT id FROM articles WHERE series IN ('study', 'notes') AND number > 5
ON CONFLICT(article_id) DO NOTHING;

CREATE TRIGGER IF NOT EXISTS articles_assign_route_on_insert
AFTER INSERT ON articles
WHEN NEW.series IN ('study', 'notes') AND NEW.number > 5
BEGIN
  INSERT INTO article_route_keys (article_id) VALUES (NEW.id) ON CONFLICT(article_id) DO NOTHING;
END;

CREATE TRIGGER IF NOT EXISTS articles_assign_route_on_update
AFTER UPDATE OF series, number ON articles
WHEN NEW.series IN ('study', 'notes') AND NEW.number > 5
BEGIN
  INSERT INTO article_route_keys (article_id) VALUES (NEW.id) ON CONFLICT(article_id) DO NOTHING;
END;

CREATE VIEW IF NOT EXISTS routed_articles AS
SELECT a.*, a.rowid AS article_rowid,
       CASE WHEN a.series IN ('study', 'notes') AND a.number > 5 THEN k.route_key ELSE a.slug END AS route_slug
FROM articles a LEFT JOIN article_route_keys k ON k.article_id = a.id;
