// Take the picture the page shows while the map loads: the opening view of the country, without names or controls.
//
//   npm run data:pull && npm run build && npm run poster
//
// It is larger than most windows, which show its middle at the scale the map opens at (#poster in src/style.css). Run it again when the look of the opening view changes.
import { writeFileSync } from 'node:fs';
import { launch } from '../bench/browser.mjs';
import { paths, requireBuild, startServer } from '../bench/server.mjs';

requireBuild();
const server = await startServer({ ...paths });
const browser = await launch({ software: true });
const page = await browser.newPage({ viewport: { width: 1760, height: 1400 } });
await page.goto(`http://127.0.0.1:${server.port}/?bench=poster&quality=high`);
await page.waitForFunction(() => window.__bench);
const data = await page.evaluate(async () => {
  await window.__bench.live();
  const { lng, lat } = map.getCenter();
  // A window this wide is pushed closer in by the map's bounds; the picture is of the camera most windows get.
  map.setMaxBounds(null);
  // A camera's distance follows from the window's height. This angle gives a tall picture the perspective of an 800 px window.
  map.setVerticalFieldOfView(60.5);
  map.jumpTo({ center: [lng, lat], zoom: 6.8 });
  for (const l of map.getStyle().layers) if (l.type === 'symbol') map.setLayoutProperty(l.id, 'visibility', 'none');
  await window.__bench.settle();
  return new Promise((done) => {
    // Read inside the frame: afterwards the browser may have cleared the canvas.
    map.once('render', () => done(map.getCanvas().toDataURL('image/webp', 0.72)));
    map.triggerRepaint();
  });
});
await browser.close();
server.close();
const bytes = Buffer.from(data.split(',')[1], 'base64');
writeFileSync('public/poster-home.webp', bytes);
console.log(`public/poster-home.webp: ${Math.round(bytes.length / 1024)} KB`);
