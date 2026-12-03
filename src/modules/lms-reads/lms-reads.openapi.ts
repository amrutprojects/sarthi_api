import { z } from 'zod';
import { documentEndpoint, envelope, pagedEnvelope, registry } from '../../shared/openapi/registry';
import { LIVE_DATA_SETTING_PERMISSIONS as S, LMS_READ_ANY, LMS_READ_PERMISSIONS as P } from './lms-reads.constants';
import {
  liveDataBody,
  lmsAssessmentResultsQuery,
  lmsBatchParams,
  lmsCertificatesQuery,
  lmsDetailQuery,
  lmsLearnerProgressQuery,
  lmsLearnersQuery,
  lmsProgressQuery,
  lmsTotQuery,
  lmsTrainerParams,
  lmsAttendanceQuery,
  lmsCourseParams,
  lmsCoursesQuery,
  lmsListQuery,
  lmsLiveSessionsQuery,
  lmsSummaryQuery,
} from './lms-reads.validation';

const tag = 'LMS reads';
const ts = z.string().nullable().describe('ISO 8601 instant from the LMS');
const counts = z.record(z.string(), z.unknown()).describe('Counts as the LMS sends them, keys in camelCase');
const SOURCE =
  'Read live from the LMS tenant API (`/tenant/v1`) with the Amrut tenant key; reused for `LMS_READS_CACHE_SECONDS`. ' +
  'Headers `X-Lms-Fetched-At` and `X-Lms-Cache` (HIT / MISS / REVALIDATED). 404 `LMS_READS_DISABLED` while LMS_READS_ENABLED is off; ' +
  '503 `LMS_TIMEOUT` / `LMS_UNREACHABLE` / `LMS_UNAVAILABLE` / `LMS_RATE_LIMITED` / `LMS_KEY_REJECTED` / `LMS_BAD_ANSWER` when the LMS cannot be used. ' +
  'G-2: 404 `LMS_LIVE_DATA_OFF` while the master switch is on but the setting "Show live LMS data" is off. The envelope carries ' +
  '`source: "live"` and `fetched_at`; these routes never fall back to local data.';

/* G-2: every data answer says where it came from. */
const LIVE = { source: z.literal('live'), fetched_at: z.string().describe('ISO 8601 instant the LMS produced the answer') };
const liveEnvelope = <T extends z.ZodTypeAny>(data: T) => envelope(data).extend(LIVE);
const livePagedEnvelope = <T extends z.ZodTypeAny>(item: T) => pagedEnvelope(item).extend(LIVE);

export const LiveDataStateDto = registry.register(
  'LmsLiveDataState',
  z.object({
    setting: z.boolean().describe('What an administrator chose (default false)'),
    masterSwitch: z.boolean().describe('LMS_READS_ENABLED'),
    configured: z.boolean().describe('LMS API host, tenant key and tenant code are entered'),
    canEnable: z.boolean(),
    blocker: z.enum(['MASTER_SWITCH_OFF', 'LMS_NOT_CONFIGURED']).nullable(),
    missing: z.array(z.string()).describe('Names of the missing link variables, never values'),
    live: z.boolean().describe('setting && masterSwitch && configured'),
    source: z.enum(['live', 'local']),
    updatedAt: z.string().nullable(),
    updatedByUserId: z.string().nullable(),
  }),
);

