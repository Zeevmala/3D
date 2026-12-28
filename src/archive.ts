import { EtagMismatch, FetchSource, type RangeResponse, type Source } from 'pmtiles';

/** What names the content in an ETag. GitHub Pages writes `"<time>-<size>"`, both in hex, and its servers disagree on the time. */
const sizeOf = (etag?: string): string | undefined => etag?.replace(/^"[\da-f]+-(?=[\da-f]+"$)/, '"');

/**
 * A PMTiles archive on GitHub Pages.
 *
 * The reader refuses bytes whose ETag differs from the header's, because offsets from one build of an archive mean
 * nothing in another. But GitHub's servers give one and the same file different time stamps, so a map that talks to
 * two of them lost tiles. Here the size alone decides: another size is another build, and the reader starts over.
 */
export class ArchiveSource implements Source {
  private readonly file: FetchSource;
  constructor(url: string) {
    this.file = new FetchSource(url);
  }
  getKey(): string {
    return this.file.getKey();
  }
  async getBytes(offset: number, length: number, signal?: AbortSignal, etag?: string): Promise<RangeResponse> {
    const answer = await this.file.getBytes(offset, length, signal);
    const size = sizeOf(answer.etag);
    if (etag && size && size !== etag) {
      // As the library does: from here on past the browser's cache, which may still hold the older build.
      this.file.mustReload = true;
      throw new EtagMismatch('The archive has changed');
    }
    return { ...answer, etag: size };
  }
}
