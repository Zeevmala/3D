/**
 * Watches how long frames take while the camera moves and says when to draw less.
 *
 * The middle value of a run of frames is judged, not the mean: one long stall while tiles arrive is no reason to
 * draw a blurrier map. It only ever steps down. Stepping back up would be tried just when the lighter picture runs
 * well, fail, and step down again, and the visitor would watch the map change its mind.
 */
const SLOWEST_MS = 1000 / 28;
const ENOUGH = { frames: 40, ms: 3000, least: 8 };

export class Governor {
  private run: number[] = [];
  private total = 0;

  /** One moving frame took this long. True: step down now. */
  frame(ms: number): boolean {
    this.run.push(ms);
    this.total += ms;
    if (this.run.length < ENOUGH.frames && (this.total < ENOUGH.ms || this.run.length < ENOUGH.least)) return false;
    const middle = this.run.sort((a, b) => a - b)[this.run.length >> 1];
    this.run = [];
    this.total = 0;
    return middle > SLOWEST_MS;
  }
}
