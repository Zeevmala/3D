/**
 * Place search: the box on the map, beside the zoom buttons. The name index (about 80 KB compressed) is fetched the first time the
 * box gets focus, never at startup, and searched in the browser. There is no geocoder and no server.
 */
import { Popup } from 'maplibre-gl';
import { getLang } from '../i18n';
import { el } from './card';
import type { ToolContext } from './context';
import { KIND_ZOOM, prepareIndex, searchPlaces, type PreparedIndex, type SearchHit } from './search-core';
import { tt, type ToolString } from './strings';

const INDEX_URL = new URL('search-index.json', document.baseURI).href;
let index: Promise<PreparedIndex> | null = null;
let label: Popup | null = null;

function loadIndex(): Promise<PreparedIndex> {
  index ??= fetch(INDEX_URL)
    .then((response) => {
      if (!response.ok) throw new Error(`search index: HTTP ${response.status}`);
      return response.json();
    })
    .then(prepareIndex)
    .catch((error) => {
      // Forget the failure so the next keystroke tries again.
      index = null;
      throw error;
    });
  return index;
}

/**
 * Wire the search box. Called once, on its first focus.
 *
 * @param input  the text box (a combobox)
 * @param list   the list the results are shown in
 */
export function attach(ctx: ToolContext, input: HTMLInputElement, list: HTMLUListElement): void {
  let hits: SearchHit[] = [];
  let active = -1;
  let asked = 0;

  const show = (open: boolean): void => {
    list.hidden = !open;
    input.setAttribute('aria-expanded', String(open));
  };
  const message = (key: ToolString): void => {
    hits = [];
    active = -1;
    list.replaceChildren(el('li', { class: 'search-message', textContent: tt(key) }));
    show(true);
  };
  const setActive = (i: number): void => {
    active = i;
    [...list.children].forEach((item, n) => item.setAttribute('aria-selected', String(n === i)));
    if (i >= 0) input.setAttribute('aria-activedescendant', list.children[i].id);
    else input.removeAttribute('aria-activedescendant');
    if (i >= 0) list.children[i].scrollIntoView({ block: 'nearest' });
  };
  const choose = (hit: SearchHit): void => {
    const [he, en, lng, lat, kind] = hit.place;
    // The interface language first; a place with a name in one language only shows that one.
    const name = (getLang() === 'he' ? he || en : en || he);
    input.value = name;
    show(false);
    ctx.showMap();
    const { map } = ctx;
    map.flyTo({ center: [lng, lat], zoom: Math.max(KIND_ZOOM[kind], Math.min(map.getZoom(), 15)), pitch: 55, duration: 3500, essential: true });
    // Map labels are English only, so the found place is named on the map in the language it was searched in.
    label?.remove();
    label = new Popup({ closeButton: false, offset: 8 }).setLngLat([lng, lat]).setText(hit.hebrew ? he || en : en || he).addTo(map);
  };
  const render = (): void => {
    list.replaceChildren(
      ...hits.map((hit, i) => {
        const [he, en, , , kind] = hit.place;
        const main = hit.hebrew ? he || en : en || he;
        const other = hit.hebrew ? en : he;
        const item = el('li', { id: `search-result-${i}`, role: 'option' },
          el('span', { textContent: other && other !== main ? `${main} · ${other}` : main, dir: 'auto' }),
          el('small', { textContent: tt(`kind${kind}` as ToolString) }));
        item.setAttribute('aria-selected', 'false');
        // mousedown, not click: the input's blur must not close the list first.
        item.addEventListener('mousedown', (e) => {
          e.preventDefault();
          choose(hit);
        });
        return item;
      }),
    );
    show(true);
    setActive(-1);
  };

  const update = async (): Promise<void> => {
    const query = input.value;
    const turn = ++asked;
    if (!query.trim()) {
      hits = [];
      list.replaceChildren();
      show(false);
      return;
    }
    let ready: PreparedIndex;
    try {
      const pending = loadIndex();
      // Only say "loading" if the index is not there within a moment.
      const slow = setTimeout(() => turn === asked && message('searchLoading'), 250);
      ready = await pending.finally(() => clearTimeout(slow));
    } catch (error) {
      console.error(error);
      if (turn === asked) message('searchFailed');
      return;
    }
    if (turn !== asked) return;
    hits = searchPlaces(ready, query);
    if (hits.length) render();
    else message('searchNone');
  };

  input.addEventListener('input', () => void update());
  input.addEventListener('focus', () => {
    loadIndex().catch(() => undefined);
    if (hits.length) show(true);
  });
  input.addEventListener('blur', () => show(false));
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (!hits.length) return;
      e.preventDefault();
      show(true);
      const step = e.key === 'ArrowDown' ? 1 : -1;
      setActive((active + step + hits.length + (active < 0 && step < 0 ? 1 : 0)) % hits.length);
    } else if (e.key === 'Enter') {
      const hit = hits[active >= 0 ? active : 0];
      if (hit) {
        e.preventDefault();
        choose(hit);
      }
    } else if (e.key === 'Escape') {
      // The list goes first; a tool's card under it stays for the next press.
      if (!list.hidden) e.stopPropagation();
      show(false);
    }
  });

  // The box already has focus (that is what loaded this module), and may already hold text.
  loadIndex().catch(() => undefined);
  void update();
}
