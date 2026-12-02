import http from 'http';
import type { AddressInfo } from 'net';
import express, { type Request, type Response } from 'express';

/*
 * In-process fake of the LMS tenant API reads (/tenant/v1: summary, centres, tracks, districts, batches, sessions,
 * live-sessions, trainers, attendance) for the lms-reads route tests. Synthetic data only. It checks X-Api-Key like the LMS (401
 * EXTERNAL_KEY_INVALID) and answers in the LMS envelopes. `mode` simulates trouble: 'down' = 503, 'slow' = no answer
 * before the client's timeout, 'drop' = connection reset. Distinct from tests/helpers/fake-lms.ts (the student-sync
 * fake on the sync branch), so the two can live side by side.
 */
export const FAKE_LMS_KEY = 'fake-lms-reads-tenant-key-0123456789';

export type FakeLmsMode = 'ok' | 'down' | 'slow' | 'drop';

export interface FakeLmsReads {
  url: string;
  calls: { path: string; query: Record<string, unknown>; apiKey: string | undefined }[];
  mode: FakeLmsMode;
  /* M3: attendance items per group_by (wire rows); a group_by not listed gets the default NAG row. */
  attendanceItems: Partial<Record<string, unknown[]>>;
  /* M3: batch list override (wire rows); default [FAKE_DATA.batch]. */
  batchItems?: unknown[];
  /* Dynamic LMS: track list override (wire rows); default [FAKE_DATA.track]. */
  trackItems?: unknown[];
  /* Dynamic LMS: the curriculum switch of the LMS; off = 404, as lms-api answers. */
  curriculumOn: boolean;
  /* MT-66: key scopes the fake key lacks; a read needing one answers 403 FORBIDDEN missing_scope (tenant-api.md §1). */
  missingScopes: Set<string>;
  /* MT-66: learner-level rows override (wire rows) for /learners, /progress?external_student_id, /assessments/results, /certificates. */
  learnerItems?: unknown[];
  close(): Promise<void>;
}

const page = (items: unknown[], req: Request) => ({
  items,
  page: Number(req.query.page ?? 1),
  page_size: Number(req.query.page_size ?? 50),
  total: items.length,
});

export const FAKE_DATA = {
  summary: {
    tenant: { tenant_code: 'AMRUT', name: 'Amrut (synthetic)' },
    entity: null,
    entities: [{ entity_code: 'SBX-08', name: 'Sandbox entity' }],
    generated_at: '2026-11-21T07:00:00.000Z',
    learners: { total: 25, active: 24 },
    batches: { total: 1, active: 1 },
    centres_active: 1,
    trainers_active: 1,
    attendance: { sessions_scheduled: 4, records_marked: 90, attended: 80, attendance_percent: 88.9 },
    outcomes: { certificates_issued: 0 },
    by_centre: [{ centre_code: 'NAG-01', learners: 25 }],
    by_track: [{ track_code: 'T03', learners: 25 }],
    by_batch: [{ batch_code: 'NAG-01-B3', learners: 25 }],
  },
  centre: {
    centre_code: 'NAG-01',
    name: 'Synthetic Centre',
    district_code: 'NAG',
    district_name: 'Nagpur',
    centre_type: 'ITI',
    status: 'ACTIVE',
    updated_at: '2026-11-20T00:00:00.000Z',
    entity_code: 'SBX-08',
    taluka: 'Nagpur Urban',
    readiness_status: 'READY',
    max_seating: 30,
    computer_systems: 15,
    tracks_offered: ['T03'],
    division_code: 'NGP',
    division_name: 'Nagpur Division',
  },
  track: {
    entity_code: 'SBX-08',
    track_code: 'T03',
    name: 'Synthetic Track',
    name_mr: null,
    sort_order: 3,
    status: 'ACTIVE',
    updated_at: '2026-11-23T00:00:00.000Z',
  },
  district: {
    entity_code: 'SBX-08',
    district_code: 'NAG',
    name_en: 'Nagpur',
    name_mr: null,
    division_code: 'NGP',
    division_name: 'Nagpur Division',
    status: 'ACTIVE',
    updated_at: '2026-11-23T00:00:00.000Z',
  },
  batch: {
    batch_id: '11111111-1111-4111-8111-111111111111',
    batch_code: 'NAG-01-B3',
    entity_code: 'SBX-08',
    course_code: 'AK-2026',
    centre_code: 'NAG-01',
    centre_name: 'Synthetic Centre',
    track_code: 'T03',
    start_date: '2026-11-01',
    end_date: null,
    delivery_mode: 'OFFLINE',
    status: 'ACTIVE',
    capacity: 30,
    learners_enrolled: 25,
    learners_active: 24,
    learners_completed: 0,
    learners_withdrawn: 1,
    updated_at: '2026-11-21T00:00:00.000Z',
  },
  session: {
    session_id: '22222222-2222-4222-8222-222222222222',
    batch_code: 'NAG-01-B3',
    centre_code: 'NAG-01',
    entity_code: 'SBX-08',
    title: 'Synthetic lesson',
    module_no: 1,
    starts_at: '2026-11-21T04:00:00.000Z',
    ends_at: '2026-11-21T06:00:00.000Z',
    delivery_mode: 'OFFLINE',
    attendance_mode: 'TRAINER',
    status: 'HELD',
    trainer_code: 'TR-1',
    attendance_present: 20,
    attendance_late: 2,
    attendance_absent: 3,
    attendance_excused: 0,
    updated_at: '2026-11-21T06:10:00.000Z',
  },
  trainer: {
    trainer_id: '33333333-3333-4333-8333-333333333333',
    trainer_code: 'TR-1',
    display_name: 'Synthetic Trainer',
    status: 'ACTIVE',
    entity_code: 'SBX-08',
    centre_codes: ['NAG-01'],
    batch_codes: ['NAG-01-B3'],
    updated_at: '2026-11-21T00:00:00.000Z',
  },
};

