/*
 * The list of technology tracks a student may choose (import, registration, centre allotment, filters, reports).
 * A TrackList never changes after it is built, so one request or import batch uses one list from start to end.
 */

/* One track as a list row. `nameMr` is the LMS's Marathi name; the built-in list has none. */
export interface TrackOption {
  code: string;
  name: string;
  nameMr: string | null;
  /* Other labels the source portals use for the track (matched, never shown as the name). */
  aliases: string[];
}

interface TrackRow extends TrackOption {
  /* false: no longer offered; kept so that students who have it still show its name. */
  isActive: boolean;
}

/* What the LMS sends of a track (mapTrack of the lms-reads module). */
export interface LmsTrackRow {
  entityCode: string;
  code: string;
  name: string;
  nameMr: string | null;
  sortOrder: number | null;
  isActive: boolean;
}

/* fixed: the built-in list. lms: the LMS's list. */
export type TrackSource = 'fixed' | 'lms';

/* The code shape the LMS accepts (lms-api track_ref) and the width of students.trackCode. */
export const TRACK_CODE_MAX = 20;
export const LMS_TRACK_CODE_RE = /^[A-Z0-9-]{2,20}$/;
const NAME_MAX = 120;

export const trackKey = (v: string): string => v.toLowerCase().replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();

export class TrackList {
  private readonly byCode = new Map<string, TrackRow>();
  private readonly byLabel = new Map<string, string>();

  constructor(
    private readonly rows: readonly TrackRow[],
    readonly source: TrackSource,
  ) {
    for (const t of rows) this.byCode.set(t.code, t);
    const offered = rows.filter((t) => t.isActive);
    /* A code always means itself, a name comes before an alias, and the first track in order keeps a shared label. */
    for (const t of offered) this.label(t.code, t.code);
    for (const t of offered) for (const name of [t.name, t.nameMr]) if (name) this.label(name, t.code);
    for (const t of offered) for (const alias of t.aliases) this.label(alias, t.code);
  }

  private label(text: string, code: string): void {
    const key = trackKey(text);
    if (key && !this.byLabel.has(key)) this.byLabel.set(key, code);
  }

  /* The tracks on offer, in order. */
  get options(): TrackOption[] {
    return this.rows.filter((t) => t.isActive).map(({ code, name, nameMr, aliases }) => ({ code, name, nameMr, aliases }));
  }

  /* The code of the track on offer that a source value (code, name or alias) names; null when none does. */
  match(value: string): string | null {
    return this.byLabel.get(trackKey(value)) ?? null;
  }

  /* The name of a known track, on offer or not. */
  nameOf(code: string | null): string | null {
    return (code && this.byCode.get(code)?.name) || null;
  }

  isOffered(code: string): boolean {
    return this.byCode.get(code)?.isActive === true;
  }

  /*
   * The same list that also accepts one code: a student's own track stays valid when the student is edited after the
   * track was withdrawn.
   */
  including(code: string | null): TrackList {
    if (!code || this.isOffered(code)) return this;
    const own = this.byCode.get(code) ?? { code, name: code, nameMr: null, aliases: [], isActive: false };
    return new TrackList([...this.rows.filter((t) => t.code !== code), { ...own, isActive: true }], this.source);
  }
}

/* The twelve approved Module 3 technology tracks, with the external form's labels as aliases (Table 79). */
export const FIXED_TRACKS: readonly TrackOption[] = [
  { code: 'T01', name: 'Data Analytics & Business Intelligence', aliases: ['Data Analytics & Business Intelligence'] },
  { code: 'T02', name: 'Graphic Design & Digital Branding', aliases: ['Graphic Design & Digital Branding'] },
  { code: 'T03', name: 'Web Design & Development', aliases: ['Web Design & Development'] },
  { code: 'T04', name: 'Application Development', aliases: ['Application Development'] },
  { code: 'T05', name: 'IT Infrastructure & Smart Technologies', aliases: ['IT Infrastructure & Smart Technologies'] },
  { code: 'T06', name: 'Retail & E-Commerce Management', aliases: ['Retail & E-Commerce Management'] },
  { code: 'T07', name: 'Cyber Security', aliases: ['Cyber Security'] },
  { code: 'T08', name: 'AI/ML Engineer', aliases: ['AI/ML Engineer', 'AI-ML Engineer'] },
  { code: 'T09', name: 'Data Scientist', aliases: ['Data Scientist'] },
  {
    code: 'T10',
    name: 'Social Media Marketing / Digital Marketing',
    aliases: ['Social Media Marketing / Digital Marketing', 'Social Media & Digital Marketing'],
  },
  { code: 'T11', name: 'Blockchain', aliases: ['Blockchain'] },
  { code: 'T12', name: 'Office Process Automation (OPA)', aliases: ['Office Process Automation (OPA)', 'Office Process Automation'] },
].map((t) => ({ ...t, nameMr: null }));

export const FIXED_TRACK_LIST = new TrackList(
  FIXED_TRACKS.map((t) => ({ ...t, isActive: true })),
  'fixed',
);

/*
 * The source portals' labels of a track that keeps its name in the LMS. Bound to the name, not to the code: a code the
 * LMS gave to another subject must not take over the old subject's labels.
 */
function aliasesOf(name: string): string[] {
  const key = trackKey(name);
  return FIXED_TRACKS.find((t) => [t.name, ...t.aliases].some((label) => trackKey(label) === key))?.aliases ?? [];
}

const byOrder = (a: LmsTrackRow, b: LmsTrackRow): number =>
  (a.sortOrder ?? Number.MAX_SAFE_INTEGER) - (b.sortOrder ?? Number.MAX_SAFE_INTEGER) ||
  a.code.localeCompare(b.code) ||
  a.entityCode.localeCompare(b.entityCode);

/*
 * The LMS's tracks as one list. Two LMS entities of the tenant may own the same code (ERD-1): the code is on offer when
 * any of them offers it, under the name of the first one that does; the other names are accepted as labels.
 */
export function trackListFromLms(rows: readonly LmsTrackRow[]): TrackList {
  const groups = new Map<string, LmsTrackRow[]>();
  for (const r of [...rows].sort(byOrder)) if (LMS_TRACK_CODE_RE.test(r.code)) groups.set(r.code, [...(groups.get(r.code) ?? []), r]);
  const tracks = [...groups.entries()].map(([code, same]): TrackRow => {
    const main = same.find((r) => r.isActive) ?? same[0];
    const name = main.name.trim().slice(0, NAME_MAX) || code;
    const labels = same.filter((r) => r.isActive).flatMap((r) => [r.name, r.nameMr ?? '']);
    const aliases = [...new Set([...labels, ...aliasesOf(name)].map((v) => v.trim()).filter((v) => v && v !== name))];
    return { code, name, nameMr: main.nameMr?.trim() || null, aliases, isActive: same.some((r) => r.isActive) };
  });
  return new TrackList(tracks, 'lms');
}
