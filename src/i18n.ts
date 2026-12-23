export type Lang = 'he' | 'en';

const STRINGS = {
  title: { he: 'ישראל בתלת־ממד', en: 'Israel in 3D' },
  subtitle: { he: 'הדגמה: תבליט ומבנים', en: 'POC: terrain and buildings' },
  flyTo: { he: 'טיסה אל', en: 'Fly to' },
  country: { he: 'כל הארץ', en: 'Whole country' },
  exaggeration: { he: 'הגזמת גובה', en: 'Vertical exaggeration' },
  buildings: { he: 'מבנים', en: 'Buildings' },
  labels: { he: 'שמות יישובים', en: 'Place names' },
  imagery: { he: 'צילום אוויר (אופק)', en: 'Aerial imagery (Ofek)' },
  legendTitle: { he: 'גובה מבנה (מ׳)', en: 'Building height (m)' },
  legendUnknown: { he: 'גובה לא ידוע (ברירת מחדל 9 מ׳)', en: 'Height unknown (9 m default)' },
  zoomHint: { he: 'מבנים בתלת־ממד מוצגים מזום 14', en: '3D buildings appear from zoom 14' },
  elevation: { he: 'גובה', en: 'Elevation' },
  height: { he: 'גובה', en: 'Height' },
  floors: { he: 'קומות', en: 'Floors' },
  heightSource: { he: 'מקור הגובה', en: 'Height source' },
  measured: { he: 'נתון מקור', en: 'from source data' },
  sourceTlv: { he: 'מדידה, עיריית תל אביב-יפו (2019)', en: 'measured, Tel Aviv-Yafo Municipality (2019)' },
  sourceOsm: { he: 'תגית גובה ב-OpenStreetMap', en: 'OpenStreetMap height tag' },
  sourceOsmFloors: { he: 'מספר קומות ב-OpenStreetMap', en: 'OpenStreetMap floor count' },
  heightError: { he: 'אי-ודאות משוערת', en: 'Expected error' },
  layers: { he: 'שכבות', en: 'Layers' },
  layerTrails: { he: 'שבילים מסומנים', en: 'Marked trails' },
  layerBike: { he: 'שבילי אופניים', en: 'Bike tracks' },
  layerForest: { he: 'שמורות יער', en: 'Forest reserves' },
  layerBasins: { he: 'תת-אגני ניקוז', en: 'Drainage sub-basins' },
  fromFloors: { he: 'מחושב ממספר קומות', en: 'derived from floor count' },
  assumed: { he: 'ברירת מחדל (אין נתון)', en: 'default (no data)' },
  building: { he: 'מבנה', en: 'Building' },
  toggleLang: { he: 'English', en: 'עברית' },
  panelToggle: { he: 'הצגת לוח הבקרה', en: 'Toggle control panel' },
  metres: { he: 'מ׳', en: 'm' },
} as const;

export type StringKey = keyof typeof STRINGS;

// English is the default; map labels are English in both UI languages.
let current: Lang = new URLSearchParams(location.search).get('lang') === 'he' ? 'he' : 'en';

export const getLang = (): Lang => current;
export const t = (key: StringKey): string => STRINGS[key][current];

export function setLang(lang: Lang): void {
  current = lang;
  const params = new URLSearchParams(location.search);
  params.set('lang', lang);
  history.replaceState(null, '', `?${params.toString()}${location.hash}`);
  applyLang();
}

/** Writes the current language into the document: direction, and every `data-i18n` element. */
export function applyLang(): void {
  document.documentElement.lang = current;
  document.documentElement.dir = current === 'he' ? 'rtl' : 'ltr';
  document.title = t('title');
  document.querySelectorAll<HTMLElement>('[data-i18n]').forEach((el) => {
    el.textContent = t(el.dataset.i18n as StringKey);
  });
  document.querySelectorAll<HTMLElement>('[data-i18n-label]').forEach((el) => {
    el.setAttribute('aria-label', t(el.dataset.i18nLabel as StringKey));
  });
}
