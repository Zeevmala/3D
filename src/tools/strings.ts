/** Wording of the tools, in both interface languages. Loaded with the first tool, not at startup. */
import { getLang } from '../i18n';

const STRINGS = {
  close: { he: 'סגירה', en: 'Close' },
  // Click for info
  whatsHere: { he: 'מה יש כאן', en: "What's here" },
  elevation: { he: 'גובה פני השטח', en: 'Ground elevation' },
  coordinates: { he: 'קואורדינטות (WGS84)', en: 'Coordinates (WGS84)' },
  building: { he: 'מבנה', en: 'Building' },
  height: { he: 'גובה', en: 'Height' },
  floors: { he: 'קומות', en: 'Floors' },
  heightSource: { he: 'מקור הגובה', en: 'Height source' },
  heightError: { he: 'אי-ודאות משוערת', en: 'Expected error' },
  sourceTlv: { he: 'מדידה, עיריית תל אביב-יפו (2019)', en: 'measured, Tel Aviv-Yafo Municipality (2019)' },
  sourceOsm: { he: 'תגית גובה ב-OpenStreetMap', en: 'OpenStreetMap height tag' },
  sourceOsmFloors: { he: 'מספר קומות ב-OpenStreetMap', en: 'OpenStreetMap floor count' },
  sourceData: { he: 'נתון מקור', en: 'from source data' },
  sourceFloors: { he: 'מחושב ממספר קומות', en: 'derived from floor count' },
  sourceDefault: { he: 'ברירת מחדל (אין נתון)', en: 'default (no data)' },
  road: { he: 'דרך', en: 'Road' },
  rail: { he: 'מסילת רכבת', en: 'Railway' },
  bikeTrack: { he: 'שביל אופניים', en: 'Bike track' },
  waterway: { he: 'נחל', en: 'Watercourse' },
  seasonal: { he: 'אכזב (זורם רק אחרי גשם)', en: 'seasonal (runs only after rain)' },
  water: { he: 'מים', en: 'Water' },
  landCover: { he: 'כיסוי קרקע', en: 'Land cover' },
  place: { he: 'יישוב', en: 'Place' },
  summit: { he: 'פסגה', en: 'Summit' },
  crater: { he: 'מכתש', en: 'Crater' },
  park: { he: 'פארק', en: 'Park' },
  reserve: { he: 'שמורה או גן לאומי', en: 'Reserve or national park' },
  trail: { he: 'שביל מסומן', en: 'Marked trail' },
  forestReserve: { he: 'שמורת יער', en: 'Forest reserve' },
  subBasin: { he: 'תת-אגן ניקוז', en: 'Drainage sub-basin' },
  // Search
  searchLoading: { he: 'טוען שמות…', en: 'Loading names…' },
  searchFailed: { he: 'רשימת השמות לא נטענה. אפשר לנסות שוב.', en: 'The place list did not load. Try again.' },
  searchNone: { he: 'לא נמצא מקום בשם הזה', en: 'No place by that name' },
  kind0: { he: 'עיר', en: 'City' },
  kind1: { he: 'עיירה', en: 'Town' },
  kind2: { he: 'כפר', en: 'Village' },
  kind3: { he: 'יישוב', en: 'Locality' },
  kind4: { he: 'שכונה', en: 'Neighbourhood' },
  // Measure and profile
  measureTitle: { he: 'מדידה וחתך גובה', en: 'Measure and profile' },
  measureHint: { he: 'לחיצה על המפה מוסיפה נקודה. לחיצה על הנקודה הראשונה סוגרת שטח.', en: 'Click the map to add points. Click the first point to close an area.' },
  length: { he: 'אורך', en: 'Length' },
  perimeter: { he: 'היקף', en: 'Perimeter' },
  area: { he: 'שטח', en: 'Area' },
  lowest: { he: 'הנמוך ביותר', en: 'Lowest' },
  highest: { he: 'הגבוה ביותר', en: 'Highest' },
  climb: { he: 'עלייה מצטברת', en: 'Climb' },
  descent: { he: 'ירידה מצטברת', en: 'Descent' },
  undo: { he: 'ביטול נקודה', en: 'Undo point' },
  clear: { he: 'ניקוי', en: 'Clear' },
  profileLoading: { he: 'קורא גבהים…', en: 'Reading heights…' },
  profileNone: { he: 'אין נתוני גובה לאורך הקו', en: 'No terrain data along this line' },
  profileFailed: { he: 'קריאת הגבהים נכשלה', en: 'Could not read the heights' },
  profileNote: { he: 'גבהים מתבליט המפה, מעוגלים למטר', en: "Heights from the map's terrain, rounded to 1 m" },
  // Track import
  trackTitle: { he: 'ייבוא מסלול', en: 'Import a track' },
  trackChoose: { he: 'בחירת קובץ GPX או GeoJSON', en: 'Choose a GPX or GeoJSON file' },
  trackHint: { he: 'אפשר גם לגרור קובץ אל המפה. הקובץ נשאר במכשיר הזה.', en: 'Or drop a file on the map. The file stays on this device.' },
  trackRemove: { he: 'הסרת המסלול', en: 'Remove the track' },
  trackLines: { he: 'קווים בקובץ; החתך מוצג לארוך שבהם', en: 'lines in the file; the profile is of the longest' },
  trackEmpty: { he: 'לא נמצא קו בקובץ', en: 'No line found in the file' },
  trackNotTrack: { he: 'הקובץ אינו GPX או GeoJSON', en: 'This is not a GPX or GeoJSON file' },
  trackNotWgs84: { he: 'הקואורדינטות אינן מעלות WGS84 (אולי רשת ישראל?)', en: 'The coordinates are not WGS84 degrees (Israel grid, perhaps?)' },
  trackTooBig: { he: 'הקובץ גדול מדי', en: 'The file is too large' },
  // Sun
  sunTitle: { he: 'שמש', en: 'Sun' },
  sunDate: { he: 'תאריך', en: 'Date' },
  sunTime: { he: 'שעה (שעון ישראל)', en: 'Time (Israel time)' },
  sunNow: { he: 'עכשיו', en: 'Now' },
  sunOff: { he: 'תאורה רגילה', en: 'Default light' },
  sunUp: { he: 'גובה השמש', en: 'Sun altitude' },
  sunFrom: { he: 'אזימוט', en: 'azimuth' },
  sunDown: { he: 'השמש מתחת לאופק', en: 'The sun is below the horizon' },
  sunNote: { he: 'מבנים מטילים צל מזום 15 ומעלה. רוב הגבהים הם ברירת מחדל של 9 מ׳, ולכן גם אורך הצל שלהם משוער.', en: 'Buildings cast shadows from zoom 15. Most heights are a 9 m default, so the length of their shadows is a guess too.' },
  // Tour
  tourTitle: { he: 'סיור', en: 'Tour' },
  tourStop: { he: 'עצירה', en: 'Stop' },
  tourNext: { he: 'הבא', en: 'Next' },
  // Share
  shareTitle: { he: 'שיתוף', en: 'Share' },
  shareLink: { he: 'קישור לתצוגה הזו', en: 'Link to this view' },
  shareCopy: { he: 'העתקת הקישור', en: 'Copy link' },
  shareSend: { he: 'שיתוף…', en: 'Share…' },
  shareEmbed: { he: 'העתקת קוד הטמעה', en: 'Copy embed code' },
  shareCopied: { he: 'הועתק', en: 'Copied' },
  shareManual: { he: 'ההעתקה נחסמה; אפשר להעתיק מהשדה', en: 'Copying was blocked; copy from the box' },
  // Image
  imageTitle: { he: 'שמירת תמונה', en: 'Save image' },
  imageSaved: { he: 'התמונה נשמרה', en: 'Image saved' },
  imageFailed: { he: 'לא ניתן לשמור את התמונה', en: 'Could not save the image' },
  metres: { he: 'מ׳', en: 'm' },
} as const;

export type ToolString = keyof typeof STRINGS;
/** For formatDistance and formatArea (geodesy.ts). */
export const units = () => (getLang() === 'he' ? { m: 'מ׳', km: 'ק״מ', m2: 'מ״ר', km2: 'קמ״ר', dunam: 'דונם' } : undefined);
/** The eight points of the compass, clockwise from north. */
export const compass = (): string[] => (getLang() === 'he'
  ? ['צפון', 'צפון־מזרח', 'מזרח', 'דרום־מזרח', 'דרום', 'דרום־מערב', 'מערב', 'צפון־מערב']
  : ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW']);
export const tt = (key: ToolString): string => STRINGS[key][getLang()];
