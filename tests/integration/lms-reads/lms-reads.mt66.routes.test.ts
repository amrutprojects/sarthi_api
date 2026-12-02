import type { Express } from 'express';
import type { ZodTypeAny } from 'zod';
import { env } from '../../../src/config/env.config';
import { lmsReadsService } from '../../../src/modules/lms-reads';
import {
  LmsAssessmentResultDto,
  LmsBatchDetailDto,
  LmsCertificateDto,
  LmsLearnerDto,
  LmsLearnerProgressRowDto,
  LmsProgressRowDto,
  LmsTotBatchDto,
  LmsTrainerDetailDto,
} from '../../../src/modules/lms-reads/lms-reads.openapi';
import { envelope, pagedEnvelope } from '../../../src/shared/openapi/registry';
import { FAKE_LMS_KEY, FAKE_STUDENT_ID, startFakeLmsReads, type FakeLmsReads } from '../../helpers/fake-lms-reads';
import { actorWith, API, AppDataSource, auth, request, setupTestApp, superAdmin, teardownTestApp } from '../../helpers/test-app';

/*
 * MT-66 reads (lms-api tenant-api.md §2b "Changed 2 Dec 2026") through /api/v1/lms-reads, the LMS faked in process.
 * Permissions per screen, documented shapes, nulls kept, register names from Amrut's own students table (only for a
 * user with the register's rights), the missing-scope state, the switches, and validation before any LMS call.
 */
let app: Express;
let lms: FakeLmsReads;
let admin: string;
const original = {
  LMS_READS_ENABLED: env.LMS_READS_ENABLED,
  LMS_EXTERNAL_BASE_URL: env.LMS_EXTERNAL_BASE_URL,
  LMS_TENANT_API_KEY: env.LMS_TENANT_API_KEY,
  LMS_READS_TIMEOUT_MS: env.LMS_READS_TIMEOUT_MS,
  LMS_READS_CACHE_SECONDS: env.LMS_READS_CACHE_SECONDS,
};
const setEnv = (v: Partial<typeof original>) => Object.assign(env, v);

beforeAll(async () => {
  app = await setupTestApp();
  lms = await startFakeLmsReads();
  admin = (await superAdmin()).token;
  await AppDataSource.query(`INSERT INTO "panel_settings" ("key", "value") VALUES ('lms.live_data', '{"enabled": true}')`);
  /* One approved imported student whose id is the fake LMS's external_student_id. */
  const [user] = await AppDataSource.query(`SELECT "id" FROM "users" LIMIT 1`);
  const [batch] = await AppDataSource.query(
    `INSERT INTO "import_batches" ("code", "status", "fileName", "fileChecksum", "fileSize", "createdById")
     VALUES ('IMP-MT66', 'FINALISED', 'students.xlsx', $1, 1, $2) RETURNING "id"`,
    ['f'.repeat(64), user.id],
  );
  await AppDataSource.query(
    `INSERT INTO "students" ("id", "code", "sourceChecksum", "firstName", "lastName", "fatherName", "motherName", "currentAddress",
       "religion", "caste", "trackSourceValue", "educationQualification", "externalStatus", "approvedAt", "importBatchId")
     VALUES ($1, 'STU-MT66', $2, 'Asha', 'Patil', 'Father', 'Mother', 'Nagpur', 'Hindu', 'Maratha', 'Data Science', 'Graduate',
       'APPROVED', now(), $3)`,
    [FAKE_STUDENT_ID, 'e'.repeat(64), batch.id],
  );
});
afterAll(async () => {
  setEnv(original);
  await lms.close();
  await teardownTestApp();
});
beforeEach(() => {
  setEnv({
    LMS_READS_ENABLED: true,
    LMS_EXTERNAL_BASE_URL: lms.url,
    LMS_TENANT_API_KEY: FAKE_LMS_KEY,
    LMS_READS_TIMEOUT_MS: 2000,
    LMS_READS_CACHE_SECONDS: 30,
  });
  lmsReadsService.clearCache();
  lms.mode = 'ok';
  lms.calls = [];
  lms.missingScopes = new Set();
  lms.learnerItems = undefined;
});

const get = (path: string, token = admin) => request(app).get(`${API}/lms-reads${path}`).set(auth(token));
const check = (schema: ZodTypeAny, body: unknown) => {
  const r = schema.safeParse(body);
  if (!r.success) throw new Error(JSON.stringify(r.error.issues.slice(0, 5), null, 2));
};

