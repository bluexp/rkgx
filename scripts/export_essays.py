"""生成网站及公开论文资料接口使用的题目 SQL。"""

import argparse
import json
import re
from pathlib import Path


SOURCE = Path(__file__).resolve().parents[2] / "真题库" / "论文写作.json"


def essay_insert_sql():
    catalog = json.loads(SOURCE.read_text(encoding="utf-8"))
    values = []
    ids = set()

    def literal(value):
        return "'" + value.replace("'", "''") + "'"

    for paper in catalog["papers"]:
        term = paper["term"]
        year = int(paper["year"])
        batch = int(paper["batch"])
        paper_id = paper["id"]
        expected_id = f"{year}-{1 if term == '上' else 2}-{batch}-essay"
        if term not in {"上", "下"} or batch < 0 or paper_id != expected_id or paper_id in ids:
            raise ValueError(f"试卷编号不合法或重复 {paper_id}")
        ids.add(paper_id)
        body = {k: paper[k] for k in ("lead", "requirements", "analysis", "keywords", "references")}
        body["notes"] = paper.get("notes", "")
        if not paper["title"] or not all(body[k] for k in ("requirements", "analysis", "keywords", "references")):
            raise ValueError(f"论文资料缺项 {paper_id}")
        for ref in body["references"]:
            if not re.fullmatch(r"\d+(\.\d+)*", ref["section"]) or not ref["pages"]:
                raise ValueError(f"教材定位不合法 {paper_id}: {ref}")
        material = literal(json.dumps(body, ensure_ascii=False, separators=(",", ":")))
        values.append(f"({literal(paper_id)}, {year}, {literal(term)}, {batch}, {literal(paper['title'])}, {material})")

    if not values:
        raise ValueError("没有可发布的论文题目")
    return (
        "INSERT INTO essay_materials (id, year, term, batch, title, material_json) VALUES\n"
        + ",\n".join(values)
        + "\nON CONFLICT(id) DO UPDATE SET year=excluded.year, term=excluded.term, batch=excluded.batch,"
        " title=excluded.title, material_json=excluded.material_json;"
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    args.output.write_text(essay_insert_sql() + "\n", encoding="utf-8")
