/* This suite signs in, registers and calls many times; the per-IP limits are not what it tests. */
process.env.REGISTRATION_RATE_LIMIT_MAX = '1000';
process.env.LOGIN_RATE_LIMIT_MAX = '1000';
process.env.RATE_LIMIT_MAX = '10000';

import ExcelJS from 'exceljs';
import type { Express } from 'express';
import { env } from '../../../src/config/env.config';
import { Student } from '../../../src/database/entities';
import { LmsTrackCodes1798900000000 } from '../../../src/database/migrations/1798900000000-LmsTrackCodes';
import { lmsReadsService } from '../../../src/modules/lms-reads';
import { ROLE_CODES } from '../../../src/modules/roles-permissions/role.constants';
import { withVerhoeffDigit } from '../../../src/modules/students/aadhaar';
import { IMPORT_COLUMNS } from '../../../src/modules/students/student.constants';
import { FAKE_LMS_KEY, startFakeLmsReads, type FakeLmsReads } from '../../helpers/fake-lms-reads';
import {
  actorWith,
  API,
  AppDataSource,
  auth,
  createRoleWith,
  createUser,
  login,
  request,
  resetData,
  setupTestApp,
  teardownTestApp,
} from '../../helpers/test-app';

/*
 * Dynamic LMS, wave 9: with DYNAMIC_MODULES_ENABLED on, import, registration, centre allotment, templates, dropdowns
 * and reports use the LMS's tracks (faked in process): T03, the new AGRI-TECH-2026, and T05 withdrawn. With the switch
 * off, or the LMS unusable, they use the built-in list as before.
 */
let app: Express;
let lms: FakeLmsReads;
let admin: string;
const original = {
  DYNAMIC_MODULES_ENABLED: env.DYNAMIC_MODULES_ENABLED,
  LMS_READS_ENABLED: env.LMS_READS_ENABLED,
  LMS_EXTERNAL_BASE_URL: env.LMS_EXTERNAL_BASE_URL,
  LMS_TENANT_API_KEY: env.LMS_TENANT_API_KEY,
  LMS_READS_TIMEOUT_MS: env.LMS_READS_TIMEOUT_MS,
  LMS_READS_CACHE_SECONDS: env.LMS_READS_CACHE_SECONDS,
};
const setEnv = (v: Partial<typeof original>) => Object.assign(env, v);
const NEW = 'AGRI-TECH-2026';
const track = (code: string, name: string, sort: number, status = 'ACTIVE') => ({
  entity_code: 'SBX-08',
  track_code: code,
  name,
  name_mr: null,
  sort_order: sort,
  status,
  updated_at: '2026-11-25T00:00:00.000Z',
});
const LMS_TRACKS = [
  track('T03', 'Web Design & Development', 2),
  track(NEW, 'Agri Technology', 1),
  track('T05', 'IT Infrastructure (withdrawn)', 3, 'INACTIVE'),
];

beforeAll(async () => {
  app = await setupTestApp();
  lms = await startFakeLmsReads();
});
beforeEach(async () => {
  await resetData();
  /* A Super Admin has no Student Registration right of its own (seed rule), so the actor holds both. */
  const role = await createRoleWith(['registrations.view', 'registrations.create', 'registrations.update']);
  admin = await login((await createUser({ roleCodes: [ROLE_CODES.SUPER_ADMIN, role.code] })).email);
  setEnv({
    DYNAMIC_MODULES_ENABLED: true,
    LMS_READS_ENABLED: true,
    LMS_EXTERNAL_BASE_URL: lms.url,
    LMS_TENANT_API_KEY: FAKE_LMS_KEY,
    LMS_READS_TIMEOUT_MS: 500,
    LMS_READS_CACHE_SECONDS: 30,
  });
  lms.trackItems = LMS_TRACKS;
  lms.mode = 'ok';
  lms.calls = [];
  lmsReadsService.clearCache();
});
afterAll(async () => {
  setEnv(original);
  await lms.close();
  await teardownTestApp();
});

