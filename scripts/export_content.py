#!/usr/bin/env python3
"""
Export ONLY public-safe content from the local workspace into Cloudflare D1 SQL
(data/seed_content.sql) and copy public blog images to public/media/blog/.

STRICT BOUNDARY:
- Includes: 24-chapter TOC, Study Notes, Rewrite Notes, Blog posts, General Exam Bank
  (reviewed text + solutions), Case Studies (text + answers + recalculation notes),
  Original Practice (192), Textbook Exercises (225 + reviews), Calculation Topics (10),
  Supplement Topics (28 + 6 adapted practice), Structured Figures (49), FTS5 search index.
- EXCLUDES: 750-page 4th-edition textbook full text, raw PDFs (182 MB), original scans (71 MB).
"""

from __future__ import annotations

import gzip
import json
import re
import shutil
import sqlite3
import sys
import time
from html import escape
from pathlib import Path
from export_essays import essay_insert_sql

CLOUD_APP = Path(__file__).resolve().parent.parent
WORKSPACE = CLOUD_APP.parent
SYNC_DIR = WORKSPACE / "公众号同步站"
MANUSCRIPTS = WORKSPACE / "公众号栏目改版"
EXAM_DIR = WORKSPACE / "真题库"
OUT_SQL = CLOUD_APP / "data" / "seed_content.sql"
PUBLIC_BLOG_MEDIA = CLOUD_APP / "public" / "media" / "blog"

HEADING_RE = re.compile(r"^(?:\d+\.|\d+\.\d+\.\d+) \S")
STUDY_TITLE_RE = re.compile(r"信息系统项目管理师教程第四版学习笔记[（(][1-9]\d*[)）]|学习笔记\([1-9]\d*\)\|.+")
REWRITE_TITLE_RE = re.compile(r"《信息系统项目管理师教程4》改写版_([1-9]\d*)｜(.+)")


def sql_str(val: str | None) -> str:
    if val is None:
        return "NULL"
    return "'" + val.replace("'", "''") + "'"


def sql_int(val: int | None) -> str:
    if val is None:
        return "NULL"
    return str(int(val))


def read_json(path: Path):
    if path.suffix == ".gz":
        with gzip.open(path, "rt", encoding="utf-8") as f:
            return json.load(f)
    return json.loads(path.read_text(encoding="utf-8"))


def clean_ocr(text: str) -> str:
    text = " ".join(text.split())
    text = re.sub(r"[（(〈《©]\s*(?:[（(]\s*)?[)）]", "（ ）", text)
    text = re.sub(r"^\s*(?:OC|CO|QO|O|C)\)\s*", "（ ）", text)
    text = re.sub(r"^O(?=[\u3400-\u9fff])", "（ ）", text)
    text = re.sub(r"(?<![A-Za-z])O\s*(?=。|的作用)", "（ ）", text)
    text = text.replace("千系人", "干系人").replace("于系人", "干系人").replace("王系人", "干系人")
    text = text.replace("If 治理", "IT 治理")
    text = re.sub(r"(?<=[\u3400-\u9fff]) (?=[\u3400-\u9fff])", "", text)
    return text


def render_paragraph_html(line: str, emphasis_items: list[tuple[str, str]]) -> str:
    for prefix, term in emphasis_items:
        if line.startswith(prefix):
            return f"<strong>{escape(term)}</strong>{escape(line[len(term):])}"
    return escape(line)


def read_release_versions() -> dict[str, str]:
    """Read latest dataset versions dynamically from 内容版本记录.md."""
    versions = {
        "study_version": "1.0.3",
        "notes_version": "1.0.3",
        "exam_bank_version": "1.0.1",
        "release_date": "2026-11-27",
    }
    log_path = WORKSPACE / "内容版本记录.md"
    if not log_path.is_file():
        return versions
    label_map = {
        "学习笔记": "study_version",
        "改写版": "notes_version",
        "题库": "exam_bank_version",
    }
    for line in log_path.read_text(encoding="utf-8").splitlines():
        m = re.match(r"^\|\s*(\d{4}-\d{2}-\d{2})\s*\|\s*[^|]+\|\s*(学习笔记|改写版|题库)\s*\|\s*([0-9]+\.[0-9]+\.[0-9]+)\s*\|", line)
        if m:
            versions["release_date"] = m[1]
            versions[label_map[m[2]]] = m[3]
    return versions


