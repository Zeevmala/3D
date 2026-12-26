/** The street sign: the street under the middle of the view, in Hebrew and English. Fetched on arrival (ui.ts). */
import type { Map as MlMap } from 'maplibre-gl';
import { CLOSEUP_MINZOOM } from './style';
import { type Street, type StreetFile, Streets } from './streets';

const FILE = new URL('streets-tlv.json', document.baseURI).href;

export async function startStreetSign(map: MlMap): Promise<void> {
  const answer = await fetch(FILE);
  if (!answer.ok) throw new Error(`${FILE}: ${answer.status}`);
  const streets = new Streets((await answer.json()) as StreetFile);
  const sign = document.createElement('div');
  sign.id = 'street-sign';
  const line = (lang: string): HTMLElement => {
    const el = document.createElement('span');
    el.lang = lang;
    el.dir = 'auto';
    sign.append(el);
    return el;
  };
  const [hebrew, english] = [line('he'), line('en')];
  sign.hidden = true;
  document.body.append(sign);

  let shown: Street | null = null;
  const update = (): void => {
    const { lng, lat } = map.getCenter();
    const street = map.getZoom() < CLOSEUP_MINZOOM ? null : streets.nearest(lng, lat, 60, shown);
    if (street === shown) return;
    shown = street;
    // The last name stays in place while the sign fades out.
    sign.hidden = !street;
    if (!street) return;
    hebrew.textContent = street.hebrew;
    // Some streets have a number for a name, or only one of the two. An empty line takes no room.
    english.textContent = street.english;
  };
  map.on('move', update);
  update();
}