const get = (path: string, token = admin) => request(app).get(`${API}${path}`).set(auth(token));
const masterId = async (table: string, value: string): Promise<string> =>
  (await AppDataSource.query(`SELECT "id" FROM "${table}" WHERE "code" = upper($1) OR lower("name") = lower($1)`, [value]))[0].id;
let seq = 0;
const aadhaar = () => withVerhoeffDigit(`5678901${String(10000 + ++seq).slice(-4)}`);

async function registration(technology: string) {
  const n = ++seq;
  return {
    first_name: 'Asha',
    last_name: 'Patil',
    father_name: 'Ramesh Patil',
    mother_name: 'Sunita Patil',
    email: `asha${n}@example.invalid`,
    date_of_birth: '2003-04-12',
    current_address: 'Flat 4, Shivaji Nagar, Pune',
    aadhaar_number: aadhaar(),
    mobile_number: `98765${String(10000 + n).slice(-5)}`,
    religion: 'हिंदू',
    caste_id: await masterId('castes', 'ब्राह्मण'),
    region_id: await masterId('regions', 'PUN'),
    technology,
    education_id: await masterId('educations', 'B.Com'),
  };
}
const register = async (technology: string) =>
  request(app)
    .post(`${API}/student-registrations`)
    .send({ ...(await registration(technology)), declaration_accepted: true });
const fields = (res: { body: { error?: { details?: { field: string }[] } } }) => (res.body.error?.details ?? []).map((d) => d.field);

async function importRows(technologies: string[]) {
  const header = IMPORT_COLUMNS.map((c) => c.field);
  const rows = technologies.map((technology) => {
    const n = ++seq;
    const v: Record<string, string> = {
      source_record_id: `MA-TR-${n}`,
      first_name: 'Asha',
      last_name: `Tester${String.fromCharCode(97 + (n % 26))}`,
      father_name: 'Ramesh',
      mother_name: 'Sunita',
      email: `imp${n}@example.invalid`,
      date_of_birth: '2003-04-12',
      current_address: 'Flat 0, Test Lane',
      aadhaar_number: aadhaar(),
      mobile_number: `+91 97${String(10000000 + n).slice(-8)}`,
      religion: 'हिंदू',
      caste: 'ब्राह्मण',
      course_centre: 'Pune',
      technology,
      education_qualification: 'Graduate',
      approval_status: 'APPROVED',
      approved_at: '2026-01-10T06:30:00Z',
      doc_income_ews_barcode: '271234567890123456',
      doc_domicile_barcode: '281234567890123456',
    };
    for (const f of header.filter((h) => h.startsWith('doc_') && !h.endsWith('_barcode'))) v[f] = 'Yes';
    return header.map((h) => `"${(v[h] ?? '').replace(/"/g, '""')}"`).join(',');
  });
  const op = await login((await createUser({ roleCodes: ['IMPORT_OPERATOR'] })).email);
  const up = await request(app)
    .post(`${API}/imports`)
    .set(auth(op))
    .attach('file', Buffer.from([header.join(','), ...rows].join('\n')), `tracks${seq}.csv`);
  expect(up.status).toBe(201);
  const list = (await request(app).get(`${API}/imports/${up.body.data.id}/rows`).set(auth(op))).body.data as {
    trackCode?: string | null;
    issues: { field: string; code: string }[];
  }[];
  return { batch: up.body.data, rows: list, op };
}
const trackIssues = (rows: { issues: { field: string; code: string }[] }[]) =>
  rows.map((r) => r.issues.filter((i) => i.field === 'technology').map((i) => i.code));

