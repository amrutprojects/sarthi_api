import type { Express } from 'express';
import { env } from '../../../src/config/env.config';
import { lmsReadsService } from '../../../src/modules/lms-reads';
import { LmsCourseDto, LmsCurriculumDto } from '../../../src/modules/lms-reads/lms-reads.openapi';
import { FAKE_LMS_KEY, startFakeLmsReads, type FakeLmsReads } from '../../helpers/fake-lms-reads';
import { actorWith, API, AppDataSource, auth, request, setupTestApp, superAdmin, teardownTestApp } from '../../helpers/test-app';

/* Dynamic LMS, wave 9: /api/v1/lms-reads/courses and /courses/:courseCode/curriculum, with the LMS faked in process. */
let app: Express;
let lms: FakeLmsReads;
let admin: string;
const original = {
  DYNAMIC_MODULES_ENABLED: env.DYNAMIC_MODULES_ENABLED,
  LMS_READS_ENABLED: env.LMS_READS_ENABLED,
  LMS_EXTERNAL_BASE_URL: env.LMS_EXTERNAL_BASE_URL,
  LMS_TENANT_API_KEY: env.LMS_TENANT_API_KEY,
  LMS_READS_TIMEOUT_MS: env.LMS_READS_TIMEOUT_MS,
};
const setEnv = (v: Partial<typeof original>) => Object.assign(env, v);
const COURSES = '/courses';
const CURRICULUM = '/courses/SYN-COURSE/curriculum';
const get = (path: string, token = admin) => request(app).get(`${API}/lms-reads${path}`).set(auth(token));

beforeAll(async () => {
  app = await setupTestApp();
  lms = await startFakeLmsReads();
  admin = (await superAdmin()).token;
  await AppDataSource.query(`INSERT INTO "panel_settings" ("key", "value") VALUES ('lms.live_data', '{"enabled": true}')`);
});
afterAll(async () => {
  setEnv(original);
  await lms.close();
  await teardownTestApp();
});
beforeEach(() => {
  setEnv({
    DYNAMIC_MODULES_ENABLED: true,
    LMS_READS_ENABLED: true,
    LMS_EXTERNAL_BASE_URL: lms.url,
    LMS_TENANT_API_KEY: FAKE_LMS_KEY,
    LMS_READS_TIMEOUT_MS: 500,
  });
  lmsReadsService.clearCache();
  lms.mode = 'ok';
  lms.curriculumOn = true;
  lms.calls = [];
});

describe('the switches', () => {
  it.each([COURSES, CURRICULUM])('%s: 404 DYNAMIC_MODULES_DISABLED while the dynamic switch is off', async (path) => {
    setEnv({ DYNAMIC_MODULES_ENABLED: false });
    const res = await get(path);
    expect([res.status, res.body.error.code]).toEqual([404, 'DYNAMIC_MODULES_DISABLED']);
    expect(lms.calls).toHaveLength(0);
  });

  it.each([COURSES, CURRICULUM])('%s: 404 LMS_READS_DISABLED while the LMS reads are off', async (path) => {
    setEnv({ LMS_READS_ENABLED: false });
    const res = await get(path);
    expect([res.status, res.body.error.code]).toEqual([404, 'LMS_READS_DISABLED']);
    expect(lms.calls).toHaveLength(0);
  });

  it.each([COURSES, CURRICULUM])('%s: 404 LMS_LIVE_DATA_OFF while “Show live LMS data” is off', async (path) => {
    await AppDataSource.query(`UPDATE "panel_settings" SET "value" = '{"enabled": false}' WHERE "key" = 'lms.live_data'`);
    const res = await get(path);
    await AppDataSource.query(`UPDATE "panel_settings" SET "value" = '{"enabled": true}' WHERE "key" = 'lms.live_data'`);
    expect([res.status, res.body.error.code]).toEqual([404, 'LMS_LIVE_DATA_OFF']);
    expect(lms.calls).toHaveLength(0);
  });
});

describe('permissions', () => {
  it('needs a session and a curriculum right', async () => {
    const { token } = await actorWith(['lms-entities.view', 'centres.view']);
    for (const path of [COURSES, CURRICULUM]) {
      expect((await request(app).get(`${API}/lms-reads${path}`)).status).toBe(401);
      expect((await get(path, token)).status).toBe(403);
    }
    expect(lms.calls).toHaveLength(0);
  });

  it.each(['lms-courses.view', 'lms-course-modules.view', 'lms-track-variants.view', 'lms.view'])('%s opens both', async (code) => {
    const { token } = await actorWith([code]);
    for (const path of [COURSES, CURRICULUM]) expect((await get(path, token)).status).toBe(200);
  });
});

describe('answers', () => {
  it('lists the courses, without the trainers the LMS sends beside them', async () => {
    const res = await get(`${COURSES}?page=1&limit=50`);
    expect(res.body.data).toEqual([{ code: 'SYN-COURSE', entityCode: 'SBX-08', status: 'PUBLISHED' }]);
    expect(LmsCourseDto.safeParse(res.body.data[0]).success).toBe(true);
    expect(res.body.meta).toEqual({ page: 1, limit: 50, total: 1, totalPages: 1 });
    expect(JSON.stringify(res.body)).not.toContain('Synthetic Trainer');
    expect(lms.calls[0]).toMatchObject({ path: '/catalogue', query: { page: '1', page_size: '50' }, apiKey: FAKE_LMS_KEY });
  });

  it('gives the curriculum in the documented shape, live, and from the cache the second time', async () => {
    const res = await get(CURRICULUM);
    expect(res.status).toBe(200);
    expect(LmsCurriculumDto.safeParse(res.body.data).error).toBeUndefined();
    expect(res.body).toMatchObject({ source: 'live', data: { courseCode: 'SYN-COURSE', versionNo: 4 } });
    expect(res.body.data.modules[1]).toMatchObject({ moduleNo: 7, trackCode: 'T-NEW', title: null, mandatory: null, units: [] });
    expect((await get(CURRICULUM)).headers['x-lms-cache']).toBe('HIT');
    expect(lms.calls).toHaveLength(1);
  });

  it('404 LMS_NOT_FOUND when the LMS has its switch off, or does not know the course', async () => {
    const unknown = await get('/courses/NO-SUCH/curriculum');
    expect([unknown.status, unknown.body.error.code]).toEqual([404, 'LMS_NOT_FOUND']);
    lms.curriculumOn = false;
    const off = await get(CURRICULUM);
    expect([off.status, off.body.error.code]).toEqual([404, 'LMS_NOT_FOUND']);
  });

  it.each([
    ['down', 'LMS_UNAVAILABLE'],
    ['slow', 'LMS_TIMEOUT'],
    ['drop', 'LMS_UNREACHABLE'],
  ] as const)('LMS %s → 503 %s, without key or address', async (mode, code) => {
    lms.mode = mode;
    const res = await get(CURRICULUM);
    expect([res.status, res.body.error.code]).toEqual([503, code]);
    expect(JSON.stringify(res.body)).not.toContain(FAKE_LMS_KEY);
    expect(JSON.stringify(res.body)).not.toContain(lms.url);
  });

  it.each(['/courses/a%2Fb/curriculum', '/courses/..%2Fsummary/curriculum', `/courses/${'x'.repeat(41)}/curriculum`, '/courses?limit=0'])(
    '%s is refused before any LMS call',
    async (path) => {
      expect((await get(path)).status).toBe(422);
      expect(lms.calls).toHaveLength(0);
    },
  );
});