export const LmsReadsStatusDto = registry.register(
  'LmsReadsStatus',
  z.object({ enabled: z.boolean(), configured: z.boolean(), cacheSeconds: z.number().int(), timeoutMs: z.number().int() }),
);
const CodeName = z.object({ code: z.string(), name: z.string() });
export const LmsSummaryDto = registry.register(
  'LmsSummary',
  z.object({
    tenant: CodeName.nullable(),
    entity: CodeName.nullable(),
    entities: z.array(CodeName),
    generatedAt: ts,
    learners: counts,
    batches: counts,
    centresActive: z.number().int(),
    trainersActive: z.number().int(),
    attendance: z.object({
      sessionsScheduled: z.number().int(),
      recordsMarked: z.number().int(),
      attended: z.number().int(),
      attendancePercent: z.number().nullable(),
    }),
    outcomes: counts,
    byCentre: z.array(counts),
    byTrack: z.array(counts),
    byBatch: z.array(counts),
  }),
);
export const LmsCentreDto = registry.register(
  'LmsCentre',
  z.object({
    code: z.string(),
    name: z.string(),
    districtCode: z.string().nullable(),
    districtName: z.string().nullable(),
    centreTypeName: z.string().nullable(),
    status: z.string(),
    isActive: z.boolean(),
    sourceUpdatedAt: ts,
    entityCode: z.string().nullable(),
    taluka: z.string().nullable(),
    readinessStatus: z.string().nullable(),
    maxSeating: z.number().int().nullable(),
    computerSystems: z.number().int().nullable(),
    tracksOffered: z.array(z.string()),
    divisionCode: z.string().nullable(),
    divisionName: z.string().nullable(),
  }),
);
export const LmsTrackDto = registry.register(
  'LmsTrack',
  z.object({
    entityCode: z.string(),
    code: z.string(),
    name: z.string(),
    nameMr: z.string().nullable(),
    sortOrder: z.number().int().nullable(),
    status: z.string(),
    isActive: z.boolean(),
    updatedAt: ts,
  }),
);
export const LmsCourseDto = registry.register(
  'LmsCourse',
  z.object({ code: z.string(), entityCode: z.string().nullable(), status: z.string() }),
);
const LmsTextDto = registry.register(
  'LmsText',
  z.object({
    text: z.string().describe('The English text, else the first'),
    languages: z.record(z.string(), z.string()).describe('Text per language code; empty when the LMS sends plain text'),
  }),
);
const text = LmsTextDto.nullable();
export const LmsCurriculumDto = registry.register(
  'LmsCurriculum',
  z.object({
    courseCode: z.string(),
    entityCode: z.string().nullable(),
    title: text,
    languages: z.array(z.string()),
    versionNo: z.number().int().nullable(),
    publishedAt: ts,
    modules: z.array(
      z.object({
        moduleNo: z.number().int().nullable(),
        trackCode: z.string().nullable(),
        title: text,
        mandatory: z.boolean().nullable(),
        hours: z.object({ core: z.number().nullable(), trainingMin: z.number().nullable(), trainingMax: z.number().nullable() }),
        units: z.array(
          z.object({
            code: z.string().nullable(),
            title: text,
            lessons: z.array(z.object({ title: text, type: z.string().nullable(), required: z.boolean().nullable() })),
          }),
        ),
        training: z.array(
          z.object({
            code: z.string().nullable(),
            title: text,
            kind: z.string().nullable(),
            hoursMin: z.number().nullable(),
            hoursMax: z.number().nullable(),
          }),
        ),
        assessments: z.array(z.object({ title: text, type: z.string().nullable() })),
        gates: z.array(z.object({ no: z.number().int().nullable(), title: text })),
      }),
    ),
  }),
);
export const LmsDistrictDto = registry.register(
  'LmsDistrict',
  z.object({
    entityCode: z.string(),
    code: z.string(),
    nameEn: z.string(),
    nameMr: z.string().nullable(),
    divisionCode: z.string().nullable(),
    divisionName: z.string().nullable(),
    status: z.string(),
    isActive: z.boolean(),
    updatedAt: ts,
  }),
);
export const LmsBatchDto = registry.register(
  'LmsBatch',
  z.object({
    id: z.string(),
    code: z.string(),
    entityCode: z.string(),
    courseCode: z.string(),
    centreCode: z.string(),
    centreName: z.string(),
    trackCode: z.string().nullable(),
    startDate: z.string().nullable(),
    endDate: z.string().nullable(),
    deliveryMode: z.string().nullable(),
    status: z.string(),
    capacity: z.number().int().nullable(),
    learnersEnrolled: z.number().int(),
    learnersActive: z.number().int(),
    learnersCompleted: z.number().int(),
    learnersWithdrawn: z.number().int(),
    updatedAt: ts,
  }),
);
export const LmsSessionDto = registry.register(
  'LmsSession',
  z.object({
    id: z.string(),
    batchCode: z.string(),
    centreCode: z.string(),
    entityCode: z.string(),
    title: z.string().nullable(),
    moduleNo: z.number().int().nullable(),
    startsAt: ts,
    endsAt: ts,
    deliveryMode: z.string().nullable(),
    attendanceMode: z.string().nullable(),
    status: z.string(),
    trainerCode: z.string().nullable(),
    attendance: z.object({ present: z.number().int(), late: z.number().int(), absent: z.number().int(), excused: z.number().int() }),
    updatedAt: ts,
  }),
);
export const LmsLiveSessionsDto = registry.register(
  'LmsLiveSessions',
  z.object({
    asOf: ts,
    date: z.string().nullable(),
    items: z.array(
      z.object({
        id: z.string(),
        batchCode: z.string(),
        centreCode: z.string(),
        deliveryMode: z.string().nullable(),
        trainerCode: z.string().nullable(),
        trainerName: z.string().nullable(),
        topic: z.string().nullable(),
        startsAt: ts,
        endsAt: ts,
        status: z.string(),
        inProgress: z.boolean(),
        enrolled: z.number().int(),
        present: z.number().int(),
        late: z.number().int(),
      }),
    ),
  }),
);
export const LmsTrainerDto = registry.register(
  'LmsTrainer',
  z.object({
    id: z.string(),
    code: z.string(),
    displayName: z.string(),
    status: z.string(),
    entityCode: z.string(),
    centreCodes: z.array(z.string()),
    batchCodes: z.array(z.string()),
    updatedAt: ts,
  }),
);
export const LmsAttendanceDto = registry.register(
  'LmsAttendance',
  z.object({
    groupBy: z.string(),
    dateFrom: z.string().nullable(),
    dateTo: z.string().nullable(),
    items: z.array(
      z.object({
        code: z.string(),
        batches: z.number().int(),
        sessionsHeld: z.number().int(),
        present: z.number().int(),
        late: z.number().int(),
        absent: z.number().int(),
        excused: z.number().int(),
        selfCheckIns: z.number().int().nullable().describe('null while the LMS hides how marks were made (REPORTS_HIDE_MARK_SOURCE)'),
        geoCheckIns: z.number().int().nullable().describe('null while the LMS hides how marks were made'),
        selfies: z.number().int().nullable().describe('null while the LMS hides how marks were made'),
        groupPhotos: z.number().int(),
      }),
    ),
  }),
);