async function centre(technologyCodes: string[], over: Record<string, unknown> = {}) {
  const n = ++seq;
  const [state] = await AppDataSource.query(`INSERT INTO "states" ("name", "code") VALUES ($1, $2) RETURNING "id"`, [
    `State ${n}`,
    `S${n}`,
  ]);
  const [district] = await AppDataSource.query(`INSERT INTO "districts" ("stateId", "name", "code") VALUES ($1, $2, $3) RETURNING "id"`, [
    state.id,
    `District ${n}`,
    `D${n}`,
  ]);
  return request(app)
    .post(`${API}/cms/centres`)
    .set(auth(admin))
    .send({ name: `Centre ${n}`, code: `CTR-${n}`, districtId: district.id, technologyCodes, ...over });
}
const codesOf = (list: { code: string }[]) => list.map((t) => t.code);

describe('the list, switch on', () => {
  it('feeds the registration form, the import reference and the EDP portal from one cached read', async () => {
    const form = await get('/student-registrations/tracks');
    expect(form.body.data).toEqual({
      source: 'lms',
      tracks: [
        { code: NEW, name: 'Agri Technology', nameMr: null },
        { code: 'T03', name: 'Web Design & Development', nameMr: null },
      ],
    });
    expect(codesOf((await get('/imports/reference')).body.data.tracks)).toEqual([NEW, 'T03']);
    expect(codesOf((await request(app).get(`${API}/edp/options`)).body.data.tracks)).toEqual([NEW, 'T03']);
    expect(lms.calls.filter((c) => c.path === '/tracks')).toHaveLength(1);
  });

  it('needs a registration right', async () => {
    expect((await request(app).get(`${API}/student-registrations/tracks`)).status).toBe(401);
    const { token } = await actorWith(['imports.view']);
    expect((await get('/student-registrations/tracks', token)).status).toBe(403);
    const { token: entry } = await actorWith(['registrations.create']);
    expect((await get('/student-registrations/tracks', entry)).status).toBe(200);
  });

  it('a change in the LMS is seen as soon as the cached answers are dropped', async () => {
    await get('/student-registrations/tracks');
    lms.trackItems = [...LMS_TRACKS, track('T13', 'Drone Pilot', 9)];
    lmsReadsService.clearCache();
    expect(codesOf((await get('/student-registrations/tracks')).body.data.tracks)).toEqual([NEW, 'T03', 'T13']);
  });
});

describe('registration, switch on', () => {
  it('accepts a track of the LMS by code or name, and shows its name', async () => {
    for (const technology of [NEW, 'agri technology']) {
      const res = await register(technology);
      expect(res.status).toBe(201);
      const s = await AppDataSource.getRepository(Student).findOneByOrFail({ code: res.body.data.registration_id });
      expect(s.trackCode).toBe(NEW);
      expect((await get(`/student-registrations/${s.id}`)).body.data).toMatchObject({ trackCode: NEW, trackName: 'Agri Technology' });
    }
    expect((await get('/student-registrations')).body.data[0]).toMatchObject({ trackCode: NEW, trackName: 'Agri Technology' });
  });

  it.each(['T05', 'T07', 'Cyber Security', 'IT Infrastructure (withdrawn)'])(
    'refuses %s, which the LMS does not offer',
    async (technology) => {
      const res = await register(technology);
      expect(res.status).toBe(422);
      expect(fields(res)).toEqual(['body.technology']);
    },
  );

  it('an edit keeps a withdrawn track, and refuses a change to another withdrawn one', async () => {
    setEnv({ DYNAMIC_MODULES_ENABLED: false });
    const made = await register('T05');
    setEnv({ DYNAMIC_MODULES_ENABLED: true });
    const s = await AppDataSource.getRepository(Student).findOneByOrFail({ code: made.body.data.registration_id });
    const body = await registration('T05');
    const kept = await request(app)
      .patch(`${API}/student-registrations/${s.id}`)
      .set(auth(admin))
      .send({ ...body, first_name: 'Usha' });
    expect(kept.status).toBe(200);
    expect(kept.body.data).toMatchObject({ firstName: 'Usha', trackCode: 'T05', trackName: 'IT Infrastructure (withdrawn)' });
    const other = await request(app)
      .patch(`${API}/student-registrations/${s.id}`)
      .set(auth(admin))
      .send({ ...body, technology: 'T07' });
    expect([other.status, fields(other)]).toEqual([422, ['body.technology']]);
  });
});

