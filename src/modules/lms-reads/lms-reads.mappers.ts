import type { PaginationMeta } from '../../utils/api-response';

/*
 * LMS /tenant/v1 answers (snake_case wire names, docs/openapi/tenant-v1.json on lms-api) → the Panel's camelCase
 * shapes (docs/lms-reads/README.md). Mapping is tolerant: a missing field becomes null (or 0 for a count, [] for a
 * list), so an additive LMS change never breaks a screen. A count the LMS may deliberately leave out (the attendance
 * mark sources) becomes null, never 0. Where an existing Panel endpoint already names the same
 * fact, the same field name is used (the centre fields follow /lms/reference/centres: code, name, districtCode,
 * districtName, centreTypeName, isActive, sourceUpdatedAt).
 */

type Wire = Record<string, unknown>;

const obj = (v: unknown): Wire => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Wire) : {});
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const str = (v: unknown): string | null => (typeof v === 'string' ? v : null);
const reqStr = (v: unknown): string => (typeof v === 'string' ? v : '');
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const numOrNull = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const strList = (v: unknown): string[] => arr(v).filter((x): x is string => typeof x === 'string');

export const toCamel = (k: string): string => k.replace(/_([a-z0-9])/g, (_m, c: string) => c.toUpperCase());

/* Deep snake_case → camelCase of the keys, for the summary's open-ended count objects. Values are kept as they are. */
export function camelizeKeys(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(camelizeKeys);
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v as Wire).map(([k, x]) => [toCamel(k), camelizeKeys(x)]));
  return v;
}

/* ------------------------------------------------------------------ paging */

export interface LmsPage {
  items: unknown[];
  page: number;
  pageSize: number;
  total: number;
}

export const readPage = (raw: unknown): LmsPage => {
  const r = obj(raw);
  return { items: arr(r.items), page: num(r.page) || 1, pageSize: num(r.page_size) || 1, total: num(r.total) };
};

/* LMS {page, page_size, total} → the Panel's pagination meta (page, limit, total, totalPages). */
export const toMeta = (p: Pick<LmsPage, 'page' | 'pageSize' | 'total'>): PaginationMeta => ({
  page: p.page,
  limit: p.pageSize,
  total: p.total,
  totalPages: Math.max(1, Math.ceil(p.total / Math.max(1, p.pageSize))),
});

/* ------------------------------------------------------------------ summary */

export interface LmsSummary {
  tenant: { code: string; name: string } | null;
  entity: { code: string; name: string } | null;
  entities: { code: string; name: string }[];
  generatedAt: string | null;
  learners: Record<string, unknown>;
  batches: Record<string, unknown>;
  centresActive: number;
  trainersActive: number;
  attendance: { sessionsScheduled: number; recordsMarked: number; attended: number; attendancePercent: number | null };
  outcomes: Record<string, unknown>;
  byCentre: Record<string, unknown>[];
  byTrack: Record<string, unknown>[];
  byBatch: Record<string, unknown>[];
}

const codeName = (v: unknown, codeKey: string): { code: string; name: string } | null => {
  const o = obj(v);
  const code = str(o[codeKey]) ?? str(o.code);
  return code === null ? null : { code, name: reqStr(o.name) };
};

const rows = (v: unknown) => arr(v).map((x) => camelizeKeys(obj(x)) as Record<string, unknown>);

export function mapSummary(raw: unknown): LmsSummary {
  const r = obj(raw);
  const a = obj(r.attendance);
  return {
    tenant: codeName(r.tenant, 'tenant_code'),
    entity: codeName(r.entity, 'entity_code'),
    entities: arr(r.entities)
      .map((e) => codeName(e, 'entity_code'))
      .filter((e): e is { code: string; name: string } => e !== null),
    generatedAt: str(r.generated_at),
    learners: camelizeKeys(obj(r.learners)) as Record<string, unknown>,
    batches: camelizeKeys(obj(r.batches)) as Record<string, unknown>,
    centresActive: num(r.centres_active),
    trainersActive: num(r.trainers_active),
    attendance: {
      sessionsScheduled: num(a.sessions_scheduled),
      recordsMarked: num(a.records_marked),
      attended: num(a.attended),
      attendancePercent: numOrNull(a.attendance_percent),
    },
    outcomes: camelizeKeys(obj(r.outcomes)) as Record<string, unknown>,
    byCentre: rows(r.by_centre),
    byTrack: rows(r.by_track),
    byBatch: rows(r.by_batch),
  };
}