documentEndpoint({
  method: 'get',
  path: '/lms-reads/status',
  tag,
  summary: 'Whether the Panel reads its LMS data from the LMS',
  description: 'Feature probe for the screens: `enabled` mirrors LMS_READS_ENABLED. Never calls the LMS and never returns the key or URL.',
  permission: [...LMS_READ_ANY],
  response: envelope(LmsReadsStatusDto),
});

const data = [
  {
    path: '/lms-reads/summary',
    summary: 'LMS counts for Amrut (or one entity)',
    lms: '`GET /tenant/v1/summary` (scope stats.read)',
    permission: P.summary,
    query: lmsSummaryQuery,
    response: liveEnvelope(LmsSummaryDto),
  },
  {
    path: '/lms-reads/centres',
    summary: 'Centres Amrut’s LMS entities use',
    lms: '`GET /tenant/v1/centres` (scope stats.read)',
    permission: P.centres,
    query: lmsListQuery,
    response: livePagedEnvelope(LmsCentreDto),
  },
  {
    path: '/lms-reads/tracks',
    summary: 'Tracks owned by Amrut’s LMS entities',
    lms: '`GET /tenant/v1/tracks` (scope stats.read)',
    permission: P.tracks,
    query: lmsListQuery,
    response: livePagedEnvelope(LmsTrackDto),
  },
  {
    path: '/lms-reads/districts',
    summary: 'Districts (with their division) owned by Amrut’s LMS entities',
    lms: '`GET /tenant/v1/districts` (scope stats.read)',
    permission: P.districts,
    query: lmsListQuery,
    response: livePagedEnvelope(LmsDistrictDto),
  },
  {
    path: '/lms-reads/batches',
    summary: 'LMS batches with learner counts',
    lms: '`GET /tenant/v1/batches` (scope stats.read)',
    permission: P.batches,
    query: lmsListQuery,
    response: livePagedEnvelope(LmsBatchDto),
  },
  {
    path: '/lms-reads/sessions',
    summary: 'LMS class sessions with attendance counts',
    lms: '`GET /tenant/v1/sessions` (scope stats.read)',
    permission: P.sessions,
    query: lmsListQuery,
    response: livePagedEnvelope(LmsSessionDto),
  },
  {
    path: '/lms-reads/live-sessions',
    summary: 'LMS class sessions of one day (live monitor)',
    lms: '`GET /tenant/v1/live-sessions` (API-110, scope sessions.read)',
    permission: P.sessions,
    query: lmsLiveSessionsQuery,
    response: liveEnvelope(LmsLiveSessionsDto),
  },
  {
    path: '/lms-reads/trainers',
    summary: 'LMS trainers with centre and batch assignments',
    lms: '`GET /tenant/v1/trainers` (scope stats.read)',
    permission: P.trainers,
    query: lmsListQuery,
    response: livePagedEnvelope(LmsTrainerDto),
  },
  {
    path: '/lms-reads/attendance',
    summary: 'LMS attendance counts per district, division, centre, batch or day (groupBy=day: code = the day)',
    lms: '`GET /tenant/v1/attendance` (scope delivery.read)',
    permission: P.attendance,
    query: lmsAttendanceQuery,
    response: liveEnvelope(LmsAttendanceDto),
  },
] as const;

