const panelSelector = '[data-dialog-drag], dialog[open], .modal-backdrop > .modal-box';
const handleSelector = [
  '[data-dialog-drag-handle]',
  'dialog > header',
  'dialog > .article-media-header',
  '.modal-box .search-input-row',
  '.modal-box :is(h2, h3):first-of-type',
].join(', ');
const interactiveSelector = 'a, button, input, select, textarea, label, summary, [contenteditable], [role="button"]';

interface Position {
  x: number;
  y: number;
}

const origin: Position = { x: 0, y: 0 };
const positions = new WeakMap<HTMLElement, Position>();

export function resetDialogDrag(panel: HTMLElement) {
  positions.delete(panel);
  panel.removeAttribute('data-dialog-drag-positioned');
  panel.style.removeProperty('--dialog-drag-x');
  panel.style.removeProperty('--dialog-drag-y');
}

function moveWithinViewport(panel: HTMLElement, next: Position) {
  const previous = positions.get(panel) ?? origin;
  const bounds = panel.getBoundingClientRect();
  const viewport = window.visualViewport;
  const edge = 8;
  const left = viewport?.offsetLeft ?? 0;
  const top = viewport?.offsetTop ?? 0;
  const right = left + (viewport?.width ?? document.documentElement.clientWidth);
  const bottom = top + (viewport?.height ?? document.documentElement.clientHeight);

  const minX = left + edge - bounds.left + previous.x;
  const minY = top + edge - bounds.top + previous.y;
  const maxX = right - edge - bounds.right + previous.x;
  const maxY = bottom - edge - bounds.bottom + previous.y;
  const position = {
    x: Math.max(minX, Math.min(next.x, maxX)),
    y: Math.max(minY, Math.min(next.y, maxY)),
  };

  positions.set(panel, position);
  panel.style.setProperty('--dialog-drag-x', `${position.x}px`);
  panel.style.setProperty('--dialog-drag-y', `${position.y}px`);
  panel.setAttribute('data-dialog-drag-positioned', '');
}

export function installDialogDrag() {
  let active: { panel: HTMLElement; pointerId: number; start: Position; offset: Position; moved: boolean } | undefined;
  let suppressClick = false;

  document.addEventListener('pointerdown', (event) => {
    if (active || !event.isPrimary || event.button !== 0 || !(event.target instanceof Element)) return;
    suppressClick = false;
    const target = event.target;
    const handle = target.closest<HTMLElement>(handleSelector);
    const panel = handle?.closest<HTMLElement>(panelSelector);
    if (!panel || !handle || target.closest(interactiveSelector)) return;

    active = {
      panel,
      pointerId: event.pointerId,
      start: { x: event.clientX, y: event.clientY },
      offset: positions.get(panel) ?? origin,
      moved: false,
    };
    handle.setPointerCapture(event.pointerId);
    event.preventDefault();
  });

  document.addEventListener('pointermove', (event) => {
    if (!active || event.pointerId !== active.pointerId) return;
    const dx = event.clientX - active.start.x;
    const dy = event.clientY - active.start.y;
    if (!active.moved && Math.hypot(dx, dy) < 4) return;
    active.moved = true;
    moveWithinViewport(active.panel, { x: active.offset.x + dx, y: active.offset.y + dy });
  });

  const endDrag = (event: PointerEvent) => {
    if (event.pointerId !== active?.pointerId) return;
    suppressClick = active.moved;
    active = undefined;
  };
  document.addEventListener('pointerup', endDrag);
  document.addEventListener('pointercancel', endDrag);
  document.addEventListener('lostpointercapture', endDrag);
  document.addEventListener('click', (event) => {
    if (!suppressClick || event.detail === 0) return;
    suppressClick = false;
    event.preventDefault();
    event.stopPropagation();
  }, true);
  document.addEventListener('close', (event) => {
    if (!(event.target instanceof HTMLDialogElement)) return;
    if (event.target === active?.panel) active = undefined;
    resetDialogDrag(event.target);
  }, true);

  const clampDialogs = () => {
    for (const panel of document.querySelectorAll<HTMLElement>('[data-dialog-drag-positioned]')) {
      const position = positions.get(panel);
      if (position && panel.getClientRects().length) moveWithinViewport(panel, position);
    }
  };
  window.addEventListener('resize', clampDialogs);
  window.visualViewport?.addEventListener('resize', clampDialogs);
  window.visualViewport?.addEventListener('scroll', clampDialogs);
}