def export_notes(series_slug: str, default_version: str = "") -> list[dict]:
    folder_name = "学习笔记" if series_slug == "study" else "连载稿件"
    pub_file = "study-publications.json" if series_slug == "study" else "wechat-publications.json"
    title_re = STUDY_TITLE_RE if series_slug == "study" else REWRITE_TITLE_RE
    folder = MANUSCRIPTS / folder_name

    emphasis_path = folder / "段首加粗.json"
    emphasis_map = read_json(emphasis_path) if emphasis_path.is_file() else {}

    versions_path = folder / "改写版版本记录.json"
    versions_map = {}
    if series_slug == "notes" and versions_path.is_file():
        vdata = read_json(versions_path)
        for k, v in (vdata.get("notes", vdata) if isinstance(vdata, dict) else {}).items():
            if isinstance(v, list) and v:
                last = v[-1]
                if isinstance(last, dict) and last.get("version"):
                    versions_map[str(k)] = str(last["version"])
                elif isinstance(last, str):
                    versions_map[str(k)] = last
            elif isinstance(v, dict) and v.get("version"):
                versions_map[str(k)] = str(v["version"])
            elif isinstance(v, str):
                versions_map[str(k)] = v

    pub_data = read_json(SYNC_DIR / pub_file) if (SYNC_DIR / pub_file).is_file() else {}
    records: dict[int, dict] = {}

    for file in sorted(folder.glob("*.txt")):
        raw = file.read_text(encoding="utf-8").replace("\r\n", "\n").replace("\r", "\n").strip()
        first_line = raw.split("\n", 1)[0]
        m = title_re.fullmatch(first_line)
        if not m and series_slug != "study":
            continue
        number = int(file.name.split("-", 1)[0]) if series_slug == "study" else int(m[1])
        _, _, rest = raw.partition("\n\n摘要\n")
        summary, sep, body = rest.partition("\n\n正文\n\n")
        if not sep:
            continue
        lines = [ln.strip() for ln in body.splitlines() if ln.strip()]
        fields = {}
        for label in ("章节路径", "总字数", "预估阅读时间"):
            if lines and lines[0].startswith(label + "　"):
                fields[label] = lines.pop(0).split("　", 1)[1]
        chapter_path = fields.get("章节路径", "")
        headings = set(chapter_path.split(" → "))
        while lines and lines[0] in headings:
            lines.pop(0)

        ch_match = re.match(r"第\s*(\d+)\s*章", chapter_path)
        chapter_code = str(int(ch_match[1])) if ch_match else ""
        subject = chapter_path.split(" → ")[-1] if series_slug == "study" else m[2]
        if series_slug == "study":
            sub_m = re.match(r"\d+\.\d+\s+(.+)", subject)
            if sub_m:
                subject = sub_m[1]
            if not m and first_line != subject:
                continue

        lead_terms = list(emphasis_map.get(str(number), {}).items())
        practice_q = ""
        practice_a = ""
        textbook_ref = ""

        content_lines = lines
        if lines and lines[-1].startswith("教材定位"):
            textbook_ref = lines[-1].replace("教材定位", "", 1).strip()
            content_lines = lines[:-1]

        if "随堂练习" in content_lines:
            idx = content_lines.index("随堂练习")
            quiz_part = content_lines[idx + 1 :]
            content_lines = content_lines[:idx]
            if quiz_part and quiz_part[-1].startswith("答案选"):
                practice_a = quiz_part[-1]
                practice_q = "\n".join(quiz_part[:-1])
            else:
                practice_q = "\n".join(quiz_part)

        html_chunks = []
        for ln in content_lines:
            if HEADING_RE.match(ln):
                html_chunks.append(f"<h2>{escape(ln)}</h2>")
            else:
                html_chunks.append(f"<p>{render_paragraph_html(ln, lead_terms)}</p>")

        pub_entry = pub_data.get(str(number), "")
        pub_url = pub_entry.get("url", "") if isinstance(pub_entry, dict) else (pub_entry if isinstance(pub_entry, str) else "")

        records[number] = {
            "id": f"{series_slug}-{number:03d}",
            "series": series_slug,
            "number": number,
            "slug": f"{number:02d}",
            "title": first_line,
            "subject": subject,
            "summary": summary.strip(),
            "chapter_code": chapter_code,
            "chapter_path": chapter_path,
            "reading_time": fields.get("预估阅读时间", ""),
            "version": versions_map.get(str(number), "") or default_version,
            "published_url": pub_url,
            "published_date": "",
            "body_html": "\n".join(html_chunks),
            "body_text": "\n".join(content_lines),
            "practice_question": practice_q,
            "practice_answer": practice_a,
            "textbook_ref": textbook_ref,
        }

    # Add WeChat-only entries in study-publications.json that have no local manuscript yet
    if series_slug == "study":
        for key, rec in pub_data.items():
            num = int(key)
            if num not in records and isinstance(rec, dict):
                path = rec.get("path", "")
                ch_m = re.match(r"第\s*(\d+)\s*章", path)
                sub = path.split(" → ")[-1]
                sub_m = re.match(r"\d+\.\d+\s+(.+)", sub)
                records[num] = {
                    "id": f"study-{num:03d}",
                    "series": "study",
                    "number": num,
                    "slug": f"{num:02d}",
                    "title": "",
                    "subject": sub_m[1] if sub_m else sub,
                    "summary": "该篇已发表在微信公众号，点击可直接前往微信原文阅读。",
                    "chapter_code": str(int(ch_m[1])) if ch_m else "",
                    "chapter_path": path,
                    "reading_time": "",
                    "version": default_version,
                    "published_url": rec.get("url", ""),
                    "published_date": "",
                    "body_html": "",
                    "body_text": "",
                    "practice_question": "",
                    "practice_answer": "",
                    "textbook_ref": "",
                }

        by_section = {}
        for record in records.values():
            location = record["chapter_path"].split(" → ", 1)[1]
            section = tuple(map(int, location.split()[0].split(".")))
            if section in by_section:
                raise ValueError(f"学习笔记章节重复：{record['chapter_path']}")
            by_section[section] = record
        ordered = [by_section[section] for section in sorted(by_section)]
        for number, record in enumerate(ordered, 1):
            record["number"] = number
            record["title"] = record["subject"]
        return ordered

    return [records[k] for k in sorted(records)]