/* ------------------------------------------------------------------ centres */

export interface LmsCentre {
  code: string;
  name: string;
  districtCode: string | null;
  districtName: string | null;
  centreTypeName: string | null;
  status: string;
  isActive: boolean;
  sourceUpdatedAt: string | null;
  /* ERD-1 (23 Nov 2026): the LMS entity that owns the centre, and the centre's reference details. */
  entityCode: string | null;
  taluka: string | null;
  readinessStatus: string | null;
  maxSeating: number | null;
  computerSystems: number | null;
  tracksOffered: string[];
  divisionCode: string | null;
  divisionName: string | null;
}

export function mapCentre(raw: unknown): LmsCentre {
  const r = obj(raw);
  const status = reqStr(r.status);
  return {
    code: reqStr(r.centre_code),
    name: reqStr(r.name),
    districtCode: str(r.district_code),
    districtName: str(r.district_name),
    centreTypeName: str(r.centre_type),
    status,
    isActive: status.toUpperCase() === 'ACTIVE',
    sourceUpdatedAt: str(r.updated_at),
    entityCode: str(r.entity_code),
    taluka: str(r.taluka),
    readinessStatus: str(r.readiness_status),
    maxSeating: numOrNull(r.max_seating),
    computerSystems: numOrNull(r.computer_systems),
    tracksOffered: strList(r.tracks_offered),
    divisionCode: str(r.division_code),
    divisionName: str(r.division_name),
  };
}

/* ------------------------------------------------------------------ tracks (entity-owned, ERD-1) */

export interface LmsTrack {
  entityCode: string;
  code: string;
  name: string;
  nameMr: string | null;
  sortOrder: number | null;
  status: string;
  isActive: boolean;
  updatedAt: string | null;
}

export function mapTrack(raw: unknown): LmsTrack {
  const r = obj(raw);
  const status = reqStr(r.status);
  return {
    entityCode: reqStr(r.entity_code),
    code: reqStr(r.track_code),
    name: reqStr(r.name),
    nameMr: str(r.name_mr),
    sortOrder: numOrNull(r.sort_order),
    status,
    isActive: status.toUpperCase() === 'ACTIVE',
    updatedAt: str(r.updated_at),
  };
}

/* ------------------------------------------------------------------ courses and curriculum (dynamic LMS) */

export interface LmsCourse {
  code: string;
  /* The LMS entity that owns the course; null when the LMS does not name it. */
  entityCode: string | null;
  status: string;
}

/* The courses of API-100 (`{entities, courses, courses_total, page, page_size}`); its batches and trainers are dropped. */
export function mapCourses(raw: unknown): { items: LmsCourse[]; page: number; pageSize: number; total: number } {
  const r = obj(raw);
  const entityCodes = new Map(arr(r.entities).map((e) => [obj(e).lms_entity_id, str(obj(e).entity_code)]));
  const items = arr(r.courses).map((c) => ({
    code: reqStr(obj(c).course_code),
    entityCode: entityCodes.get(obj(c).lms_entity_id) ?? null,
    status: reqStr(obj(c).status),
  }));
  return { items, page: num(r.page) || 1, pageSize: num(r.page_size) || 1, total: num(r.courses_total) || items.length };
}

/* A text of the LMS: plain, or one per language. `text` is the English one, else the first. */
export interface LmsText {
  text: string;
  languages: Record<string, string>;
}

export function mapText(v: unknown): LmsText | null {
  if (typeof v === 'string') return v.trim() ? { text: v, languages: {} } : null;
  const languages = Object.fromEntries(
    Object.entries(obj(v)).filter((e): e is [string, string] => typeof e[1] === 'string' && e[1].trim() !== ''),
  );
  const text = languages.en ?? Object.values(languages)[0];
  return text === undefined ? null : { text, languages };
}

