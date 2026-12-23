/**
 * Image export: a PNG of the view as it is on screen, with the data credits written into it.
 *
 * The map's canvas keeps no copy of a finished frame (`preserveDrawingBuffer` stays off, which is faster), so
 * the pixels are copied inside the `render` event of a frame asked for here, while they still exist.
 */
import { el, toast } from './card';
import type { ToolContext } from './context';
import { tt } from './strings';

function stamp(): string {
  const d = new Date();
  const two = (n: number): string => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}-${two(d.getHours())}${two(d.getMinutes())}`;
}

/** Copy the frame and write the credit line along its bottom edge. Must run inside the map's `render` event. */
function capture(ctx: ToolContext): HTMLCanvasElement {
  const frame = ctx.map.getCanvas();
  const out = document.createElement('canvas');
  out.width = frame.width;
  out.height = frame.height;
  const context = out.getContext('2d');
  if (!context) throw new Error('no 2D canvas');
  context.drawImage(frame, 0, 0);

  // The licences of the data ask for credit wherever the map is shown; a saved picture is such a place.
  const credit = (document.querySelector('.maplibregl-ctrl-attrib-inner')?.textContent ?? '').replace(/\s+/g, ' ').trim();
  if (credit) {
    // The canvas is in device pixels; scale the text so it reads the same on a dense screen.
    const scale = frame.width / (frame.clientWidth || frame.width);
    const size = 11 * scale, pad = 5 * scale;
    context.font = `${size}px Rubik, system-ui, sans-serif`;
    let text = credit;
    while (text.length > 20 && context.measureText(text).width > out.width - 2 * pad) text = `${text.slice(0, -2).trimEnd()}…`;
    const width = context.measureText(text).width;
    context.fillStyle = 'rgba(255, 252, 246, 0.82)';
    context.fillRect(out.width - width - 2 * pad, out.height - size - 2 * pad, width + 2 * pad, size + 2 * pad);
    context.fillStyle = '#2a2622';
    context.textBaseline = 'bottom';
    context.fillText(text, out.width - width - pad, out.height - pad);
  }
  return out;
}

export function open(ctx: ToolContext): void {
  const { map } = ctx;
  // A passing message, not the tool card: the card may be showing the measure line that is in the picture,
  // and replacing it would take the line off the map.
  const done = (ok: boolean): void => toast(tt(ok ? 'imageSaved' : 'imageFailed'), !ok);
  map.once('render', () => {
    try {
      capture(ctx).toBlob((blob) => {
        if (!blob) {
          done(false);
          return;
        }
        const url = URL.createObjectURL(blob);
        const link = el('a', { href: url, download: `israel-3d-${stamp()}.png`, hidden: true });
        // In the page for the click: some browsers ignore a click on a link that is not in the document.
        document.body.append(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 10_000);
        done(true);
      }, 'image/png');
    } catch (error) {
      console.error(error);
      done(false);
    }
  });
  map.triggerRepaint();
}
