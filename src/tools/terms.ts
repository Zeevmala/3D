/**
 * The data's own words in the visitor's language: road classes, kinds of water and ground, colours of trail marks.
 * The tiles carry OpenStreetMap's and Overture's English terms. No map and no DOM here.
 */
import type { Lang } from '../i18n';

const HEBREW: Record<string, string> = {
  // Roads
  motorway: 'כביש מהיר', trunk: 'כביש ראשי', primary: 'כביש ארצי', secondary: 'כביש אזורי', tertiary: 'כביש מקומי', residential: 'רחוב מגורים',
  living_street: 'רחוב משולב', unclassified: 'דרך מקומית', service: 'דרך שירות', pedestrian: 'מדרחוב',
  // Water
  ocean: 'ים', sea: 'ים', lake: 'אגם', pond: 'ברכה', reservoir: 'מאגר', river: 'נהר', stream: 'נחל', canal: 'תעלה', spring: 'מעיין', human_made: 'מלאכותי',
  // Land cover
  barren: 'קרקע חשופה', urban: 'שטח בנוי', crop: 'שדות', forest: 'יער', grass: 'עשב', shrub: 'שיחים', wetland: 'ביצה', mangrove: 'מנגרובים', snow: 'שלג', moss: 'טחב',
};
/** These say nothing beyond the line's own label. */
const EMPTY = new Set(['unknown', 'water', 'physical']);

/** `living_street` -> `living street` or `רחוב משולב`. A term with no translation is left out rather than shown in English. */
export function term(word: string, lang: Lang): string {
  if (EMPTY.has(word)) return '';
  return lang === 'he' ? HEBREW[word] ?? '' : word.replace(/_/g, ' ');
}

const MARKS: [hex: string, en: string, he: string][] = [
  ['#f2c200', 'yellow', 'צהוב'], ['#8e3bb8', 'purple', 'סגול'], ['#1f63c6', 'blue', 'כחול'], ['#1e9a3d', 'green', 'ירוק'], ['#f08a00', 'orange', 'כתום'],
  ['#d7262b', 'red', 'אדום'], ['#222222', 'black', 'שחור'], ['#8b3a1f', 'brown', 'חום'], ['#1cb3c8', 'turquoise', 'טורקיז'], ['#ff20e2', 'pink', 'ורוד'],
];
const channels = (hex: string): number[] => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

/** The name of the mark colour nearest to `#rrggbb`. Text that is no such code is a name already. */
export function markColour(colour: string, lang: Lang): string {
  if (!/^#[\da-f]{6}$/i.test(colour)) return lang === 'he' ? MARKS.find(([, en]) => en === colour)?.[2] ?? '' : colour;
  const own = channels(colour);
  const far = ([hex]: (typeof MARKS)[number]): number => channels(hex).reduce((s, v, i) => s + (v - own[i]) ** 2, 0);
  const [, en, he] = MARKS.reduce((best, mark) => (far(mark) < far(best) ? mark : best));
  return lang === 'he' ? he : en;
}
