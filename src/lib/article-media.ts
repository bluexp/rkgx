export { WEB_ARTICLE_PREVIEW_COUNT as ARTICLE_PREVIEW_COUNT } from "./article-routes";
export const ARTICLE_MEDIA_BUILD = "1.0.3";
export const ARTICLE_MEDIA_ROUTE = "/api/article-media/";
export const ARTICLE_ASSET_FOLDER = "/__rkgx_article_assets/";

type Reference = { after: string; title?: string; figures: string[] };
type Media = { file: string; label: string; caption: string; width: number; height: number };
type Panel = { id: string; title: string; items: (Media & { url: string })[] };
type Manifest = { links: Record<string, Reference[]>; media: Record<string, Media> };

const manifests = import.meta.glob<{ default: Manifest }>("./article-media-data.json", { eager: true });
const { links, media }: Manifest = manifests["./article-media-data.json"]?.default ?? { links: {}, media: {} };
const entities: Record<string, string> = {
  "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#x27;": "'", "&#39;": "'", "&nbsp;": " ",
};
const escapes: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" };
const escapeHtml = (value: string) => value.replace(/[&<>"]/g, (char) => escapes[char]);
const normalize = (value: string) => value.replace(/\s+/g, " ").trim();

function paragraphText(value: string) {
  return normalize(value.replace(/<[^>]*>/g, "").replace(/&(?:amp|lt|gt|quot|#x27|#39|nbsp);/g, (entity) => entities[entity]));
}

export function hasArticleMedia(articleId: string, file: string): boolean {
  return (links[articleId] ?? []).some(({ figures }) => figures.some((id) => media[id].file === file));
}

export function insertArticleMedia(html: string, articleId: string) {
  const references = links[articleId];
  const panels: Panel[] = [];
  if (!references?.length) return { html, panels };

  const paragraphs = Array.from(html.matchAll(/<p(?:\s[^>]*)?>([\s\S]*?)<\/p>/g), ([, body]) => paragraphText(body));
  const after = new Map<number, string[]>();
  references.forEach((reference, index) => {
    const prefix = normalize(reference.after);
    const positions = paragraphs.flatMap((text, position) => text.startsWith(prefix) ? [position] : []);
    if (positions.length !== 1) return;

    const items = reference.figures.map((key) => ({
      ...media[key],
      url: `${ARTICLE_MEDIA_ROUTE}${articleId}/${media[key].file}`,
    }));
    const id = `article-media-${index + 1}`;
    const title = reference.title || items[0].label;
    const originalDiagram = articleId.startsWith("notes-");
    const label = originalDiagram ? `原创图解 · ${title}` : `查看 ${title}`;
    const link = `<a class="article-media-link" href="${items[0].url}" data-article-media="${id}" aria-haspopup="dialog">
      <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="m21 15-5-5L5 21"/></svg>
      <span>${escapeHtml(label)}</span></a>`;
    const position = positions[0];
    after.set(position, [...(after.get(position) ?? []), link]);
    panels.push({ id, title, items });
  });

  let position = 0;
  return {
    panels,
    html: html.replace(/<p(?:\s[^>]*)?>[\s\S]*?<\/p>/g, (paragraph) => {
      const entries = after.get(position++);
      return entries ? `${paragraph}<div class="article-media-links">${entries.join("")}</div>` : paragraph;
    }),
  };
}