export interface LmsCurriculumModule {
  moduleNo: number | null;
  trackCode: string | null;
  title: LmsText | null;
  mandatory: boolean | null;
  hours: { core: number | null; trainingMin: number | null; trainingMax: number | null };
  units: {
    code: string | null;
    title: LmsText | null;
    lessons: { title: LmsText | null; type: string | null; required: boolean | null }[];
  }[];
  training: { code: string | null; title: LmsText | null; kind: string | null; hoursMin: number | null; hoursMax: number | null }[];
  assessments: { title: LmsText | null; type: string | null }[];
  gates: { no: number | null; title: LmsText | null }[];
}

export interface LmsCurriculum {
  courseCode: string;
  entityCode: string | null;
  title: LmsText | null;
  languages: string[];
  versionNo: number | null;
  publishedAt: string | null;
  modules: LmsCurriculumModule[];
}

const boolOrNull = (v: unknown): boolean | null => (typeof v === 'boolean' ? v : null);

function mapCurriculumModule(raw: unknown): LmsCurriculumModule {
  const m = obj(raw);
  const h = obj(m.hours);
  return {
    moduleNo: numOrNull(m.module_no),
    trackCode: str(m.track_code),
    title: mapText(m.title),
    mandatory: boolOrNull(m.mandatory),
    hours: { core: numOrNull(h.core), trainingMin: numOrNull(h.training_min), trainingMax: numOrNull(h.training_max) },
    units: arr(m.units)
      .map(obj)
      .map((u) => ({
        code: str(u.code),
        title: mapText(u.title),
        lessons: arr(u.lessons)
          .map(obj)
          .map((l) => ({ title: mapText(l.title), type: str(l.type), required: boolOrNull(l.required) })),
      })),
    training: arr(m.training)
      .map(obj)
      .map((t) => ({
        code: str(t.code),
        title: mapText(t.title),
        kind: str(t.kind),
        hoursMin: numOrNull(t.hours_min),
        hoursMax: numOrNull(t.hours_max),
      })),
    assessments: arr(m.assessments)
      .map(obj)
      .map((a) => ({ title: mapText(a.title), type: str(a.type) })),
    gates: arr(m.gates)
      .map(obj)
      .map((g) => ({ no: numOrNull(g.no), title: mapText(g.title) })),
  };
}

/* `courseCode`: the code asked for, when the answer does not repeat it. */
export function mapCurriculum(raw: unknown, courseCode: string): LmsCurriculum {
  const r = obj(raw);
  return {
    courseCode: str(r.course_code) ?? courseCode,
    entityCode: str(r.entity_code),
    title: mapText(r.title),
    languages: strList(r.languages),
    versionNo: numOrNull(r.version_no),
    publishedAt: str(r.published_at),
    modules: arr(r.modules).map(mapCurriculumModule),
  };
}

/* ------------------------------------------------------------------ districts (entity-owned, ERD-1) */

export interface LmsDistrict {
  entityCode: string;
  code: string;
  nameEn: string;
  nameMr: string | null;
  divisionCode: string | null;
  divisionName: string | null;
  status: string;
  isActive: boolean;
  updatedAt: string | null;
}

export function mapDistrict(raw: unknown): LmsDistrict {
  const r = obj(raw);
  const status = reqStr(r.status);
  return {
    entityCode: reqStr(r.entity_code),
    code: reqStr(r.district_code),
    nameEn: reqStr(r.name_en),
    nameMr: str(r.name_mr),
    divisionCode: str(r.division_code),
    divisionName: str(r.division_name),
    status,
    isActive: status.toUpperCase() === 'ACTIVE',
    updatedAt: str(r.updated_at),
  };
}

/* ------------------------------------------------------------------ batches */

