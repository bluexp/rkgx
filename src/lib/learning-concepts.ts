import source from "./learning-concept-data.json";
import { escapeHtml } from "./security";

type Definition = [name: string, text: string, page: number, chapter: number];
const definitions = source.definitions as unknown as Record<string, Definition>;
const forms: Record<string, string | null> = source.forms;
const answerScopes: Record<string, string[]> = source.answers;
const asciiWord = /[A-Za-z0-9_]/;
const chinese = /[\u3400-\u9fff]/;
const shortChinese = /^[\u3400-\u9fff]{1,2}$/;
const shortAbbreviation = /^[a-z0-9]{1,2}$/;
const terms = new RegExp(Object.keys(forms).sort((a, b) => b.length - a.length)
  .map(key => key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|"), "g");
const entities: Record<string, string> = {
  "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#x27;": "'", "&#39;": "'",
};

function normalize(value: string) {
  let text = "";
  const offsets: number[] = [];
  const units = /[ \t\u3000\u00a0]+|[\s\S]/gu;
  for (let unit; (unit = units.exec(value));) {
    const raw = unit[0];
    // Skip watermark characters when matching, keeping them in the rendered passage.
    if (/^[\u200b\u200c\u200d]$/.test(raw)) continue;
    let normalized = raw.normalize("NFKC").toLowerCase();
    if (/^[ \t\u3000\u00a0]/.test(raw)) {
      const previous = (value[unit.index - 1] || "").normalize("NFKC");
      const next = (value[units.lastIndex] || "").normalize("NFKC");
      if (!asciiWord.test(previous) || !asciiWord.test(next)) continue;
      if (/\d/.test(next) && /(?:gb(?:\/[tz])?|iso(?:\/iec)?)$/.test(text.slice(-8))) continue;
      normalized = " ";
    }
    text += normalized;
    for (let index = 0; index < normalized.length; index += 1) offsets.push(unit.index);
  }
  return { text, offsets };
}

function annotate(value: string, scope: Set<string> | number, seen?: Set<string>): string {
  const { text, offsets } = normalize(value);
  let html = "";
  let cursor = 0;
  terms.lastIndex = 0;
  for (let match; (match = terms.exec(text));) {
    const key = match[0];
    const left = match.index;
    const right = left + key.length;
    const start = offsets[left];
    if ((left && offsets[left - 1] === start) || offsets[right] === offsets[right - 1]) continue;
    const end = offsets[right - 1] + String.fromCodePoint(value.codePointAt(offsets[right - 1])!).length;
    const before = value[start - 1] || "";
    const following = value.slice(end);
    if ((asciiWord.test(key[0]) && asciiWord.test(before.normalize("NFKC")))
        || (asciiWord.test(key[key.length - 1]) && asciiWord.test((following[0] || "").normalize("NFKC")))) continue;
    if ((key === "工作包" && text[right] === "括") || (key === "关系型数据库" && text[left - 1] === "非")) continue;
    const id = forms[key];
    if (!id || seen?.has(id)) continue;
    const [name, definition, page, chapter] = definitions[id];
    if (typeof scope !== "number") {
      if (!scope.has(id)) continue;
    } else if (shortChinese.test(key)) {
      if (chapter !== scope || (chinese.test(before) && !/[的与和及为将用]/.test(before))) continue;
      if (chinese.test(following[0] || "") && !/^(?:是|指|为|等|包括|用于|表示|衡量)/.test(following)) continue;
    }
    const surface = value.slice(start, end);
    if (shortAbbreviation.test(key) && surface.normalize("NFKC") !== key.toUpperCase()) continue;
    html += escapeHtml(value.slice(cursor, start));
    html += `<button type="button" class="learning-term" data-learning-id="${id}" data-learning-name="${escapeHtml(name)}" data-learning-definition="${escapeHtml(definition)}" data-learning-page="${page}">${escapeHtml(surface)}</button>`;
    seen?.add(id);
    cursor = end;
  }
  return html + escapeHtml(value.slice(cursor));
}

export function annotateLearningAnswer(value: string, questionId: string): string {
  if (!Object.prototype.hasOwnProperty.call(answerScopes, questionId)) return "";
  const html = annotate(value, new Set(answerScopes[questionId]));
  return html.includes(' class="learning-term"') ? html : "";
}

export function annotateLearningArticle(html: string, chapter: string): string {
  const scope = Number(chapter);
  if (!scope) return html;
  const seen = new Set<string>();
  return html.replace(/(<p(?:\s[^>]*)?>)([^\n]*?)<\/p>/g, (paragraph, opening: string, body: string) => {
    // Article export emits plain text and optional bold runs. Keep other markup as supplied.
    if (!/^(?:<strong>[^<]*<\/strong>|[^<])*$/.test(body)) return paragraph;
    const annotated = body.replace(/<strong>([^<]*)<\/strong>|[^<]+/g, (segment, strong: string | undefined) => {
      const text = (strong ?? segment).replace(/&(?:amp|lt|gt|quot|#x27|#39);/g, entity => entities[entity]);
      const marked = annotate(text, scope, seen);
      if (!marked.includes(' class="learning-term"')) return segment;
      return strong === undefined ? marked : `<strong>${marked}</strong>`;
    });
    return `${opening}${annotated}</p>`;
  });
}