def export_blog() -> list[dict]:
    posts = read_json(SYNC_DIR / "blog-posts.json")
    out = []
    covers = {}
    PUBLIC_BLOG_MEDIA.mkdir(parents=True, exist_ok=True)
    for post in posts:
        slug = post["slug"]
        md_path = MANUSCRIPTS / post["manuscript"]
        text = md_path.read_text(encoding="utf-8").replace("\r\n", "\n").strip()
        lines = text.splitlines()
        title = lines[0].lstrip("# ").strip() if lines else slug

        # Copy public blog images
        src_img_dir = MANUSCRIPTS / "博客稿件" / slug
        if src_img_dir.is_dir():
            dst_img_dir = PUBLIC_BLOG_MEDIA / slug
            dst_img_dir.mkdir(parents=True, exist_ok=True)
            for img in src_img_dir.iterdir():
                if img.is_file() and img.suffix.lower() in (".png", ".jpg", ".jpeg", ".webp", ".svg"):
                    shutil.copy2(img, dst_img_dir / img.name)
            cover = next((src_img_dir / name for name in ("cover.webp", "cover.jpg", "cover.jpeg", "cover.png")
                          if (src_img_dir / name).is_file()), None)
            if cover is not None:
                covers[slug] = {"src": f"/media/blog/{slug}/{cover.name}", "alt": post.get("cover_alt", "")}

        # Extract summary & convert markdown body to clean HTML
        summary = ""
        body_lines = []
        in_summary = False
        passed_hr = False
        for ln in lines[1:]:
            s = ln.strip()
            if s == "**公众号摘要**":
                in_summary = True
                continue
            if in_summary and s == "---":
                in_summary = False
                passed_hr = True
                continue
            if in_summary:
                if s:
                    summary = (summary + " " + s).strip()
                continue
            if passed_hr or not in_summary:
                body_lines.append(ln)

        html_chunks = []
        plain_chunks = []
        list_open = False
        for ln in body_lines:
            s = ln.strip()
            if not s or s == "---":
                if list_open:
                    html_chunks.append("</ul>")
                    list_open = False
                continue
            if s.startswith("## "):
                if list_open:
                    html_chunks.append("</ul>")
                    list_open = False
                h = s[3:].strip()
                html_chunks.append(f"<h2>{escape(h)}</h2>")
                plain_chunks.append(h)
                continue
            img_m = re.fullmatch(r"!\[([^\]]*)\]\(博客稿件/([^)]+)\)", s)
            if img_m:
                if list_open:
                    html_chunks.append("</ul>")
                    list_open = False
                alt, rel = img_m[1], img_m[2]
                html_chunks.append(
                    f'<figure class="article-figure"><img src="/media/blog/{escape(rel)}" alt="{escape(alt)}" loading="lazy" />'
                    f"<figcaption>{escape(alt)}</figcaption></figure>"
                )
                continue

            def fmt_inline(t: str) -> str:
                t = escape(t)
                t = re.sub(r"\*\*([^*]+)\*\*", r"<strong>\1</strong>", t)
                t = re.sub(r"`([^`]+)`", r"<code>\1</code>", t)
                t = re.sub(
                    r"\[([^\]]+)\]\((https?://[^)]+)\)",
                    r'<a href="\2" target="_blank" rel="noopener noreferrer">\1 ↗</a>',
                    t,
                )
                t = re.sub(
                    r"\[([^\]]+)\]\((/(?!/)[A-Za-z0-9_./?=&#-]*)\)",
                    r'<a href="\2">\1</a>',
                    t,
                )
                return t

            if s.startswith("- "):
                if not list_open:
                    html_chunks.append("<ul>")
                    list_open = True
                html_chunks.append(f"<li>{fmt_inline(s[2:])}</li>")
                plain_chunks.append(s[2:])
            else:
                if list_open:
                    html_chunks.append("</ul>")
                    list_open = False
                html_chunks.append(f"<p>{fmt_inline(s)}</p>")
                plain_chunks.append(s)
        if list_open:
            html_chunks.append("</ul>")

        out.append({
            "id": f"blog-{slug}",
            "series": "blog",
            "number": None,
            "slug": slug,
            "title": title,
            "subject": title,
            "summary": summary,
            "chapter_code": "",
            "chapter_path": "博客",
            "reading_time": post.get("reading_time", "6–8 分钟"),
            "version": "",
            "published_url": "",
            "published_date": post.get("date", ""),
            "body_html": "\n".join(html_chunks),
            "body_text": "\n".join(plain_chunks),
            "practice_question": "",
            "practice_answer": "",
            "textbook_ref": "",
        })
    (CLOUD_APP / "src" / "lib" / "blog-covers.json").write_text(
        json.dumps(covers, ensure_ascii=False, indent=2, sort_keys=True) + "\n", encoding="utf-8"
    )
    return out


