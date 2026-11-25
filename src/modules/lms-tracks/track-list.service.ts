import { env } from '../../config/env.config';
import { logger } from '../../observability/logger';
import { FIXED_TRACK_LIST, trackListFromLms, type LmsTrackRow, type TrackList } from './track-list';

/* How long a failed read is not repeated: meanwhile the fallback list answers at once. */
export const TRACKS_RETRY_MS = 30_000;

/*
 * Where the list is read from. `version` changes when every cached LMS answer was dropped or the LMS link changed. This
 * module depends on no other one: the composition root (src/routes.ts) connects the lms-reads service.
 */
export interface TrackListSource {
  version(): number;
  read(): Promise<{ rows: LmsTrackRow[]; fetchedAt: Date }>;
}

const NOT_CONNECTED: TrackListSource = {
  version: () => 0,
  read: async () => {
    throw new Error('No LMS source is connected');
  },
};

/*
 * The track list in force.
 *
 * DYNAMIC_MODULES_ENABLED off (default): the built-in list, and nothing is read. On: the LMS's list, read through the
 * lms-reads client, which caches it for LMS_READS_CACHE_SECONDS; it is dropped earlier when the LMS reads cache is
 * cleared ("Show live LMS data" switched on) or the LMS link settings change.
 *
 * The LMS cannot be used (unreachable, refused, reads switched off, or no track on offer): the last list this process
 * read, else the built-in list. The next attempt is made after TRACKS_RETRY_MS, in the background, so only the first
 * request of an outage waits for the LMS. load() never fails.
 */
export class TrackListService {
  private version?: number;
  private list?: TrackList;
  private fetchedAt = 0;
  private failedAt?: number;
  private pending?: Promise<TrackList>;

  constructor(
    private source: TrackListSource = NOT_CONNECTED,
    private readonly enabled: () => boolean = () => env.DYNAMIC_MODULES_ENABLED,
    private readonly now: () => number = Date.now,
  ) {}

  connect(source: TrackListSource): void {
    this.source = source;
    this.version = undefined;
  }

  async load(): Promise<TrackList> {
    if (!this.enabled()) return FIXED_TRACK_LIST;
    const version = this.source.version();
    if (version !== this.version) {
      this.version = version;
      this.list = undefined;
      this.fetchedAt = 0;
      this.failedAt = undefined;
      this.pending = undefined;
    }
    if (this.failedAt !== undefined) {
      if (this.now() - this.failedAt >= TRACKS_RETRY_MS) void this.refresh();
      return this.fallback();
    }
    return this.refresh();
  }

  private fallback(): TrackList {
    return this.list ?? FIXED_TRACK_LIST;
  }

  /* One read at a time; never rejects. */
  private refresh(): Promise<TrackList> {
    const pending = (this.pending ??= this.read().finally(() => {
      if (this.pending === pending) this.pending = undefined;
    }));
    return pending;
  }

  private async read(): Promise<TrackList> {
    const version = this.version;
    try {
      const { rows, fetchedAt } = await this.source.read();
      if (this.list && this.fetchedAt === fetchedAt.getTime()) {
        this.failedAt = undefined;
        return this.list;
      }
      const list = trackListFromLms(rows);
      if (!list.options.length) throw new Error('The LMS offers no track');
      /* The link changed while this answer was on its way: it is not stored. */
      if (version !== this.version) return list;
      if (this.failedAt !== undefined) logger.info({ tracks: list.options.length }, 'LMS track list is available again');
      this.list = list;
      this.fetchedAt = fetchedAt.getTime();
      this.failedAt = undefined;
      return list;
    } catch (err) {
      if (version === this.version) {
        if (this.failedAt === undefined) {
          const e = err as { code?: unknown; message?: unknown };
          logger.warn(
            { code: e.code, reason: e.message, fallback: this.list ? 'last LMS list' : 'built-in list' },
            'LMS track list cannot be read',
          );
        }
        this.failedAt = this.now();
      }
      return this.fallback();
    }
  }
}

export const trackListService = new TrackListService();
