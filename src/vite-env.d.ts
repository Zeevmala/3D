/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Ofek WMTS service URL (https://maps.ofekonline.com/mapservice/<key>/service). Build-time only; never commit it. */
  readonly VITE_OFEK_WMTS_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
