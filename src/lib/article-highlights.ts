import {
  HIGHLIGHT_CONTEXT_LENGTH as contextLength,
  MAX_ARTICLE_HIGHLIGHTS,
  MAX_HIGHLIGHT_LENGTH,
  isArticleHighlight,
  isHighlightColor,
  type ArticleHighlight,
  type HighlightColor,
  type HighlightSnapshot,
} from "./article-highlight-data";

type TextSpan = { start: number; end: number };
type TextRun = TextSpan & { node: Text; offset: number };
type TextIndex = { text: string; runs: TextRun[] };
type ResolvedHighlight = TextSpan & { mark: ArticleHighlight };

const excluded = ".learning-controls, .article-media-link, [hidden], script, style";
const markSelector = "mark[data-article-highlight]";

function indexArticle(body: HTMLElement): TextIndex {
  const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT);
  const runs: TextRun[] = [];
  let text = "";
  for (let child = walker.nextNode(); child; child = walker.nextNode()) {
    const node = child as Text;
    if (node.parentElement?.closest(excluded)) continue;

    // Count the displayed text without incorporating the invisible account watermark.
    let offset = 0;
    const append = (end: number) => {
      if (offset >= end) return;
      const start = text.length;
      text += node.data.slice(offset, end);
      runs.push({ node, offset, start, end: text.length });
    };
    for (const marker of node.data.matchAll(/\u200d[\u200b\u200c]{64}\u200d/g)) {
      append(marker.index!);
      offset = marker.index! + marker[0].length;
    }
    append(node.length);
  }
  return { text, runs };
}

function selectedSpan(range: Range, index: TextIndex): TextSpan | undefined {
  let start: number | undefined;
  let end = 0;
  for (const run of index.runs) {
    if (!range.intersectsNode(run.node)) continue;
    const size = run.end - run.start;
    const from = range.startContainer === run.node ? Math.max(0, range.startOffset - run.offset) : 0;
    const to = range.endContainer === run.node ? Math.min(size, range.endOffset - run.offset) : size;
    if (from >= to) continue;
    start ??= run.start + from;
    end = run.start + to;
  }
  if (start === undefined) return;
  const selected = index.text.slice(start, end);
  return selected.trim() ? {
    start: start + selected.length - selected.trimStart().length,
    end: start + selected.trimEnd().length,
  } : undefined;
}

function anchor(text: string, span: TextSpan, color: HighlightColor): ArticleHighlight {
  return {
    color,
    start: span.start,
    quote: text.slice(span.start, span.end),
    before: text.slice(Math.max(0, span.start - contextLength), span.start),
    after: text.slice(span.end, span.end + contextLength),
  };
}

function locate(text: string, mark: ArticleHighlight): ResolvedHighlight | undefined {
  const hasContext = (start: number) =>
    text.slice(Math.max(0, start - mark.before.length), start) === mark.before
    && text.startsWith(mark.after, start + mark.quote.length);
  const span = (start: number) => ({ start, end: start + mark.quote.length, mark });
  if (text.startsWith(mark.quote, mark.start) && hasContext(mark.start)) return span(mark.start);

  const first = text.indexOf(mark.quote);
  if (first < 0) return;
  if (text.indexOf(mark.quote, first + 1) < 0) return span(first);
  let match = -1;
  for (let start = first; start >= 0; start = text.indexOf(mark.quote, start + 1)) {
    if (!hasContext(start)) continue;
    if (match >= 0) return;
    match = start;
  }
  if (match >= 0) return span(match);
}

function changeMarks(text: string, marks: ArticleHighlight[], span: TextSpan, color?: HighlightColor) {
  // Preserve any part of an existing highlight outside the edited range.
  const next = marks.flatMap((mark) => {
    const old = locate(text, mark);
    if (!old || old.start >= span.end || old.end <= span.start) return [mark];
    const pieces = [
      { start: old.start, end: span.start },
      { start: span.end, end: old.end },
    ];
    return pieces
      .filter(({ start, end }) => start < end && text.slice(start, end).trim())
      .map((piece) => anchor(text, piece, mark.color));
  });
  if (color) next.push(anchor(text, span, color));
  return next;
}

class HighlightRequestError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export class ArticleHighlights extends HTMLElement {
  private body!: HTMLElement;
  private palette!: HTMLElement;
  private status!: HTMLElement;
  private controller?: AbortController;
  private observer?: MutationObserver;
  private snapshot: HighlightSnapshot = { revision: 0, marks: [] };
  private active?: TextSpan;
  private editing?: ResolvedHighlight;
  private holdingPalette = false;
  private saving = false;
  private loading?: Promise<void>;
  private statusTimer = 0;
  private selectionFrame = 0;
  private revisionLoaded = false;
  private paintPending = false;

  private get storageKey() {
    return `rkgx:article-highlights:v1:${this.dataset.articleId}`;
  }

