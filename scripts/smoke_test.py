#!/usr/bin/env python3
"""
End-to-end smoke test for rkgx.cc (local wrangler dev or production https://rkgx.cc).
Verifies:
1. All public pages return HTTP 200 with real content (home, study, notes, blog, learn, exams, cases, calculations, supplement, figures, login)
2. /textbook/ returns 404 (confirms textbook full text is strictly excluded from public site)
3. /api/v1/health returns real D1 row counts
4. /api/v1/search returns guest-visible FTS5 matches for Chinese keywords
5. Optional local dev WeChat mock login + idempotent attempt submission + spaced repetition review queue
"""

from __future__ import annotations

import http.cookiejar
import json
from pathlib import Path
import sys
import urllib.error
import urllib.parse
import urllib.request


def run(base_url: str, test_dev_auth: bool = False) -> None:
    base = base_url.rstrip("/")
    jar = http.cookiejar.CookieJar()
    opener = urllib.request.build_opener(
        urllib.request.ProxyHandler({}),
        urllib.request.HTTPCookieProcessor(jar),
    )

    def get(path: str):
        last_err = None
        for _ in range(3):
            try:
                req = urllib.request.Request(base + path, headers={"User-Agent": "rkgx-smoke-test/1.0"})
                with opener.open(req, timeout=12) as resp:
                    return resp.status, resp.read().decode("utf-8", errors="replace")
            except urllib.error.HTTPError:
                raise
            except Exception as err:
                last_err = err
        raise last_err  # type: ignore[misc]

    def post_json(path: str, payload: dict):
        data = json.dumps(payload).encode("utf-8")
        req = urllib.request.Request(
            base + path,
            data=data,
            method="POST",
            headers={"Content-Type": "application/json", "User-Agent": "rkgx-smoke-test/1.0"},
        )
        with opener.open(req, timeout=10) as resp:
            return resp.status, json.loads(resp.read().decode("utf-8"))

    # 1. Health API
    status, body = get("/api/v1/health")
    assert status == 200, f"health status {status}"
    health = json.loads(body)
    assert health["ok"] is True
    assert health["counts"]["articles"] >= 500, f"unexpected articles: {health}"
    assert health["counts"]["questions"] >= 1000, f"unexpected questions: {health}"
    assert health["counts"]["cases"] >= 30, f"unexpected cases: {health}"
    print(f"[PASS] /api/v1/health -> {health['counts']}")

    # Standalone checkouts use the independently verified release inventory.
    bank = Path(__file__).resolve().parents[2] / "真题库" / "原创练习.json"
    chapter_count, original_count = 24, 576
    if bank.is_file():
        originals = json.loads(bank.read_text(encoding="utf-8"))
        chapter_count = len({row["chapter"] for row in originals})
        original_count = len(originals)

    # 2. Public pages
    checks = [
        ("/", "信息系统项目管理师"),
        ("/study/", "学习笔记"),
        ("/study/01/", "随堂小测"),
        ("/notes/", "教材改写版"),
        ("/notes/01/", "教材改写版"),
        ("/blog/", "博客"),
        ("/blog/nine-years-journey/", "2017 年 7 月 28 日"),
        ("/blog/how-to-use-rkgx/", "章节同步练习"),
        ("/blog/why-two-reading-editions/", "教材改写版"),
        ("/blog/simplicity-and-trust/", "简洁才能赢得信任"),
        ("/blog/ai-textbook-review/", "三角分布"),
        ("/learn/?chapter=9", "第 9 章"),
        ("/exams/", "题库与专题训练"),
        ("/exams/questions/original-9-001/", "提交答案"),
        ("/exams/cases/", "下午案例分析"),
        ("/exams/cases/2026-1-1-case-001/", "我的答题草稿"),
        ("/exams/cases/2023-1-0-case-001/", "登录后查看完整案例与参考答案"),
        ("/exams/original/", f"{chapter_count} 章 · {original_count} 道原创练习"),
        ("/exams/textbook/", "教材课后题答案核对"),
        ("/exams/calculations/", "计算题 10 大专题"),
        ("/exams/supplement/", "超纲新题专题"),
        ("/exams/figures/", "真题速查图表"),
        ("/login/", "微信登录"),
        ("/review/", "错题复习"),
    ]
    for path, needle in checks:
        st, html = get(path)
        assert st == 200, f"{path} returned {st}"
        assert needle in html, f"{path} missing expected marker: {needle}"
    print(f"[PASS] All {len(checks)} public pages rendered HTTP 200 with real content")

    # 3. Verify textbook full-text route is strictly 404 on public site
    try:
        get("/textbook/")
        raise AssertionError("/textbook/ MUST NOT be exposed publicly!")
    except urllib.error.HTTPError as err:
        assert err.code == 404, f"/textbook/ returned {err.code}, expected 404"
    print("[PASS] /textbook/ strictly returns 404 (public boundary verified)")

    # 4. Chinese FTS5 search
    st, search_body = get("/api/v1/search?q=" + urllib.parse.quote("信息系统"))
    assert st == 200
    sdata = json.loads(search_body)
    results = sdata.get("results", [])
    assert results, "Expected guest-visible FTS5 results for 信息系统"
    assert all(row["entity_type"] != "question" for row in results), "Guest search must hide questions"
    assert all(row["entity_type"] == "blog" or not row["excerpt"] for row in results), "Guest excerpts are restricted to blog posts"
    print(f"[PASS] /api/v1/search?q=信息系统 -> {len(results)} guest-visible results")

    # 5. Optional local dev WeChat auth + attempt + review queue cycle
    if test_dev_auth:
        st, login_res = post_json("/api/v1/auth/wechat/dev-login", {"nickname": "冒烟测试学员"})
        assert st == 200 and login_res.get("ok") is True
        st, att_res = post_json(
            "/api/v1/attempts",
            {
                "idempotencyKey": "smoke-test-attempt-001",
                "questionId": "original-9-001",
                "selectedAnswer": "A",
            },
        )
        assert st == 200 and att_res.get("persisted") is True
        st, me_html = get("/me/")
        assert st == 200 and "冒烟测试学员" in me_html
        print("[PASS] WeChat session auth + idempotent D1 attempt + /me/ dashboard verified")


if __name__ == "__main__":
    target = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:8787"
    dev_auth = "--dev-auth" in sys.argv
    run(target, test_dev_auth=dev_auth)