describe('import, switch on', () => {
  it('matches the LMS’s tracks, flags the rest, and stores the code', async () => {
    const { batch, rows } = await importRows([
      NEW,
      'Agri Technology',
      'Web Design & Development',
      'Cyber Security',
      'T05',
      'Accounting & Financial Management',
    ]);
    expect(trackIssues(rows)).toEqual([[], [], [], ['REF_UNKNOWN'], ['REF_UNKNOWN'], ['TRACK_NOT_OFFERED']]);
    expect(batch.counts.valid).toBe(3);
  });

  it('finalises a row with a track of the LMS into the register, its filter and its reports', async () => {
    const { batch } = await importRows([NEW]);
    const rv = await login((await createUser({ roleCodes: ['IMPORT_REVIEWER'] })).email);
    const fin = await request(app).post(`${API}/imports/${batch.id}/finalise`).set(auth(rv)).send({ confirmCode: batch.code });
    expect(fin.status).toBe(200);
    const list = await get(`/students?track=${NEW}`);
    expect(list.body.data).toHaveLength(1);
    expect(list.body.data[0]).toMatchObject({ trackCode: NEW, trackName: 'Agri Technology' });
    expect((await get('/students/summary')).body.data.byTrack).toEqual([
      expect.objectContaining({ code: NEW, name: 'Agri Technology', applications: 1 }),
      expect.objectContaining({ code: 'T03', applications: 0 }),
      expect.objectContaining({ code: null }),
    ]);
  });

  it('the report still counts a withdrawn track, under its name', async () => {
    setEnv({ DYNAMIC_MODULES_ENABLED: false });
    await register('T05');
    setEnv({ DYNAMIC_MODULES_ENABLED: true });
    expect((await get('/students/summary')).body.data.byTrack).toContainEqual(
      expect.objectContaining({ code: 'T05', name: 'IT Infrastructure (withdrawn)', applications: 1 }),
    );
  });

  it('the templates hold tracks on offer and import without an issue', async () => {
    const csv = (await get('/imports/template.csv')).text;
    expect(csv).toContain('Agri Technology');
    expect(csv).not.toContain('Cyber Security');
    const xlsx = await get('/imports/template.xlsx')
      .buffer(true)
      .parse((res, cb) => {
        const parts: Buffer[] = [];
        res.on('data', (d: Buffer) => parts.push(d));
        res.on('end', () => cb(null, Buffer.concat(parts)));
      });
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(xlsx.body as ArrayBuffer);
    const help = wb
      .getWorksheet('Instructions')!
      .getSheetValues()
      .map((r) => JSON.stringify(r))
      .join('\n');
    expect(help).toContain(NEW);
    expect(help).not.toContain('T05');
    const up = await request(app)
      .post(`${API}/imports`)
      .set(auth(admin))
      .attach('file', xlsx.body as Buffer, 'template.xlsx');
    expect(trackIssues((await get(`/imports/${up.body.data.id}/rows`)).body.data).flat()).toEqual([]);
  });
});