  connectedCallback() {
    if (this.controller) return;
    this.controller = new AbortController();
    const options = { signal: this.controller.signal };
    this.body = this.querySelector<HTMLElement>("[data-highlight-body]")!;
    this.palette = this.querySelector<HTMLElement>("[data-highlight-palette]")!;
    this.status = this.querySelector<HTMLElement>("[data-highlight-status]")!;
    const controls = this.querySelector<HTMLElement>("[data-highlight-controls]")!;
    const toggle = this.querySelector<HTMLButtonElement>("[data-highlight-toggle]")!;
    const help = this.querySelector<HTMLElement>("#article-highlight-help")!;
    controls.hidden = false;
    toggle.addEventListener("click", () => {
      help.hidden = !help.hidden;
      toggle.setAttribute("aria-expanded", String(!help.hidden));
    }, options);

    this.observer = new MutationObserver(() => this.paint());
    this.paint();
    this.refresh();

    document.addEventListener("selectionchange", () => {
      cancelAnimationFrame(this.selectionFrame);
      this.selectionFrame = requestAnimationFrame(() => this.readSelection());
    }, options);
    document.addEventListener("pointerdown", (event) => {
      if (!(event.target instanceof Element)) return;
      this.holdingPalette = this.palette.contains(event.target);
      if (this.holdingPalette) {
        // Keep the native text selection while the pointer activates a color.
        event.preventDefault();
      } else if (!event.target.closest(markSelector)) {
        this.closePalette();
      }
    }, options);
    document.addEventListener("pointercancel", () => { this.holdingPalette = false; }, options);
    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape") this.closePalette();
    }, options);

    this.body.addEventListener("click", (event) => this.openMark(event), options);
    this.palette.addEventListener("click", (event) => {
      this.holdingPalette = false;
      const button = (event.target as Element).closest<HTMLButtonElement>("button");
      if (!button) return;
      const color = button.dataset.highlightColor;
      if (button.hasAttribute("data-highlight-close")) this.closePalette();
      else if (isHighlightColor(color)) void this.save(color);
      else if (button.hasAttribute("data-highlight-remove")) void this.save();
    }, options);

    window.addEventListener("storage", (event) => {
      if (!this.dataset.accountId && (event.key === this.storageKey || event.key === null)) this.refresh();
    }, options);
    window.addEventListener("focus", () => this.refresh(), options);
    window.visualViewport?.addEventListener("resize", () => this.positionPalette(), options);
    window.visualViewport?.addEventListener("scroll", () => this.positionPalette(), options);
    window.addEventListener("pageshow", (event) => {
      if (event.persisted) this.refresh();
    }, options);
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) this.refresh();
    }, options);
  }

  disconnectedCallback() {
    this.controller?.abort();
    this.controller = undefined;
    this.observer?.disconnect();
    cancelAnimationFrame(this.selectionFrame);
    clearTimeout(this.statusTimer);
  }

  private readSelection() {
    if (this.holdingPalette || this.palette.contains(document.activeElement) || this.saving) return;
    const selection = getSelection();
    if (!selection?.rangeCount || selection.isCollapsed) {
      if (!this.editing) this.closePalette();
      return;
    }
    const range = selection.getRangeAt(0);
    if (!this.body.contains(range.startContainer) || !this.body.contains(range.endContainer)) {
      this.closePalette();
      return;
    }
    const span = selectedSpan(range, indexArticle(this.body));
    if (!span) {
      this.closePalette();
      return;
    }
    this.active = span;
    this.editing = undefined;
    this.showPalette();
  }

  private openMark(event: MouseEvent) {
    if (this.saving || getSelection()?.isCollapsed === false || !(event.target instanceof Element)) return;
    const element = event.target.closest<HTMLElement>(markSelector);
    const mark = this.snapshot.marks[Number(element?.dataset.articleHighlight)];
    const span = mark && locate(indexArticle(this.body).text, mark);
    if (!span || !element) return;
    event.preventDefault();
    this.active = span;
    this.editing = span;
    this.showPalette();
  }

  private showPalette() {
    this.positionPalette();
    this.palette.hidden = false;
    this.palette.querySelector<HTMLElement>("[data-highlight-remove]")!.hidden = !this.editing;
    for (const button of this.palette.querySelectorAll<HTMLElement>("[data-highlight-color]")) {
      button.setAttribute("aria-pressed", String(button.dataset.highlightColor === this.editing?.mark.color));
    }
  }

  private positionPalette() {
    const viewport = window.visualViewport;
    if (!viewport) return;
    this.style.setProperty("--highlight-view-center", `${viewport.offsetLeft + viewport.width / 2}px`);
    this.style.setProperty("--highlight-view-bottom", `${viewport.offsetTop + viewport.height}px`);
  }

  private closePalette() {
    this.active = undefined;
    this.editing = undefined;
    this.holdingPalette = false;
    this.palette.hidden = true;
    if (this.paintPending) this.paint();
  }

  private announce(message: string) {
    this.positionPalette();
    this.status.textContent = message;
    clearTimeout(this.statusTimer);
    this.statusTimer = window.setTimeout(() => { this.status.textContent = ""; }, 3500);
  }

  private paint() {
    this.paintPending = Boolean(this.active);
    if (this.paintPending) return;
    this.observer?.disconnect();
    const parents = new Set<Element>();
    for (const mark of this.body.querySelectorAll(markSelector)) {
      if (mark.parentElement) parents.add(mark.parentElement);
      mark.replaceWith(...mark.childNodes);
    }
    parents.forEach((parent) => parent.normalize());
    const index = indexArticle(this.body);
    const resolved = this.snapshot.marks.flatMap((mark, id) => {
      const span = locate(index.text, mark);
      return span ? [{ ...span, id }] : [];
    }).sort((a, b) => b.start - a.start);
    for (const run of index.runs.slice().reverse()) {
      let unpaintedEnd = run.end;
      for (const span of resolved) {
        const start = Math.max(run.start, span.start);
        const end = Math.min(unpaintedEnd, span.end);
        if (start >= end) continue;
        const mark = document.createElement("mark");
        mark.dataset.articleHighlight = String(span.id);
        mark.dataset.inkColor = span.mark.color;
        const text = run.node.splitText(run.offset + start - run.start);
        text.splitText(end - start);
        text.replaceWith(mark);
        mark.appendChild(text);
        unpaintedEnd = start;
      }
    }
    this.observer?.observe(this.body, { childList: true, subtree: true });
  }

  private refresh() {
    if (this.active || this.saving) return;
    if (!this.dataset.accountId) {
      this.snapshot = this.readLocal();
      this.paint();
      return;
    }
    if (this.loading) return;
    this.loading = this.request()
      .then((snapshot) => {
        if (!this.active && JSON.stringify(snapshot) !== JSON.stringify(this.snapshot)) {
          this.snapshot = snapshot;
          this.paint();
        }
        this.revisionLoaded = !this.active;
      })
      .catch((error) => {
        if (!this.revisionLoaded && this.isConnected) {
          this.announce(error instanceof HighlightRequestError ? error.message : "重点加载失败，请刷新后重试。");
        }
      })
      .finally(() => { this.loading = undefined; });
  }

  private readLocal(): HighlightSnapshot {
    try {
      const stored: unknown = JSON.parse(localStorage.getItem(this.storageKey) ?? "[]");
      return { revision: 0, marks: Array.isArray(stored) ? stored.filter(isArticleHighlight) : [] };
    } catch {
      return { revision: 0, marks: [] };
    }
  }

  private async request(method = "GET", snapshot?: HighlightSnapshot): Promise<HighlightSnapshot> {
    const response = await fetch(`/api/v1/article-highlights/${encodeURIComponent(this.dataset.articleId!)}`, {
      method,
      cache: "no-store",
      headers: {
        "X-Rkgx-Highlight-Account": this.dataset.accountId!,
        ...(snapshot ? { "Content-Type": "application/json" } : {}),
      },
      body: snapshot ? JSON.stringify(snapshot) : undefined,
    });
    const result = await response.json<Partial<HighlightSnapshot> & { message?: string }>().catch(() => null);
    if (!response.ok) throw new HighlightRequestError(response.status, result?.message ?? "同步失败，请重试。");
    const marks = snapshot?.marks ?? result?.marks;
    if (typeof result?.revision !== "number" || !Array.isArray(marks) || !marks.every(isArticleHighlight)) {
      throw new Error("Invalid highlight snapshot");
    }
    return { revision: result.revision, marks };
  }

  private async save(color?: HighlightColor) {
    if (!this.active || this.saving || (!color && !this.editing)) return;
    const target = this.active;
    const text = indexArticle(this.body).text;
    if (target.end - target.start > MAX_HIGHLIGHT_LENGTH) {
      this.announce("所选文字过长，请分段标记。");
      return;
    }
    this.saving = true;
    try {
      if (this.loading) await this.loading;
      const cloud = Boolean(this.dataset.accountId);
      let snapshot = cloud ? (this.revisionLoaded ? this.snapshot : await this.request()) : this.readLocal();
      for (let attempt = 0; ; attempt++) {
        const marks = changeMarks(text, snapshot.marks, target, color);
        if (marks.length > MAX_ARTICLE_HIGHLIGHTS) {
          this.announce(`每篇最多保存 ${MAX_ARTICLE_HIGHLIGHTS} 处重点。`);
          return;
        }
        if (!cloud) {
          localStorage.setItem(this.storageKey, JSON.stringify(marks));
          this.snapshot = { revision: 0, marks };
          break;
        }
        try {
          this.snapshot = await this.request("PUT", { revision: snapshot.revision, marks });
          this.revisionLoaded = true;
          break;
        } catch (error) {
          if (!(error instanceof HighlightRequestError) || error.status !== 409 || attempt >= 2) throw error;
          snapshot = await this.request();
        }
      }
      this.closePalette();
      getSelection()?.removeAllRanges();
      this.paint();
      this.announce(color ? (cloud ? "重点已同步" : "重点已保存") : "重点已移除");
    } catch (error) {
      this.announce(error instanceof HighlightRequestError ? error.message : "保存失败，请重试。");
    } finally {
      this.saving = false;
    }
  }
}
