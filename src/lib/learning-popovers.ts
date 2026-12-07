export {};

const preferenceKey = "rkgx_learning_concepts_enabled";
const blockSelector = "[data-learning-content]";
let enabled = true;
try { enabled = localStorage.getItem(preferenceKey) !== "off"; } catch {}

interface Block {
  pairs: { term: HTMLButtonElement; plain: HTMLSpanElement }[];
  control: HTMLButtonElement;
}

const blocks = new Map<HTMLElement, Block>();
const popup = document.createElement("aside");
popup.className = "learning-popover";
popup.id = "learning-concept-popover";
popup.setAttribute("role", "tooltip");
popup.hidden = true;
const heading = document.createElement("strong");
const definition = document.createElement("p");
const source = document.createElement("p");
source.className = "learning-popover-source";
popup.appendChild(heading);
popup.appendChild(definition);
popup.appendChild(source);
document.body.appendChild(popup);

let active: HTMLButtonElement | null = null;
let pinned = false;
let timer: number | undefined;

function close() {
  clearTimeout(timer);
  active?.removeAttribute("aria-describedby");
  active = null;
  pinned = false;
  popup.hidden = true;
}

function position() {
  if (!active?.getClientRects().length) {
    close();
    return;
  }
  const box = active.getBoundingClientRect();
  if (box.bottom < 0 || box.top > innerHeight) {
    close();
    return;
  }
  const left = Math.max(8, Math.min(box.left, document.documentElement.clientWidth - popup.offsetWidth - 8));
  const below = box.bottom + 8;
  const top = below + popup.offsetHeight <= innerHeight - 8 ? below : Math.max(8, box.top - popup.offsetHeight - 8);
  popup.style.left = `${left}px`;
  popup.style.top = `${top}px`;
}

function open(term: HTMLButtonElement) {
  if (!enabled) return;
  if (active !== term) close();
  clearTimeout(timer);
  active = term;
  heading.textContent = term.dataset.learningName || "";
  definition.textContent = term.dataset.learningDefinition || "";
  source.textContent = `《信息系统项目管理师教程（第4版）》 · 印刷第 ${term.dataset.learningPage} 页`;
  term.setAttribute("aria-describedby", popup.id);
  popup.hidden = false;
  position();
}

function deferClose() {
  clearTimeout(timer);
  if (!pinned && document.activeElement !== active) timer = window.setTimeout(close, 170);
}

function applyBlock(block: Block) {
  block.control.setAttribute("aria-checked", String(enabled));
  for (const { term, plain } of block.pairs) {
    if (enabled) plain.replaceWith(term);
    else term.replaceWith(plain);
  }
}

function applyPreference(value: boolean) {
  enabled = value;
  if (!enabled) close();
  for (const [region, block] of blocks) {
    if (region.isConnected) applyBlock(block);
    else blocks.delete(region);
  }
}

function initialize(region: HTMLElement) {
  if (blocks.has(region)) return;
  const terms = [...region.querySelectorAll<HTMLButtonElement>("button.learning-term")];
  if (!terms.length) return;
  const control = document.createElement("button");
  control.type = "button";
  control.className = "learning-switch";
  control.setAttribute("role", "switch");
  control.textContent = "概念释义";
  const row = document.createElement("div");
  row.className = "learning-controls";
  row.appendChild(control);
  region.insertBefore(row, region.firstChild);
  const pairs = terms.map(term => {
    term.addEventListener("pointerenter", event => { if (event.pointerType !== "touch") open(term); });
    term.addEventListener("focus", () => open(term));
    term.addEventListener("pointerleave", deferClose);
    term.addEventListener("blur", deferClose);
    term.addEventListener("click", (event) => {
      if (event.target instanceof Element && event.target.closest("mark[data-article-highlight]")) {
        close();
        return;
      }
      if (pinned && active === term) close();
      else {
        open(term);
        pinned = active === term;
      }
    });
    // Keep the term replaceable when its text is split by article highlights.
    const plain = document.createElement("span");
    plain.textContent = term.textContent;
    return { term, plain };
  });
  const block = { control, pairs };
  blocks.set(region, block);
  applyBlock(block);
  region.dataset.learningReady = "";
  control.addEventListener("click", () => {
    applyPreference(!enabled);
    try { localStorage.setItem(preferenceKey, enabled ? "on" : "off"); } catch {}
  });
}

document.querySelectorAll<HTMLElement>(blockSelector).forEach(initialize);
new MutationObserver(records => {
  for (const [region] of blocks) {
    if (!region.isConnected) blocks.delete(region);
  }
  if (active && !active.isConnected) close();
  for (const record of records) {
    for (const node of record.addedNodes) {
      if (!(node instanceof HTMLElement)) continue;
      if (node.matches(blockSelector)) initialize(node);
      node.querySelectorAll<HTMLElement>(blockSelector).forEach(initialize);
    }
  }
}).observe(document.body, { childList: true, subtree: true });

popup.addEventListener("pointerenter", () => clearTimeout(timer));
popup.addEventListener("pointerleave", deferClose);
document.addEventListener("pointerdown", event => {
  if (active && event.target instanceof Node && !active.contains(event.target) && !popup.contains(event.target)) close();
});
document.addEventListener("keydown", event => { if (event.key === "Escape") close(); });
window.addEventListener("resize", () => { if (active) position(); });
window.addEventListener("scroll", () => { if (active) position(); }, { passive: true });
window.addEventListener("storage", event => {
  if (event.key === preferenceKey || event.key === null) applyPreference(event.newValue !== "off");
});