describe('centre allotment, switch on', () => {
  it('offers the LMS’s tracks and allots one the Admin Panel has no row for, leaving its own list alone', async () => {
    const before = await AppDataSource.query(`SELECT * FROM "technology_tracks" ORDER BY "id"`);
    expect(codesOf((await get('/cms/centres/technology-options')).body.data)).toEqual([NEW, 'T03']);
    const res = await centre(['T03', NEW.toLowerCase()]);
    expect(res.status).toBe(201);
    expect(res.body.data.technologies).toEqual([
      { code: 'T03', name: 'Web Design & Development', usable: true },
      { code: NEW, name: 'Agri Technology', usable: true },
    ]);
    const { id } = res.body.data;
    expect(codesOf((await get(`/cms/centres?technologyCode=${NEW}`)).body.data.map((c: { code: string }) => c))).toEqual([
      res.body.data.code,
    ]);
    expect(codesOf((await request(app).get(`${API}/edp/centres/${id}/technologies`)).body.data)).toEqual(['T03', NEW]);

    const removed = await request(app)
      .patch(`${API}/cms/centres/${id}`)
      .set(auth(admin))
      .send({ technologyCodes: ['T03'] });
    expect(codesOf(removed.body.data.technologies)).toEqual(['T03']);
    const again = await request(app)
      .patch(`${API}/cms/centres/${id}`)
      .set(auth(admin))
      .send({ technologyCodes: ['T03', NEW] });
    expect(codesOf(again.body.data.technologies)).toEqual(['T03', NEW]);
    expect(await AppDataSource.query(`SELECT * FROM "technology_tracks" ORDER BY "id"`)).toEqual(before);
  });

  it.each([['T05'], ['T07'], ['NO-SUCH']])('refuses %s, which the LMS does not offer', async (code) => {
    expect((await centre([code])).status).toBe(400);
  });

  it('a track the LMS withdrew later stays allotted but cannot be chosen', async () => {
    const { id } = (await centre([NEW])).body.data;
    lms.trackItems = [track('T03', 'Web Design & Development', 1), track(NEW, 'Agri Technology', 2, 'INACTIVE')];
    lmsReadsService.clearCache();
    expect((await get(`/cms/centres/${id}`)).body.data.technologies).toEqual([{ code: NEW, name: 'Agri Technology', usable: false }]);
    expect((await request(app).get(`${API}/edp/centres/${id}/technologies`)).body.data).toEqual([]);
    const save = await request(app)
      .patch(`${API}/cms/centres/${id}`)
      .set(auth(admin))
      .send({ name: 'Centre Renamed', technologyCodes: [NEW] });
    expect(save.status).toBe(200);
  });

  it('switched off again: the LMS’s track stays stored, not usable, and the centre can still be saved', async () => {
    const { id } = (await centre(['T03', NEW])).body.data;
    setEnv({ DYNAMIC_MODULES_ENABLED: false });
    expect((await get(`/cms/centres/${id}`)).body.data.technologies).toEqual([
      { code: 'T03', name: 'Web Design & Development', usable: true },
      { code: NEW, name: 'Agri Technology', usable: false },
    ]);
    const save = await request(app)
      .patch(`${API}/cms/centres/${id}`)
      .set(auth(admin))
      .send({ technologyCodes: ['T03', NEW, 'T07'] });
    expect(codesOf(save.body.data.technologies)).toEqual(['T03', 'T07', NEW]);
    expect((await centre([NEW])).status).toBe(400);
  });
});

describe('the fallback', () => {
  it.each(['down', 'slow', 'drop'] as const)('LMS %s: the built-in list, asked once, and everything works', async (mode) => {
    lms.mode = mode;
    const form = await get('/student-registrations/tracks');
    expect([form.body.data.source, form.body.data.tracks.length]).toEqual(['fixed', 12]);
    expect((await register('Cyber Security')).status).toBe(201);
    expect((await register(NEW)).status).toBe(422);
    expect(trackIssues((await importRows(['T07', NEW])).rows)).toEqual([[], ['REF_UNKNOWN']]);
    expect((await get('/cms/centres/technology-options')).body.data).toHaveLength(12);
    expect(lms.calls).toHaveLength(1);
  });

  it('LMS lost after a good read: the LMS’s last list stays', async () => {
    setEnv({ LMS_READS_CACHE_SECONDS: 0 });
    await get('/student-registrations/tracks');
    lms.mode = 'down';
    for (let i = 0; i < 3; i++) expect((await get('/student-registrations/tracks')).body.data.source).toBe('lms');
    expect(lms.calls).toHaveLength(2);
  });

  it('an empty LMS, or its reads switched off: the built-in list', async () => {
    lms.trackItems = [];
    expect((await get('/student-registrations/tracks')).body.data.source).toBe('fixed');
    lms.trackItems = LMS_TRACKS;
    setEnv({ LMS_READS_ENABLED: false });
    expect((await get('/student-registrations/tracks')).body.data.source).toBe('fixed');
  });

  it('never shows the key or the address of the LMS', async () => {
    lms.mode = 'down';
    const text = JSON.stringify((await get('/student-registrations/tracks')).body);
    expect(text).not.toContain(FAKE_LMS_KEY);
    expect(text).not.toContain(lms.url);
  });
});