def export_general_bank():
    conn = sqlite3.connect(EXAM_DIR / "题库.sqlite3")
    conn.row_factory = sqlite3.Row
    cur = conn.cursor()

    papers = []
    for r in cur.execute("SELECT * FROM papers ORDER BY year DESC, term, batch"):
        papers.append({
            "id": r["id"],
            "year": r["year"],
            "term": r["term"],
            "batch": r["batch"] or 0,
            "subject": r["subject"],
            "source_kind": r["source_kind"],
            "observed_numbers": r["observed_numbers"],
            "absent_numbers_json": r["absent_numbers"] or "[]",
        })

    # Merge review decisions exactly like apply_reviews.py
    first_round = {r["id"]: r for r in read_json(EXAM_DIR / "首轮复核记录.json.gz")}
    decisions: dict[str, dict] = {}
    for fname in ("二次校对.json", "三次校对.json", "四次校对.json"):
        p = EXAM_DIR / fname
        if p.is_file():
            for row in read_json(p):
                decisions.setdefault(row["id"], {}).update(row)
    chart_reviews = {r["id"]: r for r in read_json(EXAM_DIR / "图表题校对.json")}
    solutions = read_json(EXAM_DIR / "解题分析.json")
    transcripts_path = EXAM_DIR / "文字题转录.json"
    transcripts = {r["id"]: r for r in read_json(transcripts_path)} if transcripts_path.is_file() else {}
    supplement_raw = read_json(EXAM_DIR / "教材外考点专题.json")
    supplement_by_id = {q["id"]: q for q in supplement_raw["questions"]}

    # Pre-fetch options & numbers
    opts_by_q: dict[str, dict[int, dict[str, str]]] = {}
    for r in cur.execute("SELECT question_id, part, label, body FROM options ORDER BY question_id, part, position"):
        opts_by_q.setdefault(r["question_id"], {}).setdefault(r["part"], {})[r["label"]] = r["body"]

    nums_by_q: dict[str, list[int]] = {}
    for r in cur.execute("SELECT question_id, source_number FROM question_numbers ORDER BY source_number"):
        nums_by_q.setdefault(r["question_id"], []).append(r["source_number"])

    questions = []
    for r in cur.execute("SELECT * FROM questions ORDER BY paper_id, source_order"):
        qid = r["id"]
        fr = first_round.get(qid, {})
        dec = decisions.get(qid, {})
        ch = chart_reviews.get(qid, {})
        sol = solutions.get(qid, {})
        tr = transcripts.get(qid, {})
        sup = supplement_by_id.get(qid)

        # Resolve best stem, choices, answer, explanation, section & print page
        manual = dec if "answer" in dec else (ch if ch else None)
        source_copy = dec.get("source_copy")

        stem = r["stem"]
        parts = []
        answer = r["answer_raw"]
        explanation = r["explanation"]
        section_code = ""
        print_page = r["verified_textbook_page"]

        if manual:
            stem = manual.get("stem", stem)
            if "choices" in manual:
                parts = [{"label": "", "choices": manual["choices"], "answer": manual["answer"]}]
            answer = manual.get("answer", answer)
            explanation = manual.get("explanation", explanation)
            section_code = manual.get("section", section_code)
            print_page = manual.get("page", print_page)
        elif source_copy:
            stem = source_copy.get("stem", stem)
            sc_choices = source_copy.get("choices")
            sc_ans = source_copy.get("answer", answer)
            if isinstance(sc_choices, dict):
                parts = [{"label": "", "choices": sc_choices, "answer": sc_ans}]
            elif isinstance(sc_choices, list):
                for idx, ch_map in enumerate(sc_choices):
                    parts.append({
                        "label": f"第 {idx + 1} 空",
                        "choices": ch_map,
                        "answer": sc_ans[idx] if idx < len(sc_ans) else "",
                    })
            answer = sc_ans
        elif tr and tr.get("fields_checked") == [True, True, True, True, True]:
            stem = tr.get("stem", stem)
            parts = [{"label": "", "choices": tr["choices"], "answer": tr["answer"]}]
            answer = tr.get("answer", answer)
        else:
            stem = clean_ocr(stem)
            q_parts = opts_by_q.get(qid, {})
            ans_letters = re.findall(r"[A-D]", answer)
            for idx, p_no in enumerate(sorted(q_parts)):
                cleaned = {k: clean_ocr(v) for k, v in q_parts[p_no].items()}
                parts.append({
                    "label": f"第 {idx + 1} 空" if len(q_parts) > 1 else "",
                    "choices": cleaned,
                    "answer": ans_letters[idx] if idx < len(ans_letters) else answer,
                })

        # Fill section/page from candidates or solution textbook reference
        if sol:
            if sol.get("text"):
                explanation = sol["text"]
            tb = sol.get("textbook")
            if isinstance(tb, dict):
                section_code = section_code or tb.get("section", "")
                print_page = print_page or tb.get("page")

        basis = dec.get("answer_basis")
        if isinstance(basis, dict):
            if basis.get("text"):
                explanation = basis["text"]
            section_code = section_code or basis.get("section", "")
            print_page = print_page or basis.get("page")

        if not section_code and fr.get("candidates"):
            c0 = fr["candidates"][0]
            section_code = c0.get("section", "")
            print_page = print_page or c0.get("page")

        if not section_code:
            try:
                cands = json.loads(r["topic_candidates"] or "[]")
                if cands and isinstance(cands[0], dict):
                    section_code = cands[0].get("section", "")
            except Exception:
                pass

        review_status = dec.get("status") or ("published" if manual else fr.get("status", "published"))
        if sup and sup.get("review") != "confirmed":
            review_status = "disputed"
        is_scorable = 0 if review_status in ("disputed", "unconfirmed") else 1

        chapter_code = section_code.split(".")[0] if section_code and section_code[0].isdigit() else ""
        nums = nums_by_q.get(qid, [r["source_order"]])
        first_num = nums[0] if nums else r["source_order"]
        label = f"第 {nums[0]}–{nums[-1]} 题" if len(nums) > 1 else f"第 {first_num} 题"
        sources = sol.get("sources", []) if isinstance(sol, dict) else []
        if sup and sup.get("sources"):
            sources = sup["sources"]

        questions.append({
            "id": qid,
            "bank_type": "general",
            "paper_id": r["paper_id"],
            "chapter_code": chapter_code,
            "section_code": section_code,
            "textbook_print_page": print_page,
            "source_number": first_num,
            "source_label": label,
            "question_type": "共用题干题" if len(parts) > 1 else "单选题",
            "stem": stem.strip(),
            "parts_json": json.dumps(parts, ensure_ascii=False),
            "answer": "".join(re.findall(r"[A-D]", answer)) or answer.strip(),
            "explanation": explanation.strip(),
            "review_status": review_status,
            "is_scorable": is_scorable,
            "is_holdout": 0,
            "stem_table_json": None,
            "sources_json": json.dumps(sources, ensure_ascii=False),
        })

    conn.close()
    return papers, questions


