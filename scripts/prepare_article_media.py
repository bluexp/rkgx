"""Stage the approved note crops and original diagrams for the website build."""

import argparse
import hashlib
import json
import math
import re
import shutil
import sys
import unicodedata
from html import escape, unescape
from pathlib import Path

from export_content import export_notes

APP = Path(__file__).resolve().parents[1]
SYNC = APP.parent / "公众号同步站"
ASSETS = APP / "public" / "__rkgx_article_assets"
MANIFEST = APP / "src/lib/article-media-data.json"

WIDTH = 640
SURFACE = "#faf9f5"
INK = "#222922"
SECONDARY = "#464f47"
RULE = "#c9d1c9"
GREEN = "#115e3c"
TINT = "#eef4ee"


def text_width(text):
    return sum(2 if unicodedata.east_asian_width(char) in "WF" else 1 for char in text)


def wrap(text, units):
    lines, line = [], ""
    for char in text:
        if line and text_width(line + char) > units:
            lines.append(line.rstrip())
            line = ""
        line = line + char if line or not char.isspace() else line
    return lines + [line]


def caption_text(x, y, label, font=23, color=INK, bold=False):
    return (f'<text x="{x:g}" y="{y:g}" text-anchor="middle" fill="{color}" font-size="{font}" '
            f'font-weight="{600 if bold else 400}">{escape(label)}</text>')


def rect(x, y, width, height, fill, stroke=RULE):
    return (f'<rect x="{x:g}" y="{y:g}" width="{width:g}" height="{height:g}" '
            f'rx="7" fill="{fill}" stroke="{stroke}"/>')


def arrow(x1, y1, x2, y2, strong=False, pointed=True):
    color = GREEN if strong else SECONDARY
    marker = f' marker-end="url(#{"emphasis" if strong else "arrow"})"' if pointed else ""
    return (f'<path d="M {x1:g} {y1:g} L {x2:g} {y2:g}" fill="none" '
            f'stroke="{color}" stroke-width="{2.8 if strong else 1.8}"{marker}/>')


def flow_art(nodes):
    gap = 26
    width = (WIDTH - 32 - (len(nodes) - 1) * gap) / len(nodes)
    details = [wrap(detail, int((width - 12) / 9.5)) for _, detail in nodes]
    height = 83 + max(map(len, details)) * 25
    parts = []
    for index, ((label, _), lines) in enumerate(zip(nodes, details)):
        x = 16 + index * (width + gap)
        last = index == len(nodes) - 1
        parts.append(rect(x, 18, width, height - 36, TINT if last else SURFACE))
        parts.append(caption_text(x + width / 2, 52, label, 22, GREEN, True))
        parts.extend(caption_text(x + width / 2, 83 + row * 25, line, 19, SECONDARY)
                     for row, line in enumerate(lines))
        if not last:
            parts.append(arrow(x + width + 3, height / 2, x + width + gap - 5, height / 2))
    return height, parts


def table_art(columns, rows):
    all_rows = [columns, *rows]
    sizes = [min(29, max(5, max(text_width(cell) for cell in col))) for col in zip(*all_rows)]
    widths = [(WIDTH - 32) * size / sum(sizes) for size in sizes]
    parts = []
    y = 12
    for index, row in enumerate(all_rows):
        cells = [wrap(cell, max(4, int((width - 12) / 10))) for width, cell in zip(widths, row)]
        height = 24 + 25 * max(map(len, cells))
        if not index:
            parts.append(rect(16, y, WIDTH - 32, height, TINT, TINT))
        x = 16
        for width, cell in zip(widths, cells):
            top = y + (height - 25 * len(cell)) / 2 + 20
            parts.extend(caption_text(x + width / 2, top + i * 25, line,
                                      20, GREEN if not index else INK, not index)
                         for i, line in enumerate(cell))
            x += width
        y += height
        parts.append(f'<path d="M 16 {y} H {WIDTH - 16}" stroke="{RULE}"/>')
    return y + 13, parts


