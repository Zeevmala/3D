// Take the picture the page shows while the map loads: the opening view of the country, without names or controls.
//
//   npm run data:pull && npm run build && npm run poster
//
// It shows more ground than any window opens with; index.html lays the right part of it over the view. Run it again when the look of the opening view changes.
import { writeFileSync } from 'node:fs';
import { launch } from '../bench/browser.mjs';
import { paths, requireBuild, startServer } from '../bench/server.mjs';

requireBuild();
const server = await startServer({ ...paths });
const browser = await launch({ software: true });
const page = await browser.newPage({ viewport: { width: 2000, height: 1400 } });
await page.goto(`http://127.0.0.1:${server.port}/?bench=poster&quality=high`);
await page.waitForFunction(() => window.__bench);
const data = await page.evaluate(async () => {
  await window.__bench.live();
  // The map's bounds would push a window this wide closer in.
  map.setMaxBounds(null);
  // The camera index.html counts on: 1200 px from the ground (700 / tan of half this angle), tilted by 35 degrees.
  map.setVerticalFieldOfView((2 * Math.atan(700 / 1200) * 180) / Math.PI);
  map.jumpTo({ center: [35.05, 31.1], zoom: 6.8, pitch: 35, bearing: 0 });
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