/* Each read and the screen rights that open it (besides lms.view). */
const ROUTES: [path: string, rights: string[]][] = [
  ['/batches/NAG-01-B3', ['batches.view']],
  ['/trainers/TR-1', ['trainers.view', 'tot.view']],
  ['/tot', ['tot.view']],
  ['/progress', ['progress.view']],
  [`/learner-progress?externalStudentId=${FAKE_STUDENT_ID}`, ['progress.view']],
  ['/learners', ['atrisk.view', 'lifecycle.view', 'candidates.view']],
  ['/assessment-results', ['assessments.view']],
  ['/certificates', ['certification.view']],
];
const RIGHTS = [...new Set(ROUTES.flatMap(([, r]) => r))];

describe('permissions and switches', () => {
  it('needs a session', async () => {
    for (const [p] of ROUTES) expect((await request(app).get(`${API}/lms-reads${p}`)).status).toBe(401);
  });

  it('opens each read to its screen right only (and to LMS Integration)', async () => {
    for (const right of RIGHTS) {
      const { token } = await actorWith([right]);
      for (const [path, rights] of ROUTES)
        expect([path, (await get(path, token)).status]).toEqual([path, rights.includes(right) ? 200 : 403]);
    }
    const lmsIntegration = await actorWith(['lms.view']);
    for (const [p] of ROUTES) expect((await get(p, lmsIntegration.token)).status).toBe(200);
  });

  it('answers 404 LMS_READS_DISABLED while the master switch is off, and nothing reaches the LMS', async () => {
    setEnv({ LMS_READS_ENABLED: false });
    for (const [p] of ROUTES) expect((await get(p)).body.error.code).toBe('LMS_READS_DISABLED');
    expect(lms.calls).toHaveLength(0);
  });

  it('answers 404 LMS_LIVE_DATA_OFF while "Show live LMS data" is off', async () => {
    await AppDataSource.query(`UPDATE "panel_settings" SET "value" = '{"enabled": false}' WHERE "key" = 'lms.live_data'`);
    try {
      for (const [p] of ROUTES) expect((await get(p)).body.error.code).toBe('LMS_LIVE_DATA_OFF');
      expect(lms.calls).toHaveLength(0);
    } finally {
      await AppDataSource.query(`UPDATE "panel_settings" SET "value" = '{"enabled": true}' WHERE "key" = 'lms.live_data'`);
    }
  });
});

