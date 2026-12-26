/**
 * The side panel: docked to the right in both languages, collapsible as a whole and section by section.
 *
 * Whether it is open is written on <html data-panel> by the script in index.html, before the panel is on screen;
 * style.css draws from that attribute. Part of the start, so kept tiny.
 */
const KEY = 'israel-3d-panel';
/** The widest window on which the panel lies over the map instead of beside the view. */
const PHONE_PX = 640;

const root = (): HTMLElement => document.documentElement;
const isOpen = (): boolean => root().dataset.panel === 'open';

/**
 * Padding that keeps a fitted view clear of the open panel on a wide window. index.html works the same view out
 * for the picture it shows first, and the render check fails if the two part ways.
 */
export function viewPadding(embed = false): { top: number; bottom: number; left: number; right: number } {
  // Extra bottom padding: the fit is computed for a top-down view, and pitch pushes the south edge off-screen.
  return { top: 30, bottom: 110, left: 30, right: isOpen() && innerWidth > PHONE_PX && !embed ? 320 : 30 };
}

let show = (_open: boolean): void => {};

/** On a phone the panel covers the map; called when something is about to be shown on the map. */
export function hidePanelOnPhone(): void {
  if (innerWidth <= PHONE_PX) show(false);
}

/** Wire the panel's own button and its sections. Runs before the map exists, so the panel works while the map loads. */
export function initPanel(): void {
  const toggle = document.querySelector<HTMLElement>('#panel-toggle');
  const sections = [...document.querySelectorAll<HTMLDetailsElement>('details[data-sec]')];
  if (!toggle) return;
  // Kept as "1plt": the panel open (1) or collapsed (0), then the letter of each open section.
  let kept: string | null = null;
  try {
    kept = localStorage.getItem(KEY);
  } catch { /* storage is blocked: the page's defaults stand */ }
  if (kept) for (const s of sections) s.open = kept.includes(s.dataset.sec ?? ' ', 1);
  const save = (): void => {
    try {
      localStorage.setItem(KEY, (isOpen() ? '1' : '0') + sections.filter((s) => s.open).map((s) => s.dataset.sec).join(''));
    } catch { /* the choice then lasts for this visit */ }
  };
  show = (open) => {
    root().dataset.panel = open ? 'open' : 'closed';
    toggle.setAttribute('aria-expanded', String(open));
  };
  show(isOpen());
  toggle.addEventListener('click', () => {
    show(!isOpen());
    save();
  });
  // `toggle` does not bubble, so each section reports its own.
  for (const s of sections) s.addEventListener('toggle', save);
}
