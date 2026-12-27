/** The map's pointer and its flat / tilted button. Fetched after the first frame: the map works without them. */
import './pointer.css';
import type { Map as MlMap } from 'maplibre-gl';
import { getLang } from './i18n';

/** Steeper than this the view counts as tilted. */
const FLAT = 10;
const TILT = 60;
const WORDS = {
  flat: { en: 'View from straight above', he: 'מבט ישר מלמעלה' },
  tilted: { en: 'View at an angle, in 3D', he: 'מבט בזווית, בתלת־ממד' },
};

/** Marks the map while a hand holds it. Turns the page starts itself (flights, tours) carry no original event. */
export function watchHold(map: MlMap): void {
  const box = map.getContainer();
  for (const type of ['dragstart', 'rotatestart', 'pitchstart'] as const) {
    map.on(type, (e) => { if (e.originalEvent) box.dataset.held = ''; });
  }
  for (const type of ['dragend', 'rotateend', 'pitchend'] as const) map.on(type, () => { delete box.dataset.held; });
}

/** A button that says, and does, the view the map is not in. */
export function viewButton(map: MlMap): HTMLButtonElement {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'view-button';
  const tilted = (): boolean => map.getPitch() > FLAT;
  const write = (): void => {
    const next = tilted() ? 'flat' : 'tilted';
    button.textContent = next === 'flat' ? '2D' : '3D';
    button.title = WORDS[next][getLang()];
    button.setAttribute('aria-label', button.title);
  };
  button.addEventListener('click', () => map.easeTo({ pitch: tilted() ? 0 : TILT, duration: 900 }));
  map.on('pitchend', write);
  write();
  return button;
}

export function startPointer(map: MlMap): void {
  watchHold(map);
  // Last in the group, so that the buttons above it do not move as it arrives.
  document.querySelector('.maplibregl-ctrl-top-left .maplibregl-ctrl-group')?.append(viewButton(map));
}
