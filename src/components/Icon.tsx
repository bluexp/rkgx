export type LucideName =
  | "coins"
  | "sparkles"
  | "trophy"
  | "gift"
  | "mail"
  | "flame"
  | "lock"
  | "edit"
  | "highlighter"
  | "key"
  | "star"
  | "book-open"
  | "clipboard-check"
  | "history"
  | "user"
  | "users"
  | "sun"
  | "type"
  | "minus"
  | "plus"
  | "x"
  | "check"
  | "chevron-right"
  | "chevron-up"
  | "chevron-down";

const PATHS: Record<LucideName, { fill?: string; stroke: string }> = {
  coins: {
    fill: '<circle cx="8" cy="8" r="6" fill="currentColor" fill-opacity="0.16" stroke="none"/>',
    stroke:
      '<circle cx="8" cy="8" r="6"/><path d="M18.09 10.37A6 6 0 1 1 10.34 18"/><path d="M7 6h1v4"/><path d="m16.71 13.88.7.71-2.82 2.82"/>',
  },
  sparkles: {
    fill: '<path d="M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L14.063 8.5A2 2 0 0 0 15.5 9.937l6.135 1.581a.5.5 0 0 1 0 .964L15.5 14.063a2 2 0 0 0-1.437 1.437l-1.582 6.135a.5.5 0 0 1-.963 0z" fill="currentColor" fill-opacity="0.16" stroke="none"/>',
    stroke:
      '<path d="M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L14.063 8.5A2 2 0 0 0 15.5 9.937l6.135 1.581a.5.5 0 0 1 0 .964L15.5 14.063a2 2 0 0 0-1.437 1.437l-1.582 6.135a.5.5 0 0 1-.963 0z"/><path d="M20 3v4"/><path d="M22 5h-4"/>',
  },
  trophy: {
    fill: '<path d="M18 2H6v7a6 6 0 0 0 12 0V2Z" fill="currentColor" fill-opacity="0.16" stroke="none"/>',
    stroke:
      '<path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6"/><path d="M18 9h1.5a2.5 2.5 0 0 0 0-5H18"/><path d="M4 22h16"/><path d="M10 14.66V17c0 .55-.47.98-.97 1.21C7.85 18.75 7 20.24 7 22"/><path d="M14 14.66V17c0 .55.47.98.97 1.21C16.15 18.75 17 20.24 17 22"/><path d="M18 2H6v7a6 6 0 0 0 12 0V2Z"/>',
  },
  gift: {
    fill: '<rect x="5" y="12" width="14" height="9" rx="1.5" fill="currentColor" fill-opacity="0.16" stroke="none"/>',
    stroke:
      '<rect x="3" y="8" width="18" height="4" rx="1"/><path d="M12 8v13"/><path d="M19 12v7a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-7"/><path d="M7.5 8a2.5 2.5 0 0 1 0-5A4.8 8 0 0 1 12 8a4.8 8 0 0 1 4.5-5 2.5 2.5 0 0 1 0 5"/>',
  },
  mail: {
    fill: '<rect width="20" height="16" x="2" y="4" rx="2" fill="currentColor" fill-opacity="0.14" stroke="none"/>',
    stroke: '<rect width="20" height="16" x="2" y="4" rx="2"/><path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7"/>',
  },
  flame: {
    fill: '<path d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.072-2.143-.224-4.054 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.153.433-2.294 1-3a2.5 2.5 0 0 0 2.5 2.5z" fill="currentColor" fill-opacity="0.18" stroke="none"/>',
    stroke:
      '<path d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.072-2.143-.224-4.054 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.153.433-2.294 1-3a2.5 2.5 0 0 0 2.5 2.5z"/>',
  },
  lock: {
    fill: '<rect width="18" height="11" x="3" y="11" rx="2" fill="currentColor" fill-opacity="0.16" stroke="none"/>',
    stroke: '<rect width="18" height="11" x="3" y="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
  },
  edit: {
    fill: '<path d="M16.376 3.622a1 1 0 0 1 3.002 3.002L7.368 18.635a2 2 0 0 1-.855.506l-2.872.838a.5.5 0 0 1-.62-.62l.838-2.872a2 2 0 0 1 .506-.854z" fill="currentColor" fill-opacity="0.14" stroke="none"/>',
    stroke:
      '<path d="M12 20h9"/><path d="M16.376 3.622a1 1 0 0 1 3.002 3.002L7.368 18.635a2 2 0 0 1-.855.506l-2.872.838a.5.5 0 0 1-.62-.62l.838-2.872a2 2 0 0 1 .506-.854z"/>',
  },
  highlighter: {
    stroke: '<path d="m9 11-6 6v3h9l3-3"/><path d="m12 12 4-4"/><path d="m12 15 6-6a2 2 0 0 0 0-3l-1-1a2 2 0 0 0-3 0l-6 6 4 4Z"/><path d="M3 20h18"/>',
  },
  key: {
    fill: '<circle cx="7.5" cy="15.5" r="5.5" fill="currentColor" fill-opacity="0.16" stroke="none"/>',
    stroke:
      '<path d="m15.5 7.5 2.3 2.3a1 1 0 0 0 1.4 0l2.1-2.1a1 1 0 0 0 0-1.4L19 4"/><path d="m21 2-9.6 9.6"/><circle cx="7.5" cy="15.5" r="5.5"/>',
  },
  star: {
    fill: '<polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" fill="currentColor" fill-opacity="0.16" stroke="none"/>',
    stroke:
      '<polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/>',
  },
  "book-open": {
    fill: '<path d="M2 5a1 1 0 0 1 1-1h5a4 4 0 0 1 4 4v13a3 3 0 0 0-3-3H3a1 1 0 0 1-1-1z" fill="currentColor" fill-opacity="0.14" stroke="none"/><path d="M22 5a1 1 0 0 0-1-1h-5a4 4 0 0 0-4 4v13a3 3 0 0 1 3-3h6a1 1 0 0 0 1-1z" fill="currentColor" fill-opacity="0.14" stroke="none"/>',
    stroke:
      '<path d="M12 7v14"/><path d="M3 18a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h5a4 4 0 0 1 4 4 4 4 0 0 1 4-4h5a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1h-6a3 3 0 0 0-3 3 3 3 0 0 0-3-3z"/>',
  },
  "clipboard-check": {
    fill: '<rect x="4" y="4" width="16" height="17" rx="2.5" fill="currentColor" fill-opacity="0.14" stroke="none"/>',
    stroke:
      '<rect width="8" height="4" x="8" y="2" rx="1" ry="1"/><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/><path d="m9 14 2 2 4-4"/>',
  },
  history: {
    fill: '<circle cx="12" cy="12" r="8.5" fill="currentColor" fill-opacity="0.14" stroke="none"/>',
    stroke:
      '<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l3 2"/>',
  },
  user: {
    fill: '<circle cx="12" cy="8" r="4" fill="currentColor" fill-opacity="0.14" stroke="none"/>',
    stroke: '<path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2"/><circle cx="12" cy="8" r="4"/>',
  },
  users: {
    fill: '<circle cx="9" cy="7" r="4" fill="currentColor" fill-opacity="0.14" stroke="none"/>',
    stroke: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/><circle cx="9" cy="7" r="4"/>',
  },
  sun: {
    fill: '<circle cx="12" cy="12" r="4" fill="currentColor" fill-opacity="0.16" stroke="none"/>',
    stroke:
      '<circle cx="12" cy="12" r="4"/><path d="M12 2v2"/><path d="M12 20v2"/><path d="m4.93 4.93 1.41 1.41"/><path d="m17.66 17.66 1.41 1.41"/><path d="M2 12h2"/><path d="M20 12h2"/><path d="m6.34 17.66-1.41 1.41"/><path d="m19.07 4.93-1.41 1.41"/>',
  },
  type: {
    stroke: '<path d="M4 7V4h16v3"/><path d="M9 20h6"/><path d="M12 4v16"/>',
  },
  minus: {
    stroke: '<path d="M5 12h14"/>',
  },
  plus: {
    stroke: '<path d="M5 12h14"/><path d="M12 5v14"/>',
  },
  x: {
    stroke: '<path d="m18 6-12 12"/><path d="m6 6 12 12"/>',
  },
  check: {
    stroke: '<path d="M20 6 9 17l-5-5"/>',
  },
  "chevron-right": {
    stroke: '<path d="m9 18 6-6-6-6"/>',
  },
  "chevron-up": {
    stroke: '<path d="m18 15-6-6-6 6"/>',
  },
  "chevron-down": {
    stroke: '<path d="m6 9 6 6 6-6"/>',
  },
};

export function getLucideInnerHtml(name: LucideName): string {
  const def = PATHS[name] || PATHS.sparkles;
  return `${def.fill || ""}${def.stroke}`;
}

export default function Icon({
  name,
  size = 16,
  strokeWidth = 1.85,
  style,
}: {
  name: LucideName;
  size?: number;
  strokeWidth?: number;
  style?: string;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width={strokeWidth}
      stroke-linecap="round"
      stroke-linejoin="round"
      class="ui-ic"
      style={style}
      aria-hidden="true"
      dangerouslySetInnerHTML={{ __html: getLucideInnerHtml(name) }}
    />
  );
}