export interface LmsBatch {
  id: string;
  code: string;
  entityCode: string;
  courseCode: string;
  centreCode: string;
  centreName: string;
  trackCode: string | null;
  startDate: string | null;
  endDate: string | null;
  /* The batch mode as the LMS sends it: OFFLINE, ONLINE or HYBRID, passed through unchanged. */
  deliveryMode: string | null;
  status: string;
  capacity: number | null;
  learnersEnrolled: number;
  learnersActive: number;
  learnersCompleted: number;
  learnersWithdrawn: number;
  updatedAt: string | null;
}

export function mapBatch(raw: unknown): LmsBatch {
  const r = obj(raw);
  return {
    id: reqStr(r.batch_id),
    code: reqStr(r.batch_code),
    entityCode: reqStr(r.entity_code),
    courseCode: reqStr(r.course_code),
    centreCode: reqStr(r.centre_code),
    centreName: reqStr(r.centre_name),
    trackCode: str(r.track_code),
    startDate: str(r.start_date),
    endDate: str(r.end_date),
    deliveryMode: str(r.delivery_mode),
    status: reqStr(r.status),
    capacity: numOrNull(r.capacity),
    learnersEnrolled: num(r.learners_enrolled),
    learnersActive: num(r.learners_active),
    learnersCompleted: num(r.learners_completed),
    learnersWithdrawn: num(r.learners_withdrawn),
    updatedAt: str(r.updated_at),
  };
}

/* ------------------------------------------------------------------ class sessions */

export interface LmsSession {
  id: string;
  batchCode: string;
  centreCode: string;
  entityCode: string;
  title: string | null;
  moduleNo: number | null;
  startsAt: string | null;
  endsAt: string | null;
  deliveryMode: string | null;
  attendanceMode: string | null;
  status: string;
  trainerCode: string | null;
  attendance: { present: number; late: number; absent: number; excused: number };
  updatedAt: string | null;
}

export function mapSession(raw: unknown): LmsSession {
  const r = obj(raw);
  return {
    id: reqStr(r.session_id),
    batchCode: reqStr(r.batch_code),
    centreCode: reqStr(r.centre_code),
    entityCode: reqStr(r.entity_code),
    title: str(r.title),
    moduleNo: numOrNull(r.module_no),
    startsAt: str(r.starts_at),
    endsAt: str(r.ends_at),
    deliveryMode: str(r.delivery_mode),
    attendanceMode: str(r.attendance_mode),
    status: reqStr(r.status),
    trainerCode: str(r.trainer_code),
    attendance: {
      present: num(r.attendance_present),
      late: num(r.attendance_late),
      absent: num(r.attendance_absent),
      excused: num(r.attendance_excused),
    },
    updatedAt: str(r.updated_at),
  };
}

/* ------------------------------------------------------------------ live sessions (API-110) */

export interface LmsLiveSession {
  id: string;
  batchCode: string;
  centreCode: string;
  deliveryMode: string | null;
  trainerCode: string | null;
  trainerName: string | null;
  topic: string | null;
  startsAt: string | null;
  endsAt: string | null;
  status: string;
  inProgress: boolean;
  enrolled: number;
  present: number;
  late: number;
}

export interface LmsLiveSessions {
  asOf: string | null;
  date: string | null;
  items: LmsLiveSession[];
}

export function mapLiveSession(raw: unknown): LmsLiveSession {
  const r = obj(raw);
  return {
    id: reqStr(r.session_id),
    batchCode: reqStr(r.batch_code),
    centreCode: reqStr(r.centre_code),
    deliveryMode: str(r.delivery_mode),
    trainerCode: str(r.trainer_code),
    trainerName: str(r.trainer_name),
    topic: str(r.topic),
    startsAt: str(r.starts_at),
    endsAt: str(r.ends_at),
    status: reqStr(r.status),
    inProgress: r.in_progress === true,
    enrolled: num(r.enrolled),
    present: num(r.present),
    late: num(r.late),
  };
}

export function mapLiveSessions(raw: unknown): LmsLiveSessions {
  const r = obj(raw);
  return { asOf: str(r.as_of), date: str(r.date), items: arr(r.items).map(mapLiveSession) };
}

