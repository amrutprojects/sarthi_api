import { FIXED_TRACK_LIST, FIXED_TRACKS, trackListFromLms, type LmsTrackRow } from '../../../src/modules/lms-tracks/track-list';

const row = (over: Partial<LmsTrackRow>): LmsTrackRow => ({
  entityCode: 'E1',
  code: 'T03',
  name: 'Web Design & Development',
  nameMr: null,
  sortOrder: null,
  isActive: true,
  ...over,
});

describe('the built-in track list', () => {
  it('is T01 to T12 in order, every one on offer', () => {
    expect(FIXED_TRACK_LIST.source).toBe('fixed');
    expect(FIXED_TRACK_LIST.options.map((t) => t.code)).toEqual(Array.from({ length: 12 }, (_, i) => `T${String(i + 1).padStart(2, '0')}`));
  });

  it('matches code, name and the source portals’ labels, ignoring case, spaces and &amp;', () => {
    for (const t of FIXED_TRACKS) for (const label of [t.code, t.name, ...t.aliases]) expect(FIXED_TRACK_LIST.match(label)).toBe(t.code);
    expect(FIXED_TRACK_LIST.match('  ai-ml   engineer ')).toBe('T08');
    expect(FIXED_TRACK_LIST.match('Web Design &amp; Development')).toBe('T03');
    expect(FIXED_TRACK_LIST.match('Cooking')).toBeNull();
    expect(FIXED_TRACK_LIST.match('')).toBeNull();
  });
});

describe('the list of the LMS', () => {
  it('follows the LMS’s order, names and codes, beyond twelve and beyond T01–T12', () => {
    const rows = Array.from({ length: 20 }, (_, i) => row({ code: `TR-${i + 1}`, name: `Track ${i + 1}`, sortOrder: 20 - i }));
    const list = trackListFromLms(rows);
    expect(list.source).toBe('lms');
    expect(list.options).toHaveLength(20);
    expect(list.options[0]).toEqual({ code: 'TR-20', name: 'Track 20', nameMr: null, aliases: [] });
    expect(list.match('T03')).toBeNull();
    expect(list.isOffered('TR-5')).toBe(true);
  });

  it('puts tracks without an order last, by code', () => {
    const list = trackListFromLms([row({ code: 'B2' }), row({ code: 'A2' }), row({ code: 'Z9', sortOrder: 1 })]);
    expect(list.options.map((t) => t.code)).toEqual(['Z9', 'A2', 'B2']);
  });

  it('a withdrawn track is not on offer and not matched, but keeps its name', () => {
    const list = trackListFromLms([row({}), row({ code: 'T05', name: 'IT Infrastructure', isActive: false })]);
    expect(list.options.map((t) => t.code)).toEqual(['T03']);
    expect(list.match('IT Infrastructure')).toBeNull();
    expect(list.match('T05')).toBeNull();
    expect(list.isOffered('T05')).toBe(false);
    expect(list.nameOf('T05')).toBe('IT Infrastructure');
    expect(list.nameOf('T77')).toBeNull();
    expect(list.nameOf(null)).toBeNull();
  });

  it('matches the Marathi name, and the portals’ labels of a track that kept its name', () => {
    const list = trackListFromLms([row({ code: 'AI', name: 'AI/ML Engineer', nameMr: 'एआय अभियंता' })]);
    expect(list.match('एआय अभियंता')).toBe('AI');
    expect(list.match('AI-ML Engineer')).toBe('AI');
    expect(list.options[0].nameMr).toBe('एआय अभियंता');
  });

  it('a code the LMS gave to another subject does not take over the old subject’s labels', () => {
    const list = trackListFromLms([row({ code: 'T08', name: 'Tailoring' })]);
    expect(list.match('AI-ML Engineer')).toBeNull();
    expect(list.match('AI/ML Engineer')).toBeNull();
    expect(list.match('Tailoring')).toBe('T08');
  });

  it('one code of two entities is one track: on offer when either offers it, under the first name on offer', () => {
    const list = trackListFromLms([
      row({ entityCode: 'E2', name: 'Web (E2)' }),
      row({ entityCode: 'E1', name: 'Old web', isActive: false }),
      row({ entityCode: 'E3', name: 'Web (E3)' }),
    ]);
    expect(list.options).toHaveLength(1);
    expect(list.options[0]).toMatchObject({ code: 'T03', name: 'Web (E2)' });
    expect(list.match('Web (E3)')).toBe('T03');
    expect(list.match('Old web')).toBeNull();
  });

  it('a code always means itself, whatever another track is called', () => {
    const list = trackListFromLms([row({ code: 'A1', name: 'B1', sortOrder: 1 }), row({ code: 'B1', name: 'Other', sortOrder: 2 })]);
    expect(list.match('B1')).toBe('B1');
  });

  it('leaves out codes the register cannot hold and gives a nameless track its code', () => {
    const list = trackListFromLms([
      row({ code: 'x'.repeat(30) }),
      row({ code: 'has space' }),
      row({ code: '' }),
      row({ code: 'OK-1', name: ' ' }),
    ]);
    expect(list.options).toEqual([{ code: 'OK-1', name: 'OK-1', nameMr: null, aliases: [] }]);
  });
});

describe('including a student’s own track', () => {
  const list = trackListFromLms([row({}), row({ code: 'T05', name: 'IT Infrastructure', isActive: false })]);
  it('accepts a withdrawn and even an unknown code, without changing the list', () => {
    expect(list.including('T05').match('T05')).toBe('T05');
    expect(list.including('OLD-9').match('OLD-9')).toBe('OLD-9');
    expect(list.including('T05').match('OLD-9')).toBeNull();
    expect(list.match('T05')).toBeNull();
  });
  it('is the same list when there is nothing to add', () => {
    expect(list.including(null)).toBe(list);
    expect(list.including('T03')).toBe(list);
  });
});
