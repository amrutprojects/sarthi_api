/* One call per write route; the per-IP limit is not what it tests. */
process.env.RATE_LIMIT_MAX = '10000';

import type { Express, Router } from 'express';
import { env } from '../../../src/config/env.config';
import { LMS_CURRICULUM_READ_ONLY } from '../../../src/lms/curriculum-read-only';
import { lmsCourseRouter } from '../../../src/lms/course/course.routes';
import { lmsCourseModuleRouter } from '../../../src/lms/course-module/course-module.routes';
import { lmsTrackVariantRouter } from '../../../src/lms/track-variant/track-variant.routes';
import { actorWith, API, AppDataSource, auth, request, setupTestApp, superAdmin, teardownTestApp } from '../../helpers/test-app';

/*
 * Dynamic LMS, wave 9: with DYNAMIC_MODULES_ENABLED on, the Course, Module and Track Variant masters refuse every write
 * and stay readable. The write routes are read from the routers, so a route added later is covered by this test too.
 */
let app: Express;
let admin: string;
let entityId: string;
let courseId: string;
const original = env.DYNAMIC_MODULES_ENABLED;
const switchTo = (on: boolean) => Object.assign(env, { DYNAMIC_MODULES_ENABLED: on });

const UUID = '00000000-0000-4000-8000-000000000000';
type Layer = { route?: { path: string; methods: Record<string, boolean> } };
const routesOf = (base: string, router: Router) =>
  (router.stack as unknown as Layer[]).flatMap(({ route }) =>
    route ? Object.keys(route.methods).map((method) => ({ method, path: base + route.path.replace(/:\w+/g, UUID) })) : [],
  );
const ROUTES = [
  ...routesOf('/lms/courses', lmsCourseRouter),
  ...routesOf('/lms/course-modules', lmsCourseModuleRouter),
  ...routesOf('/lms/track-variants', lmsTrackVariantRouter),
];
const WRITES = ROUTES.filter((r) => r.method !== 'get');
const call = (method: string, path: string) =>
  (request(app) as unknown as Record<string, (p: string) => ReturnType<ReturnType<typeof request>['get']>>)[method](`${API}${path}`);
const tables = ['lms_courses', 'lms_course_modules', 'lms_track_variants'];
const snapshot = () => Promise.all(tables.map((t) => AppDataSource.query(`SELECT * FROM "${t}" ORDER BY "id"`)));

beforeAll(async () => {
  app = await setupTestApp();
  admin = (await superAdmin()).token;
  switchTo(false);
  const entity = await request(app)
    .post(`${API}/lms/entities`)
    .set(auth(admin))
    .send({ name: 'Read Only Entity', code: 'RO1', defaultLanguage: 'en' });
  expect(entity.body).toMatchObject({ success: true });
  entityId = entity.body.data.id;
  const course = await request(app)
    .post(`${API}/lms/courses`)
    .set(auth(admin))
    .send({ entityId, code: 'RO-COURSE', title: 'Read Only Course' });
  expect(course.status).toBe(201);
  courseId = course.body.data.id;
});
afterEach(() => switchTo(false));
afterAll(async () => {
  switchTo(original);
  await teardownTestApp();
});

it('covers the three masters and their nested parts', () => {
  expect(WRITES.length).toBeGreaterThanOrEqual(40);
  for (const part of ['phases', 'track-modules', 'learning-components', 'oft-cards', 'assessment-components', 'readiness-gates'])
    expect(WRITES.some((r) => r.method === 'post' && r.path.endsWith(`/${part}`))).toBe(true);
});

describe('switch on', () => {
  it.each(WRITES)('$method $path is refused', async ({ method, path }) => {
    switchTo(true);
    const before = await snapshot();
    const res = await call(method, path).set(auth(admin)).send({});
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe(LMS_CURRICULUM_READ_ONLY);
    expect(res.body.message).toMatch(/managed in the LMS/);
    expect(await snapshot()).toEqual(before);
  });

  it('refuses a complete, valid write too', async () => {
    switchTo(true);
    const before = await snapshot();
    const post = await request(app).post(`${API}/lms/courses`).set(auth(admin)).send({ entityId, code: 'RO-NEW', title: 'A New Course' });
    const patch = await request(app).patch(`${API}/lms/courses/${courseId}`).set(auth(admin)).send({ title: 'Another Title' });
    const del = await request(app).delete(`${API}/lms/courses/${courseId}`).set(auth(admin));
    expect([post.status, patch.status, del.status]).toEqual([409, 409, 409]);
    expect(await snapshot()).toEqual(before);
  });

  it('reads are as they were, and still need their right', async () => {
    switchTo(true);
    for (const path of [
      '/lms/courses',
      '/lms/courses/options',
      `/lms/courses/${courseId}`,
      '/lms/course-modules',
      '/lms/course-modules/prescribed',
      '/lms/track-variants',
      '/lms/track-variants/form-options',
    ])
      expect([path, (await request(app).get(`${API}${path}`).set(auth(admin))).status]).toEqual([path, 200]);
    const { token } = await actorWith(['users.view']);
    expect((await request(app).get(`${API}/lms/courses`).set(auth(token))).status).toBe(403);
  });

  it('still asks for a session first', async () => {
    switchTo(true);
    expect((await request(app).post(`${API}/lms/courses`).send({})).status).toBe(401);
  });

  it('leaves the other LMS masters writable', async () => {
    switchTo(true);
    const res = await request(app).patch(`${API}/lms/entities/${entityId}`).set(auth(admin)).send({ name: 'Read Only Entity Two' });
    expect(res.status).toBe(200);
    expect((await request(app).post(`${API}/lms/calendars`).set(auth(admin)).send({})).body.error.code).not.toBe(LMS_CURRICULUM_READ_ONLY);
  });
});

describe('switch off (default)', () => {
  it.each(WRITES)('$method $path is not refused by the switch', async ({ method, path }) => {
    const res = await call(method, path).set(auth(admin)).send({});
    expect(res.body.error?.code).not.toBe(LMS_CURRICULUM_READ_ONLY);
  });

  it('writes work', async () => {
    const res = await request(app).patch(`${API}/lms/courses/${courseId}`).set(auth(admin)).send({ title: 'Changed Title' });
    expect(res.status).toBe(200);
    expect(res.body.data.title).toBe('Changed Title');
  });
});

describe('GET /auth/me', () => {
  it.each([false, true])('tells the panel the switch: %s', async (on) => {
    switchTo(on);
    const res = await request(app).get(`${API}/auth/me`).set(auth(admin));
    expect(res.body.data.features).toEqual({ dynamicModules: on });
  });
});
