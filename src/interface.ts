/**
 * What works on the interface as a whole: hiding it, its keys and the sheet that lists them. Fetched after the first
 * frame. Whether it is hidden is the class `bare` on <html>, set from the address by index.html before the first paint.
 */
import './interface.css';
import { getLang } from './i18n';
import { startPointer } from './pointer';
import { giveContext } from './overlays';
import type { ToolContext } from './tools/context';

// Wanted at the same moment as this module, on every visit: one download instead of two (ui.ts).
export { availableOverlays, setOverlay } from './overlays';

const WORDS = {
  hide: { en: 'Hide the interface (H)', he: 'הסתרת הממשק (H)' },
  show: { en: 'Show the interface (H)', he: 'הצגת הממשק (H)' },
  keys: { en: 'Keys', he: 'מקשים' },
  sheet: { en: 'Keys and mouse', he: 'מקשים ועכבר' },
  close: { en: 'Close', he: 'סגירה' },
  drag: { en: 'Drag', he: 'גרירה' },
  rightDrag: { en: 'Right drag', he: 'גרירה ימנית' },
  wheel: { en: 'Wheel', he: 'גלגלת' },
  move: { en: 'Move the map', he: 'הזזת המפה' },
  turn: { en: 'Turn and tilt', he: 'סיבוב והטיה' },
  zoom: { en: 'Zoom', he: 'התקרבות והתרחקות' },
  stop: { en: 'Stop a camera flight, or close what is open', he: 'עצירת טיסת המצלמה, או סגירת מה שפתוח' },
  toggle: { en: 'Hide or show the interface', he: 'הסתרה או הצגה של הממשק' },
  explore: { en: 'Explore: circle a point on the ground (E)', he: 'סיור חופשי: הקפה של נקודה על הקרקע (E)' },
  exploreLine: { en: 'Explore mode on or off', he: 'הפעלה או כיבוי של סיור חופשי' },
  ring: { en: 'Slide the ring over the ground', he: 'החלקת הטבעת על פני השטח' },
  aroundRing: { en: 'Turn and tilt around the ring', he: 'סיבוב והטיה סביב הטבעת' },
  toRing: { en: 'Zoom to the ring', he: 'התקרבות אל הטבעת' },
  help: { en: 'This list', he: 'הרשימה הזו' },
} as const;
type Word = keyof typeof WORDS;
const w = (word: Word): string => WORDS[word][getLang()];

/** What the sheet lists: the keys of one action, and the action. */
type Line = [keys: string[], what: string];
const keyLines = (exploring: boolean): Line[] => [
  ...(exploring
    ? [[['W A S D', w('rightDrag')], w('ring')], [[w('drag'), '← ↑ ↓ →'], w('aroundRing')], [[w('wheel'), '+', '−'], w('toRing')]] satisfies Line[]
    : [[[w('drag'), '← ↑ ↓ →'], w('move')], [[w('rightDrag'), 'Shift + ← ↑ ↓ →'], w('turn')], [[w('wheel'), '+', '−'], w('zoom')]] satisfies Line[]),
  [['E'], w('exploreLine')],
  [['Esc'], w('stop')],
  [['H'], w('toggle')],
  [['?'], w('help')],
];

const EYE = "<svg width='20' height='20' viewBox='0 0 20 20' fill='none' stroke='currentColor' stroke-width='1.6' aria-hidden='true'><path d='M1.5 10S4.5 4.5 10 4.5 18.5 10 18.5 10 15.5 15.5 10 15.5 1.5 10 1.5 10Z'/><circle cx='10' cy='10' r='2.6'/>";

const EXPLORE_ICON = "<svg width='20' height='20' viewBox='0 0 20 20' fill='none' stroke='currentColor' stroke-width='1.6' aria-hidden='true'><ellipse cx='10' cy='13' rx='8' ry='4'/><path d='M10 13V3'/><circle cx='10' cy='3' r='1.4' fill='currentColor'/></svg>";