for (const d of data)
  documentEndpoint({
    method: 'get',
    path: d.path,
    tag,
    summary: d.summary,
    description: `Source: ${d.lms}. ${SOURCE}`,
    permission: [...d.permission],
    request: { query: d.query },
    response: d.response,
    errors: [404, 503],
  });

/* ------------------------------------------------------------------ MT-66 reads (lms-api tenant-api.md §2b, 2 Dec 2026) */

const n = z.number().nullable().describe('null = the LMS did not report it (never shown as 0)');
const s = z.string().nullable();
const date = z.string().nullable().describe('YYYY-MM-DD');

export const LmsBatchDetailDto = registry.register(
  'LmsBatchDetail',
  z.object({
    id: s,
    code: s,
    entityCode: s,
    courseCode: s,
    courseTitle: text,
    centreCode: s,
    centreName: s,
    trackCode: s,
    startDate: date,
    endDate: date,
    module3StartDate: date,
    deliveryMode: s.describe('OFFLINE, ONLINE or HYBRID as the LMS sends it'),
    status: s,
    acceptsEnrolment: z.boolean().nullable(),
    capacity: n,
    learnersEnrolled: n,
    learnersActive: n,
    learnersCompleted: n,
    learnersWithdrawn: n,
    trainers: z.array(z.object({ trainerCode: s, displayName: s, role: s, assignedAt: ts })).describe('Live assignments, PRIMARY first'),
    updatedAt: ts,
  }),
);

export const LmsTrainerDetailDto = registry.register(
  'LmsTrainerDetail',
  z.object({
    id: s,
    code: s,
    displayName: s,
    status: s,
    entityCode: s,
    centreCodes: z.array(z.string()),
    batchCodes: z.array(z.string()),
    centres: z.array(z.object({ code: s, name: s, districtCode: s })),
    batches: z.array(z.object({ batchCode: s, role: s, status: s, startDate: date, endDate: date, assignedAt: ts })),
    sessions: z
      .object({ taken: n, upcoming: n, notHeld: n, cancelled: n, lastTakenAt: ts })
      .nullable()
      .describe('Class sessions of the tenant: taken = HELD / SUBMITTED / LOCKED; null when the LMS sends none'),
    updatedAt: ts,
  }),
);

export const LmsTotBatchDto = registry.register(
  'LmsTotBatch',
  z.object({
    id: s,
    entityCode: s,
    title: s,
    deliveryMode: s,
    firstDay: date,
    lastDay: date,
    daysTotal: n,
    status: s,
    nominated: n,
    completed: n,
    notCleared: n,
    records: z.array(z.object({ trainerCode: s, displayName: s, status: s, daysDone: n, score: n, resultSetAt: ts })),
    updatedAt: ts,
  }),
);

export const LmsProgressRowDto = registry.register(
  'LmsProgressRow',
  z.object({
    entityCode: s,
    batchCode: s,
    centreCode: s,
    trackCode: s,
    moduleNo: n,
    learners: n,
    notStarted: n,
    inProgress: n,
    completed: n,
    completionPct: n.describe('completed ÷ learners, one decimal'),
    avgProgressPct: n,
    avgAttendancePct: n,
    updatedAt: ts,
  }),
);

/* The LMS learner reference plus the Panel's own register entry (never asked of the LMS). */
const learnerRef = {
  entityCode: s,
  externalStudentId: s.describe('= Amrut students.id; null for a learner Amrut did not send'),
  learnerCode: s,
  registerMatch: z
    .enum(['MATCHED', 'NOT_IN_REGISTER', 'HIDDEN'])
    .describe('HIDDEN: the user may not open the student register (candidates.view or imports.view), so no name is added'),
  studentName: s.describe("From Amrut's student register"),
  studentCode: s.describe("From Amrut's student register"),
};