def export_original_questions() -> list[dict]:
    rows = read_json(EXAM_DIR / "原创练习.json")
    out = []
    for row in rows:
        ch = str(row["chapter"])
        num = int(row["number"])
        qid = f"original-{ch}-{num:03d}"
        parts = [{"label": "", "choices": row["choices"], "answer": row["answer"]}]
        # Reserve the last question of each chapter (number 8) as Day-7 holdout retest candidate
        out.append({
            "id": qid,
            "bank_type": "original",
            "paper_id": None,
            "chapter_code": ch,
            "section_code": row["section"],
            "textbook_print_page": row.get("page"),
            "source_number": num,
            "source_label": f"第 {ch} 章原创第 {num} 题",
            "question_type": "原创单选题",
            "stem": row["stem"].strip(),
            "parts_json": json.dumps(parts, ensure_ascii=False),
            "answer": row["answer"].strip(),
            "explanation": row["explanation"].strip(),
            "review_status": "published",
            "is_scorable": 1,
            "is_holdout": 1 if num == 8 else 0,
            "stem_table_json": json.dumps(row["stem_table"], ensure_ascii=False) if row.get("stem_table") else None,
            "sources_json": "[]",
        })
    return out


def export_textbook_exercises() -> list[dict]:
    data = read_json(EXAM_DIR / "教材习题.json")
    out = []
    for q in data["questions"]:
        review = q.get("review") or {}
        rev_status = review.get("status", "match")
        rev_text = review.get("text", "")
        rev_pages = review.get("pages", [])
        ref_page = rev_pages[0] if rev_pages else q.get("page")
        parts = q.get("parts") or []
        ans = q.get("book_answer") or ""
        if not ans and parts:
            ans = "".join(p.get("answer", "") for p in parts)
        is_scorable = 1 if (q["kind"] in ("select", "judge") and rev_status == "match") else 0
        out.append({
            "id": q["id"],
            "bank_type": "textbook",
            "paper_id": None,
            "chapter_code": str(q["chapter"]),
            "section_code": q.get("section", ""),
            "textbook_print_page": ref_page,
            "source_number": q["number"],
            "source_label": f"第 {q['chapter']} 章{q['question_type']}第 {q['number']} 题",
            "question_type": q["question_type"],
            "stem": q["stem"].strip(),
            "parts_json": json.dumps(parts, ensure_ascii=False),
            "answer": ans.strip(),
            "explanation": rev_text.strip() or (q.get("note") or ""),
            "review_status": rev_status,
            "is_scorable": is_scorable,
            "is_holdout": 0,
            "stem_table_json": None,
            "sources_json": "[]",
        })
    return out