function make<K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]>, ...children: (Node | string)[]): HTMLElementTagNameMap[K] {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

/** True when a key press is meant for a field being typed in, or belongs to the browser. */
export function isTyping(e: KeyboardEvent): boolean {
  if (e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return true;
  const field = (e.target as HTMLElement | null)?.closest?.('input, textarea, select') as HTMLInputElement | null;
  return !!field && !['checkbox', 'range', 'button'].includes(field.type);
}

export const isBare = (): boolean => document.documentElement.classList.contains('bare');

function openSheet(exploring: boolean): void {
  const list = make('dl', {});
  for (const [keys, what] of keyLines(exploring)) {
    list.append(make('dt', {}, ...keys.flatMap((key, i) => [i ? ' ' : '', make('kbd', { textContent: key, dir: 'auto' })])), make('dd', { textContent: what }));
  }
  const close = make('button', { type: 'button', textContent: '×', title: w('close') });
  close.setAttribute('aria-label', w('close'));
  const sheet = make('dialog', { id: 'key-sheet' }, make('header', {}, make('h2', { textContent: w('sheet') }), close), list);
  sheet.setAttribute('aria-label', w('sheet'));
  close.addEventListener('click', () => sheet.close());
  // A press outside the sheet lands on the dialog itself.
  sheet.addEventListener('click', (e) => { if (e.target === sheet) sheet.close(); });
  sheet.addEventListener('close', () => sheet.remove());
  document.body.append(sheet);
  // Modal: the browser keeps the focus inside, closes it on Esc and gives the focus back.
  sheet.showModal();
}

export function startInterface(ctx: ToolContext): void {
  const { map } = ctx;
  giveContext(ctx);
  startPointer(map);
  const root = document.documentElement;
  if (root.classList.contains('embed')) return;

  const button = (props: Partial<HTMLButtonElement>, name: string): HTMLButtonElement => {
    const b = make('button', { type: 'button', title: name, ...props });
    b.setAttribute('aria-label', name);
    return b;
  };
  const exploreButton = button({ className: 'explore-button', innerHTML: EXPLORE_ICON }, w('explore'));
  const exploring = (): boolean => exploreButton.getAttribute('aria-pressed') === 'true';
  exploreButton.setAttribute('aria-pressed', 'false');
  const toggleExplore = (): void => {
    ctx.tool('explore')
      .then((mode) => exploreButton.setAttribute('aria-pressed', String(mode.toggle(ctx))))
      .catch((e) => console.error('explore:', e));
  };
  exploreButton.addEventListener('click', toggleExplore);
  if (/[?&]mode=explore(&|$)/.test(location.search)) toggleExplore();
  const hideButton = button({ className: 'hide-button', innerHTML: `${EYE}<path d='M3 17 17 3'/></svg>` }, w('hide'));
  const handle = button({ id: 'show-interface', innerHTML: `${EYE}</svg>` }, w('show'));
  document.querySelector('.maplibregl-ctrl-top-left .maplibregl-ctrl-group')?.append(exploreButton, hideButton);
  document.body.append(handle);
  const keysButton = make('button', { type: 'button', id: 'keys-button', textContent: w('keys') });
  keysButton.addEventListener('click', () => openSheet(exploring()));
  document.getElementById('tools')?.append(keysButton);

  const setBare = (bare: boolean): void => {
    const held = document.activeElement;
    root.classList.toggle('bare', bare);
    ctx.viewChanged();
    // The button that had the focus is gone from the screen; its counterpart takes over.
    if (held === hideButton || held === handle) (bare ? handle : hideButton).focus();
  };
  hideButton.addEventListener('click', () => setBare(true));
  handle.addEventListener('click', () => setBare(false));

  document.addEventListener('keydown', (e) => {
    if (document.getElementById('key-sheet')) return;
    // Also from inside the search box: whatever has the focus, Esc must halt a moving map.
    if (e.key === 'Escape') {
      if (!map.isMoving()) return;
      map.stop();
      // Tells the open card that this press has done its work (tools/card.ts).
      e.preventDefault();
      return;
    }
    if (e.repeat || isTyping(e)) return;
    // By place on the keyboard as well as by letter: with a Hebrew layout the H key types another letter.
    if (e.code === 'KeyH' || e.key === 'h') setBare(!isBare());
    else if (e.key === '?' || (e.code === 'Slash' && e.shiftKey)) openSheet(exploring());
    else if (e.code === 'KeyE' || e.key === 'e') toggleExplore();
    else return;
    e.preventDefault();
    // Before every other listener, whichever was added first.
  }, { capture: true });
}
