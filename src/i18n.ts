export type Lang = 'he' | 'en';

const STRINGS = {
  title: { he: 'ישראל בתלת־ממד', en: 'Israel in 3D' },
  subtitle: { he: 'תבליט ומבנים', en: 'Terrain and buildings' },
  flyTo: { he: 'טיסה אל', en: 'Fly to' },
  display: { he: 'תצוגה', en: 'Display' },
  country: { he: 'כל הארץ', en: 'Whole country' },
  exaggeration: { he: 'הגזמת גובה', en: 'Vertical exaggeration' },
  buildings: { he: 'מבנים', en: 'Buildings' },
  facades: { he: 'טיח וחזיתות (כבוי: צבע לפי גובה)', en: 'Plaster and facades (off: colour by height)' },
  facadeHint: { he: 'הטיח, ומזום 15 גם החזיתות, מצוירים לפי סוג המבנה ומספר הקומות, לא מצולמים. צבע לפי גובה: בתצוגה.', en: 'Plaster, and from zoom 15 facades, are drawn from building type and floors, not photographed. For colour by height, see Display.' },
  quality: { he: 'איכות תצוגה', en: 'Picture quality' },
  qualityAuto: { he: 'אוטומטית', en: 'Auto' },
  qualityHigh: { he: 'גבוהה', en: 'High' },
  qualityLow: { he: 'נמוכה', en: 'Low' },
  qualityOff: { he: 'מבנים פשוטים', en: 'Off (plain blocks)' },
  qualityHint: { he: 'החלקת הקצוות משתנה בטעינה הבאה.', en: 'Edge smoothing changes on the next load.' },
  labels: { he: 'שמות יישובים', en: 'Place names' },
  imagery: { he: 'צילום אוויר (אופק)', en: 'Aerial imagery (Ofek)' },
  legendTitle: { he: 'גובה מבנה (מ׳)', en: 'Building height (m)' },
  legendUnknown: { he: 'גובה לא ידוע (ברירת מחדל 9 מ׳)', en: 'Height unknown (9 m default)' },
  zoomHint: { he: 'מבנים בתלת־ממד מוצגים מזום 14', en: '3D buildings appear from zoom 14' },
  elevation: { he: 'גובה', en: 'Elevation' },
  layers: { he: 'שכבות', en: 'Layers' },
  layerTrails: { he: 'שבילים מסומנים', en: 'Marked trails' },
  layerBike: { he: 'שבילי אופניים', en: 'Bike tracks' },
  layerForest: { he: 'שמורות יער', en: 'Forest reserves' },
  layerBasins: { he: 'תת-אגני ניקוז', en: 'Drainage sub-basins' },
  search: { he: 'חיפוש מקום', en: 'Search for a place' },
  tools: { he: 'כלים', en: 'Tools' },
  toolMeasure: { he: 'מדידה וחתך', en: 'Measure & profile' },
  toolTrack: { he: 'ייבוא מסלול', en: 'Import track' },
  toolSun: { he: 'שמש', en: 'Sun' },
  toolTour: { he: 'סיור', en: 'Tour' },
  toolShare: { he: 'שיתוף', en: 'Share' },
  toolImage: { he: 'שמירת תמונה', en: 'Save image' },
  fullMap: { he: 'למפה המלאה ↗', en: 'Open the full map ↗' },
  toggleLang: { he: 'English', en: 'עברית' },
  panelToggle: { he: 'הצגה או הסתרה של לוח הבקרה', en: 'Show or hide the control panel' },
  metres: { he: 'מ׳', en: 'm' },
  kilometres: { he: 'ק״מ', en: 'km' },
} as const;

export type StringKey = keyof typeof STRINGS;

// English is the default. Map labels follow the interface language (style.ts).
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

/** MapLibre's own button titles, which are English unless told. */
export const mapLocale = (): Record<string, string> => current === 'en' ? {} : {
  'NavigationControl.ZoomIn': 'התקרבות',
  'NavigationControl.ZoomOut': 'התרחקות',
  'NavigationControl.ResetBearing': 'גרירה לסיבוב, לחיצה לצפון',
  'AttributionControl.ToggleAttribution': 'מקורות',
  'Popup.Close': 'סגירה',
  'Map.Title': 'מפה',
};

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
  document.querySelectorAll<HTMLInputElement>('[data-i18n-placeholder]').forEach((el) => {
    el.placeholder = t(el.dataset.i18nPlaceholder as StringKey);
    el.setAttribute('aria-label', el.placeholder);
  });
}
