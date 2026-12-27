/**
 * Share link and embed code. The address always describes the view: MapLibre keeps the camera in the
 * fragment, and this module keeps layers and sun time in the query (viewstate.ts has the format).
 */
import { t } from '../i18n';
import { el, openCard } from './card';
import type { ToolContext } from './context';
import { tt } from './strings';
import { embedSnippet, parseViewState, writeViewState, type LayerId, type ViewState } from './viewstate';

/**
 * The layer checkboxes carry `data-layer`; one whose own row is hidden (no imagery in this build) does not count.
 * Only the row is tested: on a phone, and in an embed, the whole panel is hidden and the toggles still hold the state.
 */
const layerBoxes = (): HTMLInputElement[] =>
  [...document.querySelectorAll<HTMLInputElement>('input[data-layer]')].filter((box) => !box.closest('label')?.hidden);

async function currentState(ctx: ToolContext): Promise<ViewState> {
  const inAddress = parseViewState(location.search);
  return {
    layers: layerBoxes().filter((box) => box.checked).map((box) => box.dataset.layer as LayerId),
    // The sun tool is asked only if it is already loaded; until then nothing can have changed the address's value.
    sun: ctx.isLoaded('sun') ? (await ctx.tool('sun')).getSunTime() : inAddress.sun,
    year: inAddress.year,
    embed: inAddress.embed,
    explore: ctx.isLoaded('explore') ? (await ctx.tool('explore')).isExploring() : inAddress.explore,
    bare: document.documentElement.classList.contains('bare'),
  };
}

/** Rewrite the address's query to match the view. Called whenever a layer or the sun time changes. */
export async function syncAddress(ctx: ToolContext): Promise<void> {
  const query = writeViewState(location.search, await currentState(ctx));
  if (query !== location.search) history.replaceState(history.state, '', `${location.pathname}${query}${location.hash}`);
}

/** Put the view an address describes on the map: called once at startup when the address carries one. */
export async function applyViewState(ctx: ToolContext): Promise<void> {
  const state = parseViewState(location.search);
  if (state.layers) {
    for (const box of layerBoxes()) {
      box.checked = state.layers.includes(box.dataset.layer as LayerId);
      // The checkbox's own handler does the work, exactly as a click would. It runs for every box, changed or
      // not: a browser that restored the form on reload can show a box in a state the map is not in.
      box.dispatchEvent(new Event('change', { bubbles: true }));
    }
  }
  if (state.sun) (await ctx.tool('sun')).setSunTime(ctx, state.sun);
}

/** The camera as MapLibre writes it, for the moment before the map has written it itself. */
function cameraFragment(ctx: ToolContext): string {
  const { map } = ctx;
  const centre = map.getCenter();
  return `#${map.getZoom().toFixed(2)}/${centre.lat.toFixed(5)}/${centre.lng.toFixed(5)}/${map.getBearing().toFixed(1)}/${map.getPitch().toFixed(0)}`;
}

async function copy(text: string, field: HTMLInputElement): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // No clipboard permission (an iframe, an old browser): leave the text selected for a manual copy.
    field.value = text;
    field.select();
    return false;
  }
}

export async function open(ctx: ToolContext): Promise<void> {
  await syncAddress(ctx);
  const { map } = ctx;
  /** The link to the view as it is at this moment; `embed` gives the address for an iframe. */
  const linkNow = async (embed: boolean): Promise<string> =>
    `${location.origin}${location.pathname}${writeViewState(location.search, { ...(await currentState(ctx)), embed })}${location.hash || cameraFragment(ctx)}`;

  const field = el('input', { type: 'text', readOnly: true, value: await linkNow(false), dir: 'ltr' });
  field.addEventListener('focus', () => field.select());
  // The card can stay open while the visitor adjusts the view; the link follows.
  const follow = (): void => void linkNow(false).then((link) => {
    field.value = link;
  });
  map.on('moveend', follow);
  const card = openCard(tt('shareTitle'), () => map.off('moveend', follow));
  const status = el('p', { class: 'tool-note' });
  status.setAttribute('aria-live', 'polite');
  const say = (ok: boolean): void => {
    status.textContent = ok ? tt('shareCopied') : tt('shareManual');
  };

  const copyLink = el('button', { type: 'button', textContent: tt('shareCopy') });
  copyLink.addEventListener('click', async () => say(await copy(await linkNow(false), field)));
  const copyEmbed = el('button', { type: 'button', textContent: tt('shareEmbed') });
  copyEmbed.addEventListener('click', async () => say(await copy(embedSnippet(await linkNow(true), t('title')), field)));
  const actions = el('div', { class: 'tool-actions' }, copyLink);
  if (typeof navigator.share === 'function') {
    const send = el('button', { type: 'button', textContent: tt('shareSend') });
    // A cancelled share sheet rejects; that is not an error.
    send.addEventListener('click', async () => void navigator.share({ title: t('title'), url: await linkNow(false) }).catch(() => undefined));
    actions.append(send);
  }
  actions.append(copyEmbed);
  card.body.append(el('label', { class: 'tool-field' }, el('span', { textContent: tt('shareLink') }), field), actions, status);
}