export const LmsLearnerProgressRowDto = registry.register(
  'LmsLearnerProgressRow',
  z.object({
    ...learnerRef,
    batchCode: s,
    enrolmentStatus: s,
    moduleNo: n,
    trackCode: s,
    status: s,
    progressPct: n,
    attendancePct: n,
    startedAt: ts,
    completedAt: ts,
    updatedAt: ts,
  }),
);

export const LmsLearnerDto = registry.register(
  'LmsLearner',
  z.object({
    ...learnerRef,
    learnerStatus: s,
    accountStatus: s,
    activatedAt: ts,
    enrolmentStatus: s,
    enrolledAt: ts,
    enrolmentActivatedAt: ts,
    enrolmentEndedAt: ts,
    batchCode: s,
    centreCode: s,
    trackCode: s,
    courseCode: s,
    atRisk: z.array(z.object({ reasonCode: s, raisedAt: ts })).describe('Indicators in force (staff-side only)'),
    updatedAt: ts,
  }),
);

export const LmsAssessmentResultDto = registry.register(
  'LmsAssessmentResult',
  z.object({
    ...learnerRef,
    batchCode: s,
    enrolmentStatus: s,
    moduleNo: n,
    assessmentsAttempted: n,
    attemptsSubmitted: n,
    resultsReleased: n,
    lastSubmittedAt: ts,
    competencyBandSummary: z
      .object({ componentsBanded: n, bands: z.record(z.string(), n).describe('band1 … band5') })
      .nullable()
      .describe('null without a counted record; no score and no pass / fail label'),
    updatedAt: ts,
  }),
);

export const LmsCertificateDto = registry.register(
  'LmsCertificate',
  z.object({
    ...learnerRef,
    batchCode: s,
    centreCode: s,
    districtCode: s,
    trackCode: s,
    enrolmentStatus: s,
    state: s.describe('ISSUED, PENDING, ELIGIBLE, NOT_ELIGIBLE or REVOKED'),
    completionStatus: s,
    eligibleAt: ts,
    approvedAt: ts,
    certificateStatus: s,
    certificateNo: s,
    issueDate: date,
    issuedAt: ts,
    updatedAt: ts,
  }),
);

const SCOPE_MISSING = '503 `LMS_SCOPE_MISSING` (with `details[{field: "scope"}]`) when the Amrut tenant key lacks the read’s scope.';
const LEARNER_ROWS =
  'Learner rows carry only the LMS’s `external_student_id` and learner code; the Panel adds the name and register code from its own ' +
  'student register for a user holding `candidates.view` or `imports.view` (else `registerMatch: HIDDEN`).';