def graph_art(payload):
    height, nodes, edges = payload
    boxes = {}
    content = []
    for key, (x, y, label, *detail) in nodes.items():
        max_width = min(200, 2 * min(x, WIDTH - x) - 12)
        width = min(max_width, max(116, text_width(label) * 11 + 20,
                                   max((text_width(s) * 9 + 20 for s in detail), default=0)))
        labels = wrap(label, int((width - 14) / 11))
        lines = [line for s in detail for line in wrap(s, int((width - 14) / 9))]
        box_height = 16 + 26 * len(labels) + 23 * len(lines) + (6 if lines else 0)
        boxes[key] = (x, y, width, box_height)
        assert y - box_height / 2 >= 0 and y + box_height / 2 <= height, (key, boxes[key])
        content.append(rect(x - width / 2, y - box_height / 2, width, box_height, TINT if lines else SURFACE))
        top = y - box_height / 2 + 27
        content.extend(caption_text(x, top + row * 26, line, 22, GREEN, True)
                       for row, line in enumerate(labels))
        content.extend(caption_text(x, top + len(labels) * 26 + row * 23, line, 18, SECONDARY)
                       for row, line in enumerate(lines))

    connectors = []
    for source, target, *options in edges:
        x1, y1, w1, h1 = boxes[source]
        x2, y2, w2, h2 = boxes[target]
        dx, dy = x2 - x1, y2 - y1
        distance = math.hypot(dx, dy)
        start = 1 / max(abs(dx) / (w1 / 2), abs(dy) / (h1 / 2)) + 3 / distance
        end = 1 / max(abs(dx) / (w2 / 2), abs(dy) / (h2 / 2)) + 5 / distance
        label = options[0] if options else ""
        strong = bool(options and len(options) > 1 and options[1])
        p1 = (x1 + dx * start, y1 + dy * start)
        p2 = (x2 - dx * end, y2 - dy * end)
        connectors.append(arrow(*p1, *p2, strong))
        if label:
            lx, ly = ((p1[0] + p2[0]) / 2, (p1[1] + p2[1]) / 2)
            lx += 44 if abs(dx) < 40 and lx < WIDTH / 2 else -44 if abs(dx) < 40 else 0
            ly += 7 if abs(dx) < 40 else -17
            connectors.append(caption_text(lx, ly, label, 20, GREEN if strong else INK, strong))
    return height, connectors + content


def timeline_art(payload):
    duration, points, ranges = payload

    def position(day):
        return 82 + (WIDTH - 164) * day / duration

    parts = [arrow(43, 91, WIDTH - 44, 91)]
    for day, label, value in points:
        x = position(day)
        parts.append(f'<circle cx="{x:g}" cy="91" r="5" fill="{GREEN}"/>')
        parts.append(caption_text(x, 60, label, 24, GREEN, True))
        parts.append(caption_text(x, 125, value, 22))
    for i, (start, end, label) in enumerate(ranges):
        y = 177 + i * 53
        x1, x2 = position(start), position(end)
        parts.append(arrow(x1, y, x2, y, i == 0))
        parts.append(caption_text((x1 + x2) / 2, y - 11, label, 20, GREEN if i == 0 else INK, True))
    return 153 + len(ranges) * 53, parts


def draw(title, description, kind, payload):
    if kind == "flow":
        height, parts = flow_art(payload)
    elif kind == "table":
        height, parts = table_art(*payload)
    elif kind == "graph":
        height, parts = graph_art(payload)
    else:
        assert kind == "timeline", kind
        height, parts = timeline_art(payload)
    markers = "".join(
        f'<marker id="{name}" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" '
        f'orient="auto-start-reverse"><path d="M 0 1 L 9 5 L 0 9" fill="none" stroke="{color}" '
        'stroke-width="1.6" stroke-linejoin="round"/></marker>'
        for name, color in (("arrow", SECONDARY), ("emphasis", GREEN))
    )
    return (f'<svg xmlns="http://www.w3.org/2000/svg" width="{WIDTH}" height="{height}" '
            f'viewBox="0 0 {WIDTH} {height}" role="img" aria-labelledby="title desc" '
            'font-family="system-ui, PingFang SC, Microsoft YaHei, sans-serif">'
            f'<title id="title">{escape(title)}</title><desc id="desc">{escape(description)}</desc>'
            f'<defs>{markers}</defs><rect width="100%" height="100%" fill="{SURFACE}"/>'
            + "".join(parts) + "</svg>").encode(), height


