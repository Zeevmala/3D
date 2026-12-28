/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Public address of the Ofek proxy Worker (workers/ofek-proxy), e.g. https://ofek-proxy.<account>.workers.dev. Not a secret. */
  readonly VITE_OFEK_TILE_URL?: string;
  /** Short commit id of the `data` branch in this build; unset for local work. */
  readonly VITE_DATA_VERSION?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