/* MT-66 reads (lms-api tenant-api.md §2b "Changed 2 Dec 2026"), synthetic, in the wire shapes. */
export const FAKE_STUDENT_ID = '7c1f0a2e-5b6d-4e8f-9a0b-1c2d3e4f5a6b';
const learner = { entity_code: 'SBX-08', external_student_id: FAKE_STUDENT_ID, learner_code: 'LRN-0001' };
export const FAKE_MT66 = {
  batchDetail: {
    ...FAKE_DATA.batch,
    course_title: { en: 'Synthetic Course', mr: 'कृत्रिम अभ्यासक्रम' },
    module_3_start_date: null,
    accepts_enrolment: true,
    trainers: [{ trainer_code: 'TR-1', display_name: 'Synthetic Trainer', role: 'PRIMARY', assigned_at: '2026-11-01T00:00:00.000Z' }],
  },
  trainerDetail: {
    ...FAKE_DATA.trainer,
    centres: [{ centre_code: 'NAG-01', name: 'Synthetic Centre', district_code: 'NAG' }],
    batches: [
      {
        batch_code: 'NAG-01-B3',
        role: 'PRIMARY',
        status: 'ACTIVE',
        start_date: '2026-11-01',
        end_date: null,
        assigned_at: '2026-11-01T00:00:00.000Z',
      },
    ],
    sessions: { taken: 4, upcoming: 2, not_held: 0, cancelled: 1, last_taken_at: '2026-11-21T06:00:00.000Z' },
  },
  tot: {
    entity_code: 'SBX-08',
    tot_batch_id: '88888888-8888-4888-8888-888888888888',
    title: 'Synthetic ToT',
    delivery_mode: 'OFFLINE',
    first_day: '2026-11-10',
    last_day: '2026-11-14',
    days_total: 5,
    status: 'COMPLETED',
    nominated: 2,
    completed: 1,
    not_cleared: 1,
    records: [
      {
        trainer_code: 'TR-1',
        display_name: 'Synthetic Trainer',
        status: 'COMPLETED',
        days_done: 5,
        score: 72,
        result_set_at: '2026-11-15T00:00:00.000Z',
      },
    ],
    updated_at: '2026-11-15T00:00:00.000Z',
  },
  progress: {
    entity_code: 'SBX-08',
    batch_code: 'NAG-01-B3',
    centre_code: 'NAG-01',
    track_code: null,
    module_no: 1,
    learners: 25,
    not_started: 5,
    in_progress: 15,
    completed: 5,
    completion_pct: 20,
    avg_progress_pct: 41.5,
    avg_attendance_pct: null,
    updated_at: '2026-11-21T00:00:00.000Z',
  },
  learnerProgress: {
    ...learner,
    batch_code: 'NAG-01-B3',
    enrolment_status: 'IN_PROGRESS',
    module_no: 1,
    status: 'IN_PROGRESS',
    progress_pct: 40,
    attendance_pct: null,
    started_at: '2026-11-02T00:00:00.000Z',
    completed_at: null,
    updated_at: '2026-11-21T00:00:00.000Z',
  },
  learner: {
    ...learner,
    learner_status: 'ACTIVE',
    account_status: 'ACTIVE',
    activated_at: '2026-11-02T00:00:00.000Z',
    enrolment_status: 'IN_PROGRESS',
    enrolled_at: '2026-11-01T00:00:00.000Z',
    enrolment_activated_at: '2026-11-02T00:00:00.000Z',
    enrolment_ended_at: null,
    batch_code: 'NAG-01-B3',
    centre_code: 'NAG-01',
    track_code: null,
    course_code: 'AK-2026',
    at_risk: [{ reason_code: 'LOW_ATTENDANCE', raised_at: '2026-11-20T00:00:00.000Z' }],
    updated_at: '2026-11-21T00:00:00.000Z',
  },
  assessment: {
    ...learner,
    batch_code: 'NAG-01-B3',
    enrolment_status: 'IN_PROGRESS',
    module_no: 1,
    assessments_attempted: 2,
    attempts_submitted: 2,
    results_released: 1,
    last_submitted_at: '2026-11-20T00:00:00.000Z',
    competency_band_summary: { components_banded: 3, bands: { band_1: 0, band_2: 1, band_3: 2, band_4: 0, band_5: 0 } },
    updated_at: '2026-11-21T00:00:00.000Z',
  },
  certificate: {
    ...learner,
    batch_code: 'NAG-01-B3',
    centre_code: 'NAG-01',
    district_code: 'NAG',
    track_code: null,
    enrolment_status: 'COMPLETED',
    state: 'ISSUED',
    completion_status: 'APPROVED',
    eligible_at: '2026-11-25T00:00:00.000Z',
    approved_at: '2026-11-26T00:00:00.000Z',
    certificate_status: 'ISSUED',
    certificate_no: 'CERT-0001',
    issue_date: '2026-11-27',
    issued_at: '2026-11-27T00:00:00.000Z',
    updated_at: '2026-11-27T00:00:00.000Z',
  },
};