/* ------------------------------------------------------------------ trainers */

export interface LmsTrainer {
  id: string;
  code: string;
  displayName: string;
  status: string;
  entityCode: string;
  centreCodes: string[];
  batchCodes: string[];
  updatedAt: string | null;
}

export function mapTrainer(raw: unknown): LmsTrainer {
  const r = obj(raw);
  return {
    id: reqStr(r.trainer_id),
    code: reqStr(r.trainer_code),
    displayName: reqStr(r.display_name),
    status: reqStr(r.status),
    entityCode: reqStr(r.entity_code),
    centreCodes: strList(r.centre_codes),
    batchCodes: strList(r.batch_codes),
    updatedAt: str(r.updated_at),
  };
}

/* ------------------------------------------------------------------ attendance */

export interface LmsAttendanceRow {
  code: string;
  batches: number;
  sessionsHeld: number;
  present: number;
  late: number;
  absent: number;
  excused: number;
  /*
   * How the marks were made. null when the LMS leaves them out (REPORTS_HIDE_MARK_SOURCE on the LMS, decision TC-7):
   * hidden is not zero, so the Panel shows "—" rather than 0.
   */
  selfCheckIns: number | null;
  geoCheckIns: number | null;
  selfies: number | null;
  groupPhotos: number;
}

export interface LmsAttendance {
  groupBy: string;
  dateFrom: string | null;
  dateTo: string | null;
  items: LmsAttendanceRow[];
}

export function mapAttendance(raw: unknown): LmsAttendance {
  const r = obj(raw);
  return {
    groupBy: reqStr(r.group_by),
    dateFrom: str(r.date_from),
    dateTo: str(r.date_to),
    items: arr(r.items).map((x) => {
      const i = obj(x);
      return {
        code: reqStr(i.code),
        batches: num(i.batches),
        sessionsHeld: num(i.sessions_held),
        present: num(i.present),
        late: num(i.late),
        absent: num(i.absent),
        excused: num(i.excused),
        selfCheckIns: numOrNull(i.self_check_ins),
        geoCheckIns: numOrNull(i.geo_check_ins),
        selfies: numOrNull(i.selfies),
        groupPhotos: num(i.group_photos),
      };
    }),
  };
}

/* ================================================================== MT-66 reads (tenant-api.md §2b, 2 Dec 2026) */
/*
 * Strictly null-preserving: every count, percentage, date and code the LMS leaves out (or sends as null) stays null,
 * never 0, so a screen shows "—" for "not reported" and a real 0 only when the LMS said 0. Lists stay [] when absent.
 */

const plainText = (v: unknown): string | null => mapText(v)?.text ?? null;

/* ------------------------------------------------------------------ batch detail */

export interface LmsBatchTrainer {
  trainerCode: string | null;
  displayName: string | null;
  role: string | null;
  assignedAt: string | null;
}

export interface LmsBatchDetail {
  id: string | null;
  code: string | null;
  entityCode: string | null;
  courseCode: string | null;
  courseTitle: LmsText | null;
  centreCode: string | null;
  centreName: string | null;
  trackCode: string | null;
  startDate: string | null;
  endDate: string | null;
  module3StartDate: string | null;
  deliveryMode: string | null;
  status: string | null;
  acceptsEnrolment: boolean | null;
  capacity: number | null;
  learnersEnrolled: number | null;
  learnersActive: number | null;
  learnersCompleted: number | null;
  learnersWithdrawn: number | null;
  trainers: LmsBatchTrainer[];
  updatedAt: string | null;
}

