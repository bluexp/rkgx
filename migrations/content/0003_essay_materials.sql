CREATE TABLE IF NOT EXISTS essay_materials (
  id TEXT PRIMARY KEY,
  year INTEGER NOT NULL,
  term TEXT NOT NULL CHECK (term IN ('上', '下')),
  batch INTEGER NOT NULL CHECK (batch >= 0),
  title TEXT NOT NULL,
  material_json TEXT NOT NULL CHECK (json_valid(material_json)),
  UNIQUE (year, term, batch)
);
