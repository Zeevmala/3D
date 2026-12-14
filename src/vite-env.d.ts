/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Public address of the Ofek proxy Worker (workers/ofek-proxy), e.g. https://ofek-proxy.<account>.workers.dev. Not a secret. */
  readonly VITE_OFEK_TILE_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
