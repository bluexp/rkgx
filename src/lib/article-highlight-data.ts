export const HIGHLIGHT_COLORS = {
  yellow: "黄色",
  green: "绿色",
  blue: "蓝色",
  pink: "粉色",
} as const;

export const MAX_HIGHLIGHT_LENGTH = 3000;
export const MAX_ARTICLE_HIGHLIGHTS = 100;
export const HIGHLIGHT_CONTEXT_LENGTH = 24;

export type HighlightColor = keyof typeof HIGHLIGHT_COLORS;

export type ArticleHighlight = {
  color: HighlightColor;
  start: number;
  quote: string;
  before: string;
  after: string;
};

export type HighlightSnapshot = { revision: number; marks: ArticleHighlight[] };

export function isHighlightColor(value: unknown): value is HighlightColor {
  return typeof value === "string" && Object.hasOwn(HIGHLIGHT_COLORS, value);
}

export function isArticleHighlight(value: unknown): value is ArticleHighlight {
  if (!value || typeof value !== "object") return false;
  const { color, start, quote, before, after } = value as Partial<ArticleHighlight>;
  return isHighlightColor(color)
    && typeof start === "number" && Number.isSafeInteger(start) && start >= 0
    && typeof quote === "string" && quote.length <= MAX_HIGHLIGHT_LENGTH && Boolean(quote.trim())
    && typeof before === "string" && before.length <= HIGHLIGHT_CONTEXT_LENGTH
    && typeof after === "string" && after.length <= HIGHLIGHT_CONTEXT_LENGTH;
}