export function mapBatchDetail(raw: unknown): LmsBatchDetail {
  const r = obj(raw);
  return {
    id: str(r.batch_id),
    code: str(r.batch_code),
    entityCode: str(r.entity_code),
    courseCode: str(r.course_code),
    courseTitle: mapText(r.course_title),
    centreCode: str(r.centre_code),
    centreName: str(r.centre_name),
    trackCode: str(r.track_code),
    startDate: str(r.start_date),
    endDate: str(r.end_date),
    module3StartDate: str(r.module_3_start_date),
    deliveryMode: str(r.delivery_mode),
    status: str(r.status),
    acceptsEnrolment: boolOrNull(r.accepts_enrolment),
    capacity: numOrNull(r.capacity),
    learnersEnrolled: numOrNull(r.learners_enrolled),
    learnersActive: numOrNull(r.learners_active),
    learnersCompleted: numOrNull(r.learners_completed),
    learnersWithdrawn: numOrNull(r.learners_withdrawn),
    trainers: arr(r.trainers)
      .map(obj)
      .map((t) => ({
        trainerCode: str(t.trainer_code),
        displayName: str(t.display_name),
        role: str(t.role),
        assignedAt: str(t.assigned_at),
      })),
    updatedAt: str(r.updated_at),
  };
}

/* ------------------------------------------------------------------ trainer detail */

export interface LmsTrainerDetail {
  id: string | null;
  code: string | null;
  displayName: string | null;
  status: string | null;
  entityCode: string | null;
  centreCodes: string[];
  batchCodes: string[];
  centres: { code: string | null; name: string | null; districtCode: string | null }[];
  batches: {
    batchCode: string | null;
    role: string | null;
    status: string | null;
    startDate: string | null;
    endDate: string | null;
    assignedAt: string | null;
  }[];
  /* null when the LMS sends no session counts. */
  sessions: {
    taken: number | null;
    upcoming: number | null;
    notHeld: number | null;
    cancelled: number | null;
    lastTakenAt: string | null;
  } | null;
  updatedAt: string | null;
}

export function mapTrainerDetail(raw: unknown): LmsTrainerDetail {
  const r = obj(raw);
  const s = r.sessions && typeof r.sessions === 'object' ? obj(r.sessions) : null;
  return {
    id: str(r.trainer_id),
    code: str(r.trainer_code),
    displayName: str(r.display_name),
    status: str(r.status),
    entityCode: str(r.entity_code),
    centreCodes: strList(r.centre_codes),
    batchCodes: strList(r.batch_codes),
    centres: arr(r.centres)
      .map(obj)
      .map((c) => ({ code: str(c.centre_code), name: str(c.name), districtCode: str(c.district_code) })),
    batches: arr(r.batches)
      .map(obj)
      .map((b) => ({
        batchCode: str(b.batch_code),
        role: str(b.role),
        status: str(b.status),
        startDate: str(b.start_date),
        endDate: str(b.end_date),
        assignedAt: str(b.assigned_at),
      })),
    sessions: s
      ? {
          taken: numOrNull(s.taken),
          upcoming: numOrNull(s.upcoming),
          notHeld: numOrNull(s.not_held),
          cancelled: numOrNull(s.cancelled),
          lastTakenAt: str(s.last_taken_at),
        }
      : null,
    updatedAt: str(r.updated_at),
  };
}

/* ------------------------------------------------------------------ ToT batches (L-39) */

export interface LmsTotRecord {
  trainerCode: string | null;
  displayName: string | null;
  status: string | null;
  daysDone: number | null;
  score: number | null;
  resultSetAt: string | null;
}

export interface LmsTotBatch {
  id: string | null;
  entityCode: string | null;
  title: string | null;
  deliveryMode: string | null;
  firstDay: string | null;
  lastDay: string | null;
  daysTotal: number | null;
  status: string | null;
  nominated: number | null;
  completed: number | null;
  notCleared: number | null;
  records: LmsTotRecord[];
  updatedAt: string | null;
}

export function mapTotBatch(raw: unknown): LmsTotBatch {
  const r = obj(raw);
  return {
    id: str(r.tot_batch_id),
    entityCode: str(r.entity_code),
    title: plainText(r.title),
    deliveryMode: str(r.delivery_mode),
    firstDay: str(r.first_day),
    lastDay: str(r.last_day),
    daysTotal: numOrNull(r.days_total),
    status: str(r.status),
    nominated: numOrNull(r.nominated),
    completed: numOrNull(r.completed),
    notCleared: numOrNull(r.not_cleared),
    records: arr(r.records)
      .map(obj)
      .map((x) => ({
        trainerCode: str(x.trainer_code),
        displayName: str(x.display_name),
        status: str(x.status),
        daysDone: numOrNull(x.days_done),
        score: numOrNull(x.score),
        resultSetAt: str(x.result_set_at),
      })),
    updatedAt: str(r.updated_at),
  };
}

