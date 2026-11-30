UPDATE essay_materials
SET material_json = json_remove(material_json, '$.commentary', '$.commentaryPages', '$.source')
WHERE json_type(material_json, '$.commentary') IS NOT NULL
   OR json_type(material_json, '$.commentaryPages') IS NOT NULL
   OR json_type(material_json, '$.source') IS NOT NULL;