def digest(data):
    return hashlib.sha256(data).hexdigest()[:16]


def normalized(text):
    return re.sub(r"\s+", " ", text).strip()


def paragraphs(html):
    return [normalized(unescape(re.sub(r"<[^>]*>", "", p)))
            for p in re.findall(r"<p(?:\s[^>]*)?>(.*?)</p>", html, re.S)]


def validate_anchors(articles, links):
    bodies = {article["id"]: paragraphs(article["body_html"]) for article in articles}
    for article_id, groups in links.items():
        for group in groups:
            prefix = normalized(group["after"])
            hits = [p for p in bodies[article_id] if p.startswith(prefix)]
            if len(hits) != 1:
                raise ValueError(f"{article_id} anchor matched {len(hits)} paragraphs: {prefix}")


def ensure_manifest():
    if not MANIFEST.exists():
        MANIFEST.write_text('{"links":{},"media":{}}\n', encoding="utf-8")


def main():
    if not SYNC.is_dir():
        ensure_manifest()
        print("No local article media source directory. Using any existing generated assets.")
        return

    sys.path.insert(0, str(SYNC))
    from rewrite_diagrams import DIAGRAMS

    media = SYNC / "textbook-media"
    original = json.loads((media / "manifest.json").read_text())["pages"]
    items = {item["id"]: (int(reader), item) for reader, entries in original.items() for item in entries}
    links = json.loads((SYNC / "study-figures.json").read_text())
    index = {}
    files = {}
    for groups in links.values():
        for group in groups:
            for key in group["figures"]:
                if key in index:
                    continue
                reader, item = items[key]
                assert 16 <= reader <= 749, f"Non-body asset in publication: {key}"
                data = (media / f"{key}.webp").read_bytes()
                assert data[:4] == b"RIFF" and data[8:12] == b"WEBP" and digest(data) == item["digest"], key
                filename = f"{key}-{item['digest']}.webp"
                index[key] = {"file": filename, "label": item["label"], "caption": f"教材印刷第 {reader - 15} 页",
                              "width": item["width"], "height": item["height"]}
                files[filename] = data
    assert (len(links), sum(map(len, links.values())), len(index)) == (105, 262, 376)
    for number, (after, title, caption, kind, payload) in DIAGRAMS.items():
        article_id = f"notes-{number:03}"
        data, height = draw(title, caption, kind, payload)
        filename = f"{article_id}-{digest(data)}.svg"
        index[article_id] = {"file": filename, "label": title, "caption": caption, "width": WIDTH, "height": height}
        links[article_id] = [{"after": after, "title": title, "figures": [article_id]}]
        files[filename] = data
    validate_anchors(export_notes("study") + export_notes("notes"), links)
    staged = ASSETS.with_name(f"{ASSETS.name}.staged")
    shutil.rmtree(staged, ignore_errors=True)
    staged.mkdir()
    for filename, data in files.items():
        (staged / filename).write_bytes(data)
    shutil.rmtree(ASSETS, ignore_errors=True)
    staged.replace(ASSETS)
    MANIFEST.write_text(json.dumps({"links": links, "media": index}, ensure_ascii=False, separators=(",", ":")) + "\n")
    print(f"Prepared 262 study links to 376 original crops and {len(DIAGRAMS)} rewritten-note diagrams.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--ensure-manifest", action="store_true")
    if parser.parse_args().ensure_manifest:
        ensure_manifest()
    else:
        main()