describe('reads in the documented shapes', () => {
  it('batch detail and trainer detail', async () => {
    const b = await get('/batches/nag-01-b3?entityCode=SBX-08');
    expect(b.status).toBe(200);
    check(envelope(LmsBatchDetailDto), b.body);
    expect(b.body).toMatchObject({
      source: 'live',
      data: { code: 'NAG-01-B3', courseTitle: { text: 'Synthetic Course' }, module3StartDate: null },
    });
    expect(b.body.data.trainers[0]).toMatchObject({ trainerCode: 'TR-1', role: 'PRIMARY' });
    expect(lms.calls[0]).toMatchObject({ path: '/batches/NAG-01-B3', query: { entity_code: 'SBX-08' } });

    const t = await get('/trainers/TR-1');
    check(envelope(LmsTrainerDetailDto), t.body);
    expect(t.body.data.sessions).toEqual({ taken: 4, upcoming: 2, notHeld: 0, cancelled: 1, lastTakenAt: '2026-11-21T06:00:00.000Z' });

    const missing = await get('/batches/NOPE-1');
    expect(missing.status).toBe(404);
    expect(missing.body.error.code).toBe('LMS_NOT_FOUND');
  });

  it('ToT and progress (nulls stay null)', async () => {
    const tot = await get('/tot?status=COMPLETED&limit=200');
    check(pagedEnvelope(LmsTotBatchDto), tot.body);
    expect(tot.body.data[0]).toMatchObject({ title: 'Synthetic ToT', nominated: 2, notCleared: 1 });
    expect(lms.calls.at(-1)).toMatchObject({ path: '/tot', query: { status: 'COMPLETED', page_size: '200' } });

    const p = await get('/progress?batchCode=NAG-01-B3&moduleNo=1');
    check(pagedEnvelope(LmsProgressRowDto), p.body);
    expect(p.body.data[0]).toMatchObject({ completionPct: 20, avgAttendancePct: null });
    expect(lms.calls.at(-1)).toMatchObject({ path: '/progress', query: { batch_code: 'NAG-01-B3', module_no: '1' } });
  });

  it('learner rows: names from the Amrut register for a register user, never from the LMS', async () => {
    const reg = await actorWith(['atrisk.view', 'candidates.view']);
    const l = await get('/learners?atRisk=true', reg.token);
    check(pagedEnvelope(LmsLearnerDto), l.body);
    expect(l.body.data[0]).toMatchObject({
      externalStudentId: FAKE_STUDENT_ID,
      learnerCode: 'LRN-0001',
      registerMatch: 'MATCHED',
      studentName: 'Asha Patil',
      studentCode: 'STU-MT66',
      atRisk: [{ reasonCode: 'LOW_ATTENDANCE' }],
    });
    expect(lms.calls.at(-1)).toMatchObject({ path: '/learners', query: { at_risk: 'true' } });

    const noRegister = await actorWith(['atrisk.view']);
    const hidden = await get('/learners', noRegister.token);
    expect(hidden.body.data[0]).toMatchObject({ registerMatch: 'HIDDEN', studentName: null, studentCode: null, learnerCode: 'LRN-0001' });

    lms.learnerItems = [
      { external_student_id: null, learner_code: 'LRN-X' },
      { external_student_id: 'other-system-7', learner_code: 'LRN-Y' },
    ];
    lmsReadsService.clearCache();
    const unknown = await get('/learners', reg.token);
    expect(unknown.body.data.map((r: { registerMatch: string }) => r.registerMatch)).toEqual(['NOT_IN_REGISTER', 'NOT_IN_REGISTER']);
  });

  it('learner progress, assessment results and certificates', async () => {
    const lp = await get(`/learner-progress?externalStudentId=${FAKE_STUDENT_ID}`);
    check(pagedEnvelope(LmsLearnerProgressRowDto), lp.body);
    expect(lp.body.data[0]).toMatchObject({ studentName: 'Asha Patil', progressPct: 40, attendancePct: null });

    const a = await get('/assessment-results?moduleNo=1');
    check(pagedEnvelope(LmsAssessmentResultDto), a.body);
    expect(a.body.data[0].competencyBandSummary).toEqual({
      componentsBanded: 3,
      bands: { band1: 0, band2: 1, band3: 2, band4: 0, band5: 0 },
    });
    expect(lms.calls.at(-1)).toMatchObject({ path: '/assessments/results', query: { module_no: '1' } });

    const c = await get('/certificates?state=ISSUED');
    check(pagedEnvelope(LmsCertificateDto), c.body);
    expect(c.body.data[0]).toMatchObject({ state: 'ISSUED', certificateNo: 'CERT-0001', issueDate: '2026-11-27' });
    expect(JSON.stringify(c.body)).not.toContain(FAKE_LMS_KEY);
  });
});

describe('when the read cannot be answered', () => {
  it('a key without the scope → 503 LMS_SCOPE_MISSING naming the scope', async () => {
    lms.missingScopes = new Set(['learners.read', 'delivery.read']);
    for (const [path, scope] of [
      ['/learners', 'learners.read'],
      ['/certificates', 'learners.read'],
      ['/tot', 'delivery.read'],
    ]) {
      const res = await get(path);
      expect(res.status).toBe(503);
      expect(res.body.error.code).toBe('LMS_SCOPE_MISSING');
      expect(res.body.message).toContain(`"${scope}"`);
      expect(res.body.error.details).toContainEqual({ field: 'scope', message: scope });
    }
    /* Other scopes still answer. */
    expect((await get('/batches/NAG-01-B3')).status).toBe(200);
  });

  it('validates the Panel query before calling the LMS', async () => {
    for (const p of [
      '/learners?atRisk=yes',
      '/learners?enrolmentStatus=DONE',
      '/learners?limit=201',
      '/progress?moduleNo=0',
      '/learner-progress',
      '/certificates?state=LOST',
      '/tot?status=OPEN',
      '/batches/-BAD',
      `/trainers/${'x'.repeat(21)}`,
    ]) {
      const res = await get(p);
      expect([400, 422]).toContain(res.status);
    }
    expect(lms.calls).toHaveLength(0);
  });

  it('LMS down → 503 LMS_UNAVAILABLE', async () => {
    lms.mode = 'down';
    const res = await get('/progress');
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe('LMS_UNAVAILABLE');
  });
});