const mt66 = [
  {
    path: '/lms-reads/batches/:batchCode',
    summary: 'One LMS batch with its trainers',
    lms: '`GET /tenant/v1/batches/{batch_code}` (scope stats.read)',
    permission: P.batchDetail,
    request: { params: lmsBatchParams, query: lmsDetailQuery },
    response: liveEnvelope(LmsBatchDetailDto),
    extra: '404 `LMS_NOT_FOUND` for an unknown code or another tenant’s.',
  },
  {
    path: '/lms-reads/trainers/:trainerCode',
    summary: 'One LMS trainer with centres, batches and session counts',
    lms: '`GET /tenant/v1/trainers/{trainer_code}` (scope stats.read)',
    permission: P.trainerDetail,
    request: { params: lmsTrainerParams, query: lmsDetailQuery },
    response: liveEnvelope(LmsTrainerDetailDto),
    extra: '404 `LMS_NOT_FOUND` for an unknown code or another tenant’s.',
  },
  {
    path: '/lms-reads/tot',
    summary: 'LMS ToT batches with trainer records',
    lms: '`GET /tenant/v1/tot` (scope delivery.read)',
    permission: P.tot,
    request: { query: lmsTotQuery },
    response: livePagedEnvelope(LmsTotBatchDto),
    extra: '',
  },
  {
    path: '/lms-reads/progress',
    summary: 'LMS progress per batch and module',
    lms: '`GET /tenant/v1/progress` (scope learners.read)',
    permission: P.progress,
    request: { query: lmsProgressQuery },
    response: livePagedEnvelope(LmsProgressRowDto),
    extra: '',
  },
  {
    path: '/lms-reads/learner-progress',
    summary: 'LMS module progress of one learner’s current enrolment',
    lms: '`GET /tenant/v1/progress?external_student_id=` (scope learners.read)',
    permission: P.progress,
    request: { query: lmsLearnerProgressQuery },
    response: livePagedEnvelope(LmsLearnerProgressRowDto),
    extra: LEARNER_ROWS,
  },
  {
    path: '/lms-reads/learners',
    summary: 'LMS learners with enrolment, account status and at-risk reasons',
    lms: '`GET /tenant/v1/learners` (scope learners.read)',
    permission: P.learners,
    request: { query: lmsLearnersQuery },
    response: livePagedEnvelope(LmsLearnerDto),
    extra: LEARNER_ROWS,
  },
  {
    path: '/lms-reads/assessment-results',
    summary: 'LMS assessment results per learner and module (attempts, competency bands)',
    lms: '`GET /tenant/v1/assessments/results` (scope learners.read)',
    permission: P.assessments,
    request: { query: lmsAssessmentResultsQuery },
    response: livePagedEnvelope(LmsAssessmentResultDto),
    extra: LEARNER_ROWS,
  },
  {
    path: '/lms-reads/certificates',
    summary: 'LMS course certificates: issued, pending, eligible per learner',
    lms: '`GET /tenant/v1/certificates` (scope learners.read)',
    permission: P.certificates,
    request: { query: lmsCertificatesQuery },
    response: livePagedEnvelope(LmsCertificateDto),
    extra: LEARNER_ROWS,
  },
] as const;

for (const d of mt66)
  documentEndpoint({
    method: 'get',
    path: d.path,
    tag,
    summary: d.summary,
    description: [`Source: ${d.lms}.`, d.extra, SCOPE_MISSING, SOURCE].filter(Boolean).join(' '),
    permission: [...d.permission],
    request: d.request,
    response: d.response,
    errors: [404, 503],
  });

const DYNAMIC = '404 `DYNAMIC_MODULES_DISABLED` while DYNAMIC_MODULES_ENABLED is off.';
documentEndpoint({
  method: 'get',
  path: '/lms-reads/courses',
  tag,
  summary: 'Published LMS courses (dynamic LMS)',
  description: `Source: the courses of \`GET /tenant/v1/catalogue\` (scope catalogue.read). ${DYNAMIC} ${SOURCE}`,
  permission: [...P.curriculum],
  request: { query: lmsCoursesQuery },
  response: livePagedEnvelope(LmsCourseDto),
  errors: [404, 503],
});
documentEndpoint({
  method: 'get',
  path: '/lms-reads/courses/:courseCode/curriculum',
  tag,
  summary: 'The newest published version of an LMS course (dynamic LMS)',
  description:
    'Source: `GET /tenant/v1/courses/{course_code}/curriculum` (scope catalogue.read). Read only; every part a module does not have is empty. ' +
    `404 \`LMS_NOT_FOUND\` when the LMS has no published version of the course for the tenant, or its switch is off. ${DYNAMIC} ${SOURCE}`,
  permission: [...P.curriculum],
  request: { params: lmsCourseParams },
  response: liveEnvelope(LmsCurriculumDto),
  errors: [404, 503],
});

documentEndpoint({
  method: 'get',
  path: '/lms-reads/live-data',
  tag,
  summary: 'G-2 setting "Show live LMS data"',
  description:
    'The switch state: the stored setting (default off), the master switch LMS_READS_ENABLED, whether the LMS link is configured, ' +
    'whether the switch may be turned on (and why not), and the effective `source` the screens show (`live` / `local`). Never returns key or URL.',
  permission: [...S.view],
  response: envelope(LiveDataStateDto),
});

documentEndpoint({
  method: 'put',
  path: '/lms-reads/live-data',
  tag,
  summary: 'Switch "Show live LMS data" on or off (audited)',
  description:
    'Switching on needs the master switch LMS_READS_ENABLED and the LMS link configured (host, tenant key, tenant code): otherwise 409 ' +
    '`LMS_LIVE_DATA_UNAVAILABLE` with the blocker and the missing variable names. Switching off is always allowed. Audit action `lms.live_data.update`.',
  permission: [...S.update],
  request: { body: liveDataBody },
  response: envelope(LiveDataStateDto),
  errors: [409, 422],
});