def export_supplement_topics():
    data = read_json(EXAM_DIR / "教材外考点专题.json")
    groups = data["groups"]
    topics = []
    adapted_questions = []
    for item in data["questions"]:
        practice = item.get("practice")
        pq_id = None
        if practice:
            pq_id = f"supplement-{item['id']}"
            adapted_questions.append({
                "id": pq_id,
                "bank_type": "supplement_practice",
                "paper_id": None,
                "chapter_code": "",
                "section_code": "",
                "textbook_print_page": None,
                "source_number": None,
                "source_label": f"教材外考点改编 · {item['title']}",
                "question_type": "改编单选题",
                "stem": practice["stem"].strip(),
                "parts_json": json.dumps(
                    [{"label": "", "choices": practice["choices"], "answer": practice["answer"]}],
                    ensure_ascii=False,
                ),
                "answer": practice["answer"].strip(),
                "explanation": practice["explanation"].strip(),
                "review_status": "published",
                "is_scorable": 1,
                "is_holdout": 0,
                "stem_table_json": None,
                "sources_json": json.dumps(item.get("sources", []), ensure_ascii=False),
            })
        topics.append({
            "question_id": item["id"],
            "group_code": item["group"],
            "group_name": groups.get(item["group"], item["group"]),
            "title": item["title"],
            "answer": item["answer"],
            "review_status": item["review"],
            "basis": item["basis"],
            "learning": item["learning"],
            "sources_json": json.dumps(item.get("sources", []), ensure_ascii=False),
            "crosscheck_json": json.dumps(item["crosscheck"], ensure_ascii=False) if item.get("crosscheck") else None,
            "practice_question_id": pq_id,
        })
    return topics, adapted_questions


def export_cases():
    data = read_json(EXAM_DIR / "案例分析.json")
    case_papers = []
    case_rows = []
    for p in data["papers"]:
        m = re.match(r"(\d{4})-(1|2)-(\d+)-case", p["id"])
        year = int(m[1]) if m else 0
        term = "上" if (m and m[2] == "1") else "下"
        batch = int(m[3]) if m else 0
        case_papers.append({
            "id": p["id"],
            "year": year,
            "term": term,
            "batch": batch,
            "subject": "案例分析",
            "source_kind": p.get("source_kind", ""),
            "observed_numbers": len(p["questions"]),
            "absent_numbers_json": json.dumps(p.get("absent_numbers", []), ensure_ascii=False),
        })
        for q in p["questions"]:
            cid = f"{p['id']}-{q['number']:03d}"
            editions = []
            if q.get("verified_source"):
                vs = q["verified_source"]
                editions.append({
                    "title": vs.get("title", ""),
                    "url": vs.get("url", ""),
                    "background": vs.get("background", ""),
                    "parts": vs.get("parts", []),
                })
            if q.get("web_source"):
                ws = q["web_source"]
                editions.append({
                    "title": ws.get("title", ""),
                    "url": ws.get("url", ""),
                    "table": ws.get("table"),
                })
            case_rows.append({
                "id": cid,
                "paper_id": p["id"],
                "year": year,
                "term": term,
                "batch": batch,
                "number": q["number"],
                "label": q["label"],
                "topic": q["topic"],
                "parts_count": len(q.get("parts", [1])),
                "stem": q["stem"].strip(),
                "answer": q["answer"].strip(),
                "review_json": json.dumps(q["review"], ensure_ascii=False) if q.get("review") else None,
                "editions_json": json.dumps(editions, ensure_ascii=False),
            })
    return case_papers, case_rows


