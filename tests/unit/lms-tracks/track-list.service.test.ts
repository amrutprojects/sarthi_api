import { FIXED_TRACK_LIST, type LmsTrackRow } from '../../../src/modules/lms-tracks/track-list';
import { TrackListService, TRACKS_RETRY_MS } from '../../../src/modules/lms-tracks/track-list.service';

const rowsOf = (...codes: string[]): LmsTrackRow[] =>
  codes.map((code) => ({ entityCode: 'E1', code, name: `Track ${code}`, nameMr: null, sortOrder: null, isActive: true }));
const codes = async (s: TrackListService) => (await s.load()).options.map((t) => t.code);
const settle = () => new Promise((r) => setImmediate(r));

function setup(over: { enabled?: boolean; rows?: LmsTrackRow[] } = {}) {
  const state = {
    enabled: over.enabled ?? true,
    version: 1,
    rows: over.rows ?? rowsOf('NEW-1'),
    fetchedAt: new Date(1),
    fail: false,
    now: 0,
    reads: 0,
  };
  const service = new TrackListService(
    {
      version: () => state.version,
      read: async () => {
        state.reads++;
        if (state.fail) throw Object.assign(new Error('The LMS could not be reached'), { code: 'LMS_UNREACHABLE' });
        return { rows: state.rows, fetchedAt: state.fetchedAt };
      },
    },
    () => state.enabled,
    () => state.now,
  );
  return { state, service };
}

describe('the track list in force', () => {
  it('switch off: the built-in list, and nothing is read', async () => {
    const { state, service } = setup({ enabled: false });
    expect(await service.load()).toBe(FIXED_TRACK_LIST);
    expect(state.reads).toBe(0);
  });

  it('switch on: the list of the LMS, built again only when the LMS was read again', async () => {
    const { state, service } = setup();
    const first = await service.load();
    expect(first.source).toBe('lms');
    expect(await service.load()).toBe(first);
    state.rows = rowsOf('NEW-1', 'NEW-2');
    state.fetchedAt = new Date(2);
    expect(await codes(service)).toEqual(['NEW-1', 'NEW-2']);
  });

  it('concurrent requests share one read', async () => {
    const { state, service } = setup();
    await Promise.all([service.load(), service.load(), service.load()]);
    expect(state.reads).toBe(1);
  });

  it('LMS never reached: the built-in list; the next try is made after the retry time, in the background', async () => {
    const { state, service } = setup();
    state.fail = true;
    expect(await service.load()).toBe(FIXED_TRACK_LIST);
    expect(await service.load()).toBe(FIXED_TRACK_LIST);
    expect(state.reads).toBe(1);

    state.fail = false;
    state.now = TRACKS_RETRY_MS;
    /* Not waited for: this request still gets the fallback, the next one the LMS's list. */
    expect(await service.load()).toBe(FIXED_TRACK_LIST);
    await settle();
    expect(await codes(service)).toEqual(['NEW-1']);
  });

  it('LMS lost after a good read: the last list stays', async () => {
    const { state, service } = setup();
    const good = await service.load();
    state.fail = true;
    expect(await service.load()).toBe(good);
    state.now = TRACKS_RETRY_MS * 5;
    expect(await service.load()).toBe(good);
  });

  it.each([
    ['no track at all', []],
    ['only withdrawn tracks', rowsOf('X-1').map((r) => ({ ...r, isActive: false }))],
  ])('an LMS with %s cannot empty the list', async (_name, rows) => {
    const { service } = setup({ rows });
    expect(await service.load()).toBe(FIXED_TRACK_LIST);
  });

  it('is read again when the cached answers were dropped or the link changed, and forgets the old list', async () => {
    const { state, service } = setup();
    await service.load();
    state.fail = true;
    state.version = 2;
    expect(await service.load()).toBe(FIXED_TRACK_LIST);
    state.fail = false;
    state.version = 3;
    state.rows = rowsOf('NEW-9');
    expect(await codes(service)).toEqual(['NEW-9']);
  });

  it('switched off again: the built-in list at once', async () => {
    const { state, service } = setup();
    await service.load();
    state.enabled = false;
    expect(await service.load()).toBe(FIXED_TRACK_LIST);
  });

  it('not connected (a script without the API): the built-in list', async () => {
    expect(await new TrackListService(undefined, () => true).load()).toBe(FIXED_TRACK_LIST);
  });

  it('a newly connected source is read', async () => {
    const { service } = setup();
    await service.load();
    service.connect({ version: () => 1, read: async () => ({ rows: rowsOf('NEW-5'), fetchedAt: new Date(9) }) });
    expect(await codes(service)).toEqual(['NEW-5']);
  });
});