/* ------------------------------------------------------------------ learner-level rows and the Panel's register */

/*
 * The Panel's own register entry of a learner row, joined on external_student_id = students.id:
 * MATCHED (name and code from the register), NOT_IN_REGISTER (no id, or no live student with it),
 * HIDDEN (the user may not open the student register; the learner code is shown alone).
 */
export type RegisterMatch = 'MATCHED' | 'NOT_IN_REGISTER' | 'HIDDEN';

export interface LmsLearnerRef {
  entityCode: string | null;
  externalStudentId: string | null;
  learnerCode: string | null;
  registerMatch: RegisterMatch;
  studentName: string | null;
  studentCode: string | null;
}

/* The LMS part of a learner reference; the register part is filled in by the service. */
const learnerRef = (r: Wire): LmsLearnerRef => ({
  entityCode: str(r.entity_code),
  externalStudentId: str(r.external_student_id),
  learnerCode: str(r.learner_code),
  registerMatch: 'NOT_IN_REGISTER',
  studentName: null,
  studentCode: null,
});

/* ------------------------------------------------------------------ progress */

/* Per batch and module (no external_student_id). */
export interface LmsProgressRow {
  entityCode: string | null;
  batchCode: string | null;
  centreCode: string | null;
  trackCode: string | null;
  moduleNo: number | null;
  learners: number | null;
  notStarted: number | null;
  inProgress: number | null;
  completed: number | null;
  completionPct: number | null;
  avgProgressPct: number | null;
  avgAttendancePct: number | null;
  updatedAt: string | null;
}

export function mapProgressRow(raw: unknown): LmsProgressRow {
  const r = obj(raw);
  return {
    entityCode: str(r.entity_code),
    batchCode: str(r.batch_code),
    centreCode: str(r.centre_code),
    trackCode: str(r.track_code),
    moduleNo: numOrNull(r.module_no),
    learners: numOrNull(r.learners),
    notStarted: numOrNull(r.not_started),
    inProgress: numOrNull(r.in_progress),
    completed: numOrNull(r.completed),
    completionPct: numOrNull(r.completion_pct),
    avgProgressPct: numOrNull(r.avg_progress_pct),
    avgAttendancePct: numOrNull(r.avg_attendance_pct),
    updatedAt: str(r.updated_at),
  };
}

/* The module rows of one learner's current enrolment (with external_student_id). */
export interface LmsLearnerProgressRow extends LmsLearnerRef {
  batchCode: string | null;
  enrolmentStatus: string | null;
  moduleNo: number | null;
  trackCode: string | null;
  status: string | null;
  progressPct: number | null;
  attendancePct: number | null;
  startedAt: string | null;
  completedAt: string | null;
  updatedAt: string | null;
}

export function mapLearnerProgressRow(raw: unknown): LmsLearnerProgressRow {
  const r = obj(raw);
  return {
    ...learnerRef(r),
    batchCode: str(r.batch_code),
    enrolmentStatus: str(r.enrolment_status),
    moduleNo: numOrNull(r.module_no),
    trackCode: str(r.track_code),
    status: str(r.status),
    progressPct: numOrNull(r.progress_pct),
    attendancePct: numOrNull(r.attendance_pct),
    startedAt: str(r.started_at),
    completedAt: str(r.completed_at),
    updatedAt: str(r.updated_at),
  };
}

/* ------------------------------------------------------------------ learners (lifecycle, at-risk) */