def main():
    toc = read_json(SYNC_DIR / "book-toc.json")
    rel_versions = read_release_versions()
    study_notes = export_notes("study", default_version=rel_versions["study_version"])
    rewrite_notes = export_notes("notes", default_version=rel_versions["notes_version"])
    blog_posts = export_blog()
    all_articles = study_notes + rewrite_notes + blog_posts

    general_papers, general_questions = export_general_bank()
    original_questions = export_original_questions()
    textbook_exercises = export_textbook_exercises()
    sup_topics, sup_questions = export_supplement_topics()
    case_papers, case_rows = export_cases()
    calc_topics = read_json(EXAM_DIR / "计算题专题.json")
    figures_raw = read_json(EXAM_DIR / "图表.json")

    all_papers = general_papers + case_papers
    all_questions = general_questions + original_questions + textbook_exercises + sup_questions

    OUT_SQL.parent.mkdir(parents=True, exist_ok=True)
    stmts: list[str] = [
        "-- Auto-generated by scripts/export_content.py (Public-safe dataset for rkgx.cc)",
        "-- Strictly excludes 4th-edition textbook full text and raw PDFs.",
        "DELETE FROM search_index;",
        "DELETE FROM figures;",
        "DELETE FROM supplement_topics;",
        "DELETE FROM calculation_topics;",
        "DELETE FROM cases;",
        "DELETE FROM essay_materials;",
        "DELETE FROM questions;",
        "DELETE FROM papers;",
        "DELETE FROM articles;",
        "DELETE FROM chapters;",
        "DELETE FROM site_meta;",
    ]

    for idx, (code, title) in enumerate(toc.items(), start=1):
        stmts.append(
            f"INSERT INTO chapters (code, ordinal, title) VALUES ({sql_str(str(code))}, {idx}, {sql_str(title)});"
        )

    for a in all_articles:
        stmts.append(
            "INSERT INTO articles (id, series, number, slug, title, subject, summary, chapter_code, chapter_path, "
            "reading_time, version, published_url, published_date, body_html, body_text, practice_question, "
            f"practice_answer, textbook_ref) VALUES ({sql_str(a['id'])}, {sql_str(a['series'])}, {sql_int(a['number'])}, "
            f"{sql_str(a['slug'])}, {sql_str(a['title'])}, {sql_str(a['subject'])}, {sql_str(a['summary'])}, "
            f"{sql_str(a['chapter_code'])}, {sql_str(a['chapter_path'])}, {sql_str(a['reading_time'])}, "
            f"{sql_str(a['version'])}, {sql_str(a['published_url'])}, {sql_str(a['published_date'])}, "
            f"{sql_str(a['body_html'])}, {sql_str(a['body_text'])}, {sql_str(a['practice_question'])}, "
            f"{sql_str(a['practice_answer'])}, {sql_str(a['textbook_ref'])});"
        )
        url = f"/{a['series']}/{a['slug']}/"
        stmts.append(
            "INSERT INTO search_index (entity_type, entity_id, url, title, subtitle, body) VALUES "
            f"({sql_str(a['series'])}, {sql_str(a['id'])}, {sql_str(url)}, {sql_str(a['subject'] or a['title'])}, "
            f"{sql_str(a['chapter_path'])}, {sql_str((a['summary'] + ' ' + a['body_text'])[:1500])});"
        )

    for p in all_papers:
        stmts.append(
            "INSERT INTO papers (id, year, term, batch, subject, source_kind, observed_numbers, absent_numbers_json) VALUES "
            f"({sql_str(p['id'])}, {sql_int(p['year'])}, {sql_str(p['term'])}, {sql_int(p['batch'])}, "
            f"{sql_str(p['subject'])}, {sql_str(p['source_kind'])}, {sql_int(p['observed_numbers'])}, "
            f"{sql_str(p['absent_numbers_json'])});"
        )

    for q in all_questions:
        stmts.append(
            "INSERT INTO questions (id, bank_type, paper_id, chapter_code, section_code, textbook_print_page, "
            "source_number, source_label, question_type, stem, parts_json, answer, explanation, review_status, "
            "is_scorable, is_holdout, stem_table_json, sources_json) VALUES ("
            f"{sql_str(q['id'])}, {sql_str(q['bank_type'])}, {sql_str(q['paper_id'])}, {sql_str(q['chapter_code'])}, "
            f"{sql_str(q['section_code'])}, {sql_int(q['textbook_print_page'])}, {sql_int(q['source_number'])}, "
            f"{sql_str(q['source_label'])}, {sql_str(q['question_type'])}, {sql_str(q['stem'])}, "
            f"{sql_str(q['parts_json'])}, {sql_str(q['answer'])}, {sql_str(q['explanation'])}, "
            f"{sql_str(q['review_status'])}, {sql_int(q['is_scorable'])}, {sql_int(q['is_holdout'])}, "
            f"{sql_str(q['stem_table_json'])}, {sql_str(q['sources_json'])});"
        )
        stmts.append(
            "INSERT INTO search_index (entity_type, entity_id, url, title, subtitle, body) VALUES "
            f"('question', {sql_str(q['id'])}, {sql_str('/exams/questions/' + q['id'] + '/')}, "
            f"{sql_str(q['stem'][:80])}, {sql_str(q['source_label'])}, {sql_str((q['stem'] + ' ' + q['explanation'])[:1200])});"
        )

    for c in case_rows:
        stmts.append(
            "INSERT INTO cases (id, paper_id, year, term, batch, number, label, topic, parts_count, stem, answer, "
            "review_json, editions_json) VALUES ("
            f"{sql_str(c['id'])}, {sql_str(c['paper_id'])}, {sql_int(c['year'])}, {sql_str(c['term'])}, "
            f"{sql_int(c['batch'])}, {sql_int(c['number'])}, {sql_str(c['label'])}, {sql_str(c['topic'])}, "
            f"{sql_int(c['parts_count'])}, {sql_str(c['stem'])}, {sql_str(c['answer'])}, "
            f"{sql_str(c['review_json'])}, {sql_str(c['editions_json'])});"
        )
        case_subtitle = f"{c['year']}年{c['term']}半年案例分析"
        stmts.append(
            "INSERT INTO search_index (entity_type, entity_id, url, title, subtitle, body) VALUES "
            f"('case', {sql_str(c['id'])}, {sql_str('/exams/cases/' + c['id'] + '/')}, "
            f"{sql_str(c['topic'] + ' · ' + c['label'])}, {sql_str(case_subtitle)}, "
            f"{sql_str(c['stem'][:1200])});"
        )

    stmts.append(essay_insert_sql())

    for idx, t in enumerate(calc_topics, start=1):
        stmts.append(
            "INSERT INTO calculation_topics (id, sort_order, title, pages_json, recognition, formulas_json, "
            "steps_json, concept, example, pitfalls, check_json, question_ids_json) VALUES ("
            f"{sql_str(t['id'])}, {idx}, {sql_str(t['title'])}, {sql_str(json.dumps(t.get('pages', []), ensure_ascii=False))}, "
            f"{sql_str(t['recognition'])}, {sql_str(json.dumps(t.get('formulas', []), ensure_ascii=False))}, "
            f"{sql_str(json.dumps(t.get('steps', []), ensure_ascii=False))}, {sql_str(t['concept'])}, "
            f"{sql_str(t['example'])}, {sql_str(t['pitfalls'])}, "
            f"{sql_str(json.dumps(t.get('check', {}), ensure_ascii=False))}, "
            f"{sql_str(json.dumps(t.get('questions', []), ensure_ascii=False))});"
        )

    for st in sup_topics:
        stmts.append(
            "INSERT INTO supplement_topics (question_id, group_code, group_name, title, answer, review_status, "
            "basis, learning, sources_json, crosscheck_json, practice_question_id) VALUES ("
            f"{sql_str(st['question_id'])}, {sql_str(st['group_code'])}, {sql_str(st['group_name'])}, "
            f"{sql_str(st['title'])}, {sql_str(st['answer'])}, {sql_str(st['review_status'])}, "
            f"{sql_str(st['basis'])}, {sql_str(st['learning'])}, {sql_str(st['sources_json'])}, "
            f"{sql_str(st['crosscheck_json'])}, {sql_str(st['practice_question_id'])});"
        )

    for fig in figures_raw:
        qids = fig.get("questions") or ([fig["question"]] if fig.get("question") else [])
        stmts.append(
            "INSERT INTO figures (id, title, kind, paper_id, source_page, question_ids_json, data_json) VALUES ("
            f"{sql_str(fig['id'])}, {sql_str(fig['title'])}, {sql_str(fig['kind'])}, "
            f"{sql_str(fig.get('paper'))}, {sql_int(fig.get('page'))}, "
            f"{sql_str(json.dumps(qids, ensure_ascii=False))}, {sql_str(json.dumps(fig.get('data', {}), ensure_ascii=False))});"
        )

    meta = {
        "study_count": str(len(study_notes)),
        "notes_count": str(len(rewrite_notes)),
        "blog_count": str(len(blog_posts)),
        "general_count": str(len(general_questions)),
        "original_count": str(len(original_questions)),
        "textbook_ex_count": str(len(textbook_exercises)),
        "case_count": str(len(case_rows)),
        "calc_topic_count": str(len(calc_topics)),
        "supplement_count": str(len(sup_topics)),
        "figure_count": str(len(figures_raw)),
        "study_version": rel_versions["study_version"],
        "notes_version": rel_versions["notes_version"],
        "exam_bank_version": rel_versions["exam_bank_version"],
        "release_date": rel_versions["release_date"],
        "content_revision": str(int(time.time())),
    }
    for k, v in meta.items():
        stmts.append(f"INSERT INTO site_meta (key, value) VALUES ({sql_str(k)}, {sql_str(v)});")

    OUT_SQL.write_text("\n".join(stmts) + "\n", encoding="utf-8")
    print(f"Exported to {OUT_SQL} ({OUT_SQL.stat().st_size / 1024 / 1024:.2f} MB)")
    for k, v in meta.items():
        print(f"  {k}: {v}")


if __name__ == "__main__":
    main()
