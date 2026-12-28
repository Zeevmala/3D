/** The one floating card the tools show their controls and results in, and a small DOM helper. */
import './tools.css';
import { tt } from './strings';

type Child = Node | string | null | false;

/**
 * Create an element. Text is always set as text, never parsed as HTML: much of it comes from data files.
 * `role` and `aria*` are written as attributes, which every browser supports; the rest are set as properties.
 */
export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Partial<HTMLElementTagNameMap[K]> & { class?: string } = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key === 'class') node.className = String(value);
    else if (key === 'role') node.setAttribute('role', String(value));
    else if (key.startsWith('aria')) node.setAttribute(`aria-${key.slice(4).toLowerCase()}`, String(value));
    else (node as unknown as Record<string, unknown>)[key] = value;
  }
  node.append(...children.filter((c): c is Node | string => c !== null && c !== false));
  return node;
}

export interface Card {
  body: HTMLElement;
  /** Close the card; runs the tool's `onClose`. */
  close(): void;
}

let current: { root: HTMLElement; onClose?: () => void; flies: boolean } | null = null;

function onKey(e: KeyboardEvent): void {
  if (e.key !== 'Escape' || !current) return;
  // One press, one thing: this Esc has stopped the camera (interface.ts), or is closing the key sheet.
  if ((e.defaultPrevented && !current.flies) || document.querySelector('dialog[open]')) return;
  closeCard();
}

export function closeCard(): void {
  const closing = current;
  if (!closing) return;
  current = null;
  document.removeEventListener('keydown', onKey);
  closing.root.remove();
  closing.onClose?.();
}

/**
 * On a narrow window the open credits wrap upwards into the card's place, and under Explore's thumb pads. Fold them
 * back to their button, as the map itself does at the first drag; the button opens them again.
 */
export function foldCredits(): void {
  const credits = document.querySelector('.maplibregl-ctrl-attrib.maplibregl-compact');
  credits?.classList.remove('maplibregl-compact-show');
  credits?.removeAttribute('open');
}

/**
 * Open the tool card with a title. One card at a time: opening a tool closes the one before it, which keeps
 * the map visible on a phone.
 *
 * @param onClose  runs when the card closes for any reason; the tool removes its map layers there
 * @param flies    the card belongs to a camera flight, and goes when Esc stops it
 */
export function openCard(title: string, onClose?: () => void, flies = false): Card {
  closeCard();
  const body = el('div', { class: 'tool-body' });
  const closeButton = el('button', { type: 'button', class: 'tool-close', ariaLabel: tt('close'), textContent: '×' });
  const root = el('section', { id: 'tool-card', role: 'region', ariaLabel: title }, el('header', {}, el('h2', { textContent: title }), closeButton), body);
  closeButton.addEventListener('click', closeCard);
  document.addEventListener('keydown', onKey);
  foldCredits();
  document.body.append(root);
  current = { root, onClose, flies };
  return { body, close: closeCard };
}

/** A short message that shows for a moment and goes, without touching the open card. */
export function toast(message: string, isError = false): void {
  const note = el('div', { class: isError ? 'tool-toast tool-error' : 'tool-toast', role: 'status', textContent: message });
  document.body.append(note);
  setTimeout(() => note.remove(), 3000);
}

/** Label and value rows, as a definition list. */
export function rows(pairs: [string, string][]): HTMLDListElement {
  const list = el('dl', { class: 'tool-rows' });
  for (const [label, value] of pairs) list.append(el('dt', { textContent: label }), el('dd', { textContent: value, dir: 'auto' }));
  return list;
}