export interface LmsLearner extends LmsLearnerRef {
  learnerStatus: string | null;
  accountStatus: string | null;
  activatedAt: string | null;
  enrolmentStatus: string | null;
  enrolledAt: string | null;
  enrolmentActivatedAt: string | null;
  enrolmentEndedAt: string | null;
  batchCode: string | null;
  centreCode: string | null;
  trackCode: string | null;
  courseCode: string | null;
  /* Staff-side only (never shown to learners): the at-risk indicators in force. */
  atRisk: { reasonCode: string | null; raisedAt: string | null }[];
  updatedAt: string | null;
}

export function mapLearner(raw: unknown): LmsLearner {
  const r = obj(raw);
  return {
    ...learnerRef(r),
    learnerStatus: str(r.learner_status),
    accountStatus: str(r.account_status),
    activatedAt: str(r.activated_at),
    enrolmentStatus: str(r.enrolment_status),
    enrolledAt: str(r.enrolled_at),
    enrolmentActivatedAt: str(r.enrolment_activated_at),
    enrolmentEndedAt: str(r.enrolment_ended_at),
    batchCode: str(r.batch_code),
    centreCode: str(r.centre_code),
    trackCode: str(r.track_code),
    courseCode: str(r.course_code),
    atRisk: arr(r.at_risk)
      .map(obj)
      .map((a) => ({ reasonCode: str(a.reason_code), raisedAt: str(a.raised_at) })),
    updatedAt: str(r.updated_at),
  };
}

/* ------------------------------------------------------------------ assessment results */

export interface LmsAssessmentResult extends LmsLearnerRef {
  batchCode: string | null;
  enrolmentStatus: string | null;
  moduleNo: number | null;
  assessmentsAttempted: number | null;
  attemptsSubmitted: number | null;
  resultsReleased: number | null;
  lastSubmittedAt: string | null;
  /* null without a counted record. Bands as the LMS names them (band1 … band5); no score, no pass / fail label. */
  competencyBandSummary: { componentsBanded: number | null; bands: Record<string, number | null> } | null;
  updatedAt: string | null;
}

export function mapAssessmentResult(raw: unknown): LmsAssessmentResult {
  const r = obj(raw);
  const c = r.competency_band_summary && typeof r.competency_band_summary === 'object' ? obj(r.competency_band_summary) : null;
  return {
    ...learnerRef(r),
    batchCode: str(r.batch_code),
    enrolmentStatus: str(r.enrolment_status),
    moduleNo: numOrNull(r.module_no),
    assessmentsAttempted: numOrNull(r.assessments_attempted),
    attemptsSubmitted: numOrNull(r.attempts_submitted),
    resultsReleased: numOrNull(r.results_released),
    lastSubmittedAt: str(r.last_submitted_at),
    competencyBandSummary: c
      ? {
          componentsBanded: numOrNull(c.components_banded),
          bands: Object.fromEntries(Object.entries(obj(c.bands)).map(([k, v]) => [toCamel(k), numOrNull(v)])),
        }
      : null,
    updatedAt: str(r.updated_at),
  };
}

/* ------------------------------------------------------------------ certificates */

export interface LmsCertificate extends LmsLearnerRef {
  batchCode: string | null;
  centreCode: string | null;
  districtCode: string | null;
  trackCode: string | null;
  enrolmentStatus: string | null;
  state: string | null;
  completionStatus: string | null;
  eligibleAt: string | null;
  approvedAt: string | null;
  certificateStatus: string | null;
  certificateNo: string | null;
  issueDate: string | null;
  issuedAt: string | null;
  updatedAt: string | null;
}

export function mapCertificate(raw: unknown): LmsCertificate {
  const r = obj(raw);
  return {
    ...learnerRef(r),
    batchCode: str(r.batch_code),
    centreCode: str(r.centre_code),
    districtCode: str(r.district_code),
    trackCode: str(r.track_code),
    enrolmentStatus: str(r.enrolment_status),
    state: str(r.state),
    completionStatus: str(r.completion_status),
    eligibleAt: str(r.eligible_at),
    approvedAt: str(r.approved_at),
    certificateStatus: str(r.certificate_status),
    certificateNo: str(r.certificate_no),
    issueDate: str(r.issue_date),
    issuedAt: str(r.issued_at),
    updatedAt: str(r.updated_at),
  };
}