/* A synthetic curriculum in the wire shape of lms-api (titles per language, and one plain). */
export const FAKE_CURRICULUM = {
  entity_code: 'SBX-08',
  course_code: 'SYN-COURSE',
  title: { en: 'Synthetic Course', mr: 'कृत्रिम अभ्यासक्रम' },
  languages: ['en', 'mr'],
  version_no: 4,
  published_at: '2026-11-20T00:00:00Z',
  modules: [
    {
      module_no: 1,
      track_code: null,
      title: { en: 'Foundation' },
      mandatory: true,
      hours: { core: 60, training_min: 10, training_max: 20 },
      units: [{ code: 'U-1', title: { en: 'First unit' }, lessons: [{ title: 'Welcome', type: 'VIDEO', required: true }] }],
      training: [{ code: 'OJT-1', title: { en: 'Shop visit' }, kind: 'ON_THE_JOB', hours_min: 5, hours_max: null }],
      assessments: [{ title: { en: 'Unit test' }, type: 'FORMAL' }],
      gates: [{ no: 1, title: { en: 'Ready' } }],
    },
    { module_no: 7, track_code: 'T-NEW' },
  ],
};

export async function startFakeLmsReads(): Promise<FakeLmsReads> {
  const app = express();
  const state: FakeLmsReads = {
    url: '',
    calls: [],
    mode: 'ok',
    attendanceItems: {},
    curriculumOn: true,
    missingScopes: new Set(),
    close: async () => undefined,
  };

  app.use('/tenant/v1', (req: Request, res: Response, next) => {
    state.calls.push({ path: req.path, query: { ...req.query }, apiKey: req.header('x-api-key') });
    res.setHeader('Cache-Control', 'no-store');
    if (state.mode === 'down') {
      res.status(503).json({ error: { code: 'SERVICE_UNAVAILABLE', message: 'down', request_id: 'fake-rq-503' } });
      return;
    }
    if (state.mode === 'slow') return; /* never answers; the client times out */
    if (state.mode === 'drop') {
      req.socket.destroy();
      return;
    }
    if (req.header('x-api-key') !== FAKE_LMS_KEY) {
      res.status(401).json({ error: { code: 'EXTERNAL_KEY_INVALID', message: 'Invalid key', request_id: 'fake-rq-401' } });
      return;
    }
    next();
  });

  const r = express.Router();
  /* MT-66 scopes (tenant-api.md §2b): the fake answers 403 missing_scope for a scope listed in `missingScopes`. */
  const scoped = (scope: string) => (_req: Request, res: Response, next: () => void) => {
    if (!state.missingScopes.has(scope)) return next();
    res.status(403).json({
      error: {
        code: 'FORBIDDEN',
        message: 'Missing scope',
        details: [{ field: 'scope', code: 'missing_scope' }],
        request_id: 'fake-rq-403',
      },
    });
  };
  r.get('/batches/:code', scoped('stats.read'), (req, res) => {
    if (req.params.code !== FAKE_DATA.batch.batch_code) {
      res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Not found', request_id: 'fake-rq-404' } });
      return;
    }
    res.json(FAKE_MT66.batchDetail);
  });
  r.get('/trainers/:code', scoped('stats.read'), (req, res) => {
    if (req.params.code.toUpperCase() !== FAKE_DATA.trainer.trainer_code) {
      res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Not found', request_id: 'fake-rq-404' } });
      return;
    }
    res.json(FAKE_MT66.trainerDetail);
  });
  r.get('/tot', scoped('delivery.read'), (req, res) => res.json(page([FAKE_MT66.tot], req)));
  r.get('/progress', scoped('learners.read'), (req, res) =>
    res.json(page(req.query.external_student_id ? (state.learnerItems ?? [FAKE_MT66.learnerProgress]) : [FAKE_MT66.progress], req)),
  );
  r.get('/learners', scoped('learners.read'), (req, res) => res.json(page(state.learnerItems ?? [FAKE_MT66.learner], req)));
  r.get('/assessments/results', scoped('learners.read'), (req, res) => res.json(page(state.learnerItems ?? [FAKE_MT66.assessment], req)));
  r.get('/certificates', scoped('learners.read'), (req, res) => res.json(page(state.learnerItems ?? [FAKE_MT66.certificate], req)));
  r.get('/summary', (req, res) => {
    if (req.query.entity_code && req.query.entity_code !== 'SBX-08') {
      res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Unknown entity', request_id: 'fake-rq-404' } });
      return;
    }
    res.json(FAKE_DATA.summary);
  });
  r.get('/centres', (req, res) => res.json(page([FAKE_DATA.centre], req)));
  r.get('/tracks', (req, res) => res.json(page(state.trackItems ?? [FAKE_DATA.track], req)));
  r.get('/catalogue', (req, res) =>
    res.json({
      entities: [{ lms_entity_id: '55555555-5555-4555-8555-555555555555', entity_code: 'SBX-08', name: 'Sandbox entity' }],
      courses: [
        {
          lms_course_id: '66666666-6666-4666-8666-666666666666',
          course_code: 'SYN-COURSE',
          lms_entity_id: '55555555-5555-4555-8555-555555555555',
          status: 'PUBLISHED',
        },
      ],
      batches: [],
      trainers: [{ trainer_code: 'TR-1', display_name: 'Synthetic Trainer' }],
      page: Number(req.query.page ?? 1),
      page_size: Number(req.query.page_size ?? 50),
      courses_total: 1,
      batches_total: 0,
      as_of: '2026-11-25T07:00:00.000Z',
    }),
  );
  r.get('/courses/:code/curriculum', (req, res) => {
    if (!state.curriculumOn || req.params.code !== FAKE_CURRICULUM.course_code) {
      res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Not found', request_id: 'fake-rq-404' } });
      return;
    }
    res.json(FAKE_CURRICULUM);
  });
  r.get('/districts', (req, res) => res.json(page([FAKE_DATA.district], req)));
  r.get('/batches', (req, res) => res.json(page(state.batchItems ?? [FAKE_DATA.batch], req)));
  r.get('/sessions', (req, res) => res.json(page([FAKE_DATA.session], req)));
  r.get('/trainers', (req, res) => res.json(page([FAKE_DATA.trainer], req)));
  r.get('/live-sessions', (req, res) =>
    res.json({
      as_of: '2026-11-21T05:00:00.000Z',
      date: String(req.query.date ?? '2026-11-21'),
      items: [
        {
          session_id: FAKE_DATA.session.session_id,
          lms_entity_id: '44444444-4444-4444-8444-444444444444',
          batch_code: 'NAG-01-B3',
          centre_code: 'NAG-01',
          delivery_mode: 'OFFLINE',
          trainer_code: 'TR-1',
          trainer_name: 'Synthetic Trainer',
          topic: 'Synthetic lesson',
          starts_at: '2026-11-21T04:00:00.000Z',
          ends_at: '2026-11-21T06:00:00.000Z',
          status: 'SCHEDULED',
          in_progress: true,
          enrolled: 25,
          present: 20,
          late: 2,
        },
      ],
    }),
  );
  r.get('/attendance', (req, res) =>
    res.json({
      group_by: String(req.query.group_by ?? 'district'),
      date_from: String(req.query.date_from ?? '2026-10-22'),
      date_to: String(req.query.date_to ?? '2026-11-21'),
      items: state.attendanceItems[String(req.query.group_by ?? 'district')] ?? [
        {
          code: 'NAG',
          batches: 1,
          sessions_held: 4,
          present: 80,
          late: 5,
          absent: 10,
          excused: 0,
          self_check_ins: 0,
          geo_check_ins: 0,
          selfies: 0,
          group_photos: 4,
        },
      ],
    }),
  );
  app.use('/tenant/v1', r);

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  state.url = `http://127.0.0.1:${port}`;
  state.close = () =>
    new Promise<void>((resolve) => {
      server.closeAllConnections();
      server.close(() => resolve());
    });
  return state;
}
