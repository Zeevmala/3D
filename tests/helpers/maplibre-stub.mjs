// Stands in for maplibre-gl in the tool tests: the real package needs a browser to load.
export class Popup {
  static open = [];
  constructor(options = {}) {
    this.options = options;
  }
  setLngLat(lngLat) { this.lngLat = lngLat; return this; }
  setDOMContent(node) { this.content = node; return this; }
  setText(text) { this.text = text; return this; }
  addTo(map) { this.map = map; Popup.open.push(this); return this; }
  remove() { Popup.open = Popup.open.filter((p) => p !== this); return this; }
}
export class LngLat {
  constructor(lng, lat) { this.lng = lng; this.lat = lat; }
}