describe('switch off (default)', () => {
  it('uses the built-in list and asks the LMS nothing', async () => {
    setEnv({ DYNAMIC_MODULES_ENABLED: false });
    const form = await get('/student-registrations/tracks');
    expect([form.body.data.source, form.body.data.tracks.length]).toEqual(['fixed', 12]);
    expect((await register('T12')).status).toBe(201);
    expect((await register(NEW)).status).toBe(422);
    expect((await get('/imports/template.csv')).text).toContain('AI-ML Engineer');
    expect((await get('/students/summary')).body.data.byTrack).toHaveLength(13);
    expect(lms.calls).toHaveLength(0);
  });
});

describe('migration LmsTrackCodes', () => {
  const run = async (dir: 'up' | 'down') => {
    const q = AppDataSource.createQueryRunner();
    await q.startTransaction();
    try {
      await new LmsTrackCodes1798900000000()[dir](q);
      await q.commitTransaction();
    } catch (err) {
      await q.rollbackTransaction();
      throw err;
    } finally {
      await q.release();
    }
  };

  it('down refuses while a student or a centre uses a longer code, and changes nothing', async () => {
    await register(NEW);
    await centre([NEW]);
    await expect(run('down')).rejects.toThrow(/1 student\(s\) and 1 centre allocation\(s\)/);
    expect((await get('/student-registrations')).body.data[0].trackCode).toBe(NEW);
  });

  it('down and up again keep every other row', async () => {
    const { id } = (await centre(['T03', NEW])).body.data;
    await request(app)
      .patch(`${API}/cms/centres/${id}`)
      .set(auth(admin))
      .send({ technologyCodes: ['T03'] });
    await register('T03');
    await run('down');
    const [col] = await AppDataSource.query(
      `SELECT character_maximum_length AS n FROM information_schema.columns WHERE table_name = 'students' AND column_name = 'trackCode'`,
    );
    expect(col.n).toBe(4);
    await run('up');
    expect((await get(`/cms/centres/${id}`)).body.data.technologies).toEqual([
      { code: 'T03', name: 'Web Design & Development', usable: true },
    ]);
    expect((await get('/student-registrations')).body.data[0].trackCode).toBe('T03');
  });

  it('the database refuses an allocation with both kinds of track, with none, or with a malformed code', async () => {
    const { id } = (await centre(['T03'])).body.data;
    const trackId = await masterId('technology_tracks', 'T03');
    const insert = (a: string | null, b: string | null, c: string | null) =>
      AppDataSource.query(
        `INSERT INTO "edp_centre_technologies" ("centreId", "technologyTrackId", "lmsTrackCode", "lmsTrackName") VALUES ($1, $2, $3, $4)`,
        [id, a, b, c],
      );
    await expect(insert(trackId, 'X-1', 'X')).rejects.toThrow(/CHK_edp_centre_technologies_one_track/);
    await expect(insert(null, null, null)).rejects.toThrow(/CHK_edp_centre_technologies_one_track/);
    await expect(insert(null, 'bad code', 'X')).rejects.toThrow(/CHK_edp_centre_technologies_lms_code/);
    await insert(null, 'X-1', 'X');
    await expect(insert(null, 'X-1', 'X')).rejects.toThrow(/UQ_edp_centre_technologies_lms_active/);
  });
});
