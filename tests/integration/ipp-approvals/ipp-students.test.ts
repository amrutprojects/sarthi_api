import crypto, { randomUUID } from 'crypto';
import type { Express } from 'express';
import { env } from '../../../src/config/env.config';
import { ippStudentsService } from '../../../src/modules/ipp-approvals/ipp-students';
import { createLmsClient } from '../../../src/modules/lms-sync/lms-client';
import { createLmsSyncWorker, type LmsSyncWorker } from '../../../src/modules/lms-sync/lms-sync.worker';
import { FakeLms } from '../../helpers/fake-lms';
import {
  audits,
  divisionalOfficer,
  removeIppStudents,
  resetIpp,
  restoreLink,
  seedDistricts,
  signedIn,
  submit,
  switchLink,
  wireApplication,
  wireBatch,
} from '../../helpers/ipp';
import { API, AppDataSource, auth, request, setupTestApp, superAdmin, teardownTestApp, type TestActor } from '../../helpers/test-app';

/*
 * Final approval → student register → LMS (docs/ipp-approvals.md, "To the LMS"). The final approval (the Head Officer's,
 * or the Super Admin's while Head Office approval is off) adds the application to the register as an eligible student
 * (RECEIVED, source IPP); the existing LMS sync then sends it with the existing LMS student API, faked here by an
 * in-process server that checks the record as the LMS does (tests/helpers/fake-lms.ts).
 */
const BASE = `${API}/ipp-approvals`;
const KEY = `test-tenant-key-${crypto.randomBytes(12).toString('hex')}`;
const TENANT = env.LMS_TENANT_CODE ?? '';
if (!TENANT) throw new Error('LMS_TENANT_CODE must be set for this test (tests/helpers/set-env.ts)');
const fake = new FakeLms(KEY);
const EDUCATION = 'BCA (IPP synthetic)';

let app: Express;
let districts: Record<'PUN' | 'NAS' | 'THA', string>;
let pune: TestActor;
let coep: TestActor;
let head: TestActor;
let admin: TestActor;
let worker: LmsSyncWorker;
let educationId: string;

beforeAll(async () => {
  app = await setupTestApp();
  districts = await seedDistricts();
  pune = await divisionalOfficer([districts.PUN], 'Officer Pune');
  coep = await signedIn(['COEP'], 'Officer COEP');
  head = await signedIn(['HEAD_OFFICER'], 'Officer Head');
  admin = await superAdmin();
  [{ id: educationId }] = (await AppDataSource.query(
    `INSERT INTO "educations" ("code", "name") VALUES ('IPP_SYN_EDU', $1) RETURNING "id"`,
    [EDUCATION],
  )) as { id: string }[];
  await fake.start();
  worker = createLmsSyncWorker({
    ds: AppDataSource,
    client: createLmsClient({ baseUrl: fake.url, apiKey: KEY, timeoutMs: 3_000, maxRetries: 1, baseDelayMs: 1, maxDelayMs: 5 }),
    tenantCode: TENANT,
    batchSize: 50,
    followMinAgeSeconds: 0,
  });
  switchLink(true);
});
afterAll(async () => {
  restoreLink();
  await removeIppStudents();
  await AppDataSource.query(`DELETE FROM "educations" WHERE "code" = 'IPP_SYN_EDU'`);
  await fake.stop();
  await teardownTestApp();
});
beforeEach(resetIpp);

const post = (who: TestActor, path: string, body: object = {}) => request(app).post(`${BASE}${path}`).set(auth(who.token)).send(body);
const approve = (who: TestActor, id: string) => post(who, `/applications/${id}/approve`, { reason: 'Documents match the originals' });
const headOffice = (enabled: boolean) => request(app).put(`${BASE}/head-office`).set(auth(admin.token)).send({ enabled });

const field = (key: string, step: 1 | 2, text: string) => ({ key, step, label_en: key, label_mr: key, type: 'TEXT', text });
/* IPP's form as it reads it out, every answer the LMS needs filled (`over` replaces answers by key; null leaves one out). */
function form(n: number, over: Record<string, string | null> = {}) {
  const answers: Record<string, [1 | 2, string]> = {
    first_name: [1, 'Asha'],
    last_name: [1, `Patil${n}`],
    father_name: [1, 'Ramesh Patil'],
    mother_name: [1, 'Sunita Patil'],
    email: [1, `asha.ipp${n}@example.invalid`],
    date_of_birth: [1, '2003-04-15'],
    current_address: [1, '12 Synthetic Road, Pune'],
    permanent_address: [1, '14 Synthetic Lane, Pune'],
    landmark: [1, 'Near the synthetic temple'],
    pin_code: [1, '411001'],
    district_id: [1, 'Pune'],
    taluka: [1, 'Haveli'],
    aadhaar_number: [1, 'XXXX-XXXX-1234'],
    mobile_number: [1, `98765${String(n).padStart(5, '0')}`],
    religion: [1, 'MARKER-RELIGION'],
    caste_id: [1, 'ब्राह्मण'],
    gender: [1, 'Female'],
    marital_status: [1, 'Unmarried'],
    alternate_mobile_number: [1, ''],
    alternate_email: [1, ''],
    disability_status: [1, 'No'],
    region_id: [2, 'Pune'],
    centre_id: [2, 'Synthetic Centre'],
    technology: [2, 'Web Design & Development'],
    education_id: [2, EDUCATION],
    qualification_name: [2, 'BCA'],
    qualification_stream: [2, 'Computer Applications'],
    qualification_board: [2, 'Synthetic University'],
    qualification_completed_on: [2, '2024-06-01'],
    grading_type: [2, 'Percentage'],
    score: [2, '72.5%'],
    qualification_class: [2, 'First Class'],
  };
  return Object.entries(answers)
    .filter(([key]) => over[key] !== null)
    .map(([key, [step, text]]) => field(key, step, over[key] ?? text));
}

let formNo = 0;
/* A 16-digit registration number as IPP gives it (MMDDHHmmssSSSfff), unique per call. */
const ippNumber = (): string => `12${String(Date.now()).slice(-8)}${String(++formNo).padStart(6, '0')}`;
async function submitted(count = 1, over: Record<string, string | null> = {}, number?: string): Promise<{ ids: string[]; regs: string[] }> {
  const apps = Array.from({ length: count }, () => {
    formNo++;
    return wireApplication({
      registration_id: `IPP-S${randomUUID().slice(0, 8)}`,
      registration_number: number ?? ippNumber(),
      fields: form(formNo, over),
    });
  });
  const ids = await submit(app, wireBatch(), apps);
  return { ids, regs: apps.map((a) => a.registration_id as string) };
}

interface StudentRow {
  id: string;
  code: string;
  registrationNumber: string | null;
  sourceRecordId: string | null;
  source: string;
  status: string;
  externalStatus: string;
  approvedAt: Date | null;
  firstName: string;
  lastName: string;
  districtId: string | null;
  districtName: string | null;
  talukaName: string | null;
  division: string | null;
  centreCode: string | null;
  trackCode: string | null;
  casteId: string | null;
  educationId: string | null;
  score: string | null;
  gradingType: string | null;
  aadhaarLast4: string | null;
  documents: Record<string, unknown>;
  sourceExtra: Record<string, string>;
}
const ippStudents = (): Promise<StudentRow[]> =>
  AppDataSource.query(`SELECT * FROM "students" WHERE "source" = 'IPP' ORDER BY "code"`) as Promise<StudentRow[]>;
const studentOf = async (registrationId: string): Promise<StudentRow | undefined> =>
  ((await AppDataSource.query(`SELECT * FROM "students" WHERE "sourceRecordId" = $1`, [`IPP:${registrationId}`])) as StudentRow[])[0];
const linkOf = async (studentId: string) =>
  (
    (await AppDataSource.query(`SELECT "syncStatus", "lastErrorCode", "lastErrorDetails" FROM "student_lms_link" WHERE "studentId" = $1`, [
      studentId,
    ])) as { syncStatus: string; lastErrorCode: string | null; lastErrorDetails: { field: string }[] }[]
  )[0];
/* The records the LMS received for a student (the existing API: POST /tenant/v1/students). */
const sentFor = (studentId: string): Record<string, unknown>[] =>
  fake.sendBodies.flatMap((b) => b.body.records).filter((r) => r.external_student_id === studentId);

describe('the final approval adds the student to the register', () => {
  it('Head Office on: nothing at Division or COEP; the Head Officer’s approval adds one eligible student with the form’s answers', async () => {
    const number = ippNumber();
    const { ids, regs } = await submitted(1, {}, number);
    const [id] = ids;
    expect((await approve(pune, id)).body.data.stage).toBe('COEP');
    expect(await ippStudents()).toEqual([]);
    expect((await approve(coep, id)).body.data.stage).toBe('HEAD_OFFICE');
    expect(await ippStudents()).toEqual([]);
    expect((await approve(head, id)).body.data.stage).toBe('APPROVED');

    const all = await ippStudents();
    expect(all).toHaveLength(1);
    const s = all[0];
    expect(s).toMatchObject({
      source: 'IPP',
      status: 'RECEIVED',
      externalStatus: 'APPROVED',
      sourceRecordId: `IPP:${regs[0]}`,
      /* The number IPP gave the application, as Sarthi has no student with it. */
      registrationNumber: number,
      firstName: 'Asha',
      districtId: districts.PUN,
      districtName: 'Pune',
      talukaName: 'Haveli',
      division: 'Pune',
      centreCode: 'PUN',
      trackCode: 'T03',
      educationId,
      score: '72.50',
      gradingType: 'PERCENTAGE',
      aadhaarLast4: '1234',
      /* Only documents IPP holds a file of; videos are not documents of the register. */
      documents: { AADHAAR_CARD: { supplied: true, barcode: null } },
      sourceExtra: { ippRegistrationId: regs[0], ippRegistrationNumber: number, ippBatch: expect.stringMatching(/^IPP-B-/) },
    });
    expect(s.code).toMatch(/^STU-\d{6}$/);
    expect(s.casteId).not.toBeNull();
    expect(s.approvedAt).not.toBeNull();
    expect((await audits('ipp.application.approve')).at(-1)?.details).toEqual({ from: 'HEAD_OFFICE', to: 'APPROVED', studentsAdded: 1 });
  });

  it('Head Office off: COEP’s approval goes to the Super Admin and adds nothing; the Super Admin’s final approval adds the student', async () => {
    await headOffice(false);
    const { ids, regs } = await submitted();
    const [id] = ids;
    await approve(pune, id);
    expect((await approve(coep, id)).body.data.stage).toBe('SUPER_ADMIN');
    expect(await ippStudents()).toEqual([]);
    expect((await approve(admin, id)).body.data.stage).toBe('APPROVED');
    expect(await studentOf(regs[0])).toMatchObject({ source: 'IPP', status: 'RECEIVED' });
  });

  it('a rejection adds nothing; several at once and a whole batch add one student for each final approval only', async () => {
    const { ids } = await submitted(3);
    for (const id of ids) {
      await approve(pune, id);
      await approve(coep, id);
    }
    /* Head Office sends one back to COEP: nothing added. */
    expect((await post(head, `/applications/${ids[2]}/reject`, { reason: 'The photo is not clear' })).body.data.stage).toBe('COEP');
    expect(await ippStudents()).toEqual([]);
    /* Several at once: the two at Head Office are approved, the one at COEP is not the Head Officer's (skipped). */
    const many = await post(head, '/approve', { ids, reason: 'Documents match the originals' });
    expect(many.body.data).toMatchObject({ approved: 2, skipped: 1 });
    expect(await ippStudents()).toHaveLength(2);
    expect((await audits('ipp.application.approve-many')).at(-1)?.details).toMatchObject({ approved: 2, studentsAdded: 2 });

    /* A whole batch: each of its applications that reaches the final approval. */
    const batch = await submitted(2);
    for (const id of batch.ids) {
      await approve(pune, id);
      await approve(coep, id);
    }
    const [{ batchId }] = (await AppDataSource.query(`SELECT "batchId" FROM "ipp_applications" WHERE "id" = $1`, [batch.ids[0]])) as {
      batchId: string;
    }[];
    const res = await post(head, `/batches/${batchId}/approve`, { reason: 'Documents match the originals' });
    expect(res.body.data).toMatchObject({ approved: 2 });
    expect(await ippStudents()).toHaveLength(4);
  });

  it('one student per application, whatever is asked again; a registration number Sarthi already has gets a new one', async () => {
    const number = ippNumber();
    const first = await submitted(1, {}, number);
    const second = await submitted(1, {}, number);
    for (const id of [...first.ids, ...second.ids]) {
      await approve(pune, id);
      await approve(coep, id);
      await approve(head, id);
    }
    const a = await studentOf(first.regs[0]);
    const b = await studentOf(second.regs[0]);
    expect(a?.registrationNumber).toBe(number);
    expect(b?.registrationNumber).toMatch(/^\d{16}$/);
    expect(b?.registrationNumber).not.toBe(number);

    /* Asked to add the same applications again: nothing more. */
    const added = await AppDataSource.transaction((m) => ippStudentsService.addApproved(m, [...first.ids, ...second.ids], new Date()));
    expect(added).toBe(0);
    expect(await ippStudents()).toHaveLength(2);
  });
});

describe('the LMS sync sends it with the existing LMS student API', () => {
  it('sends the record the LMS expects, never the restricted fields, and the student shows SENT', async () => {
    const { ids, regs } = await submitted();
    const [id] = ids;
    await approve(pune, id);
    await approve(coep, id);
    await approve(head, id);
    const s = (await studentOf(regs[0]))!;

    const stats = await worker.runCycle();
    expect(stats.lmsUnavailable).toBe(false);
    const [record] = sentFor(s.id);
    expect(record).toMatchObject({
      external_student_id: s.id,
      source_record_id: s.code,
      first_name: 'Asha',
      last_name: s.lastName,
      father_name: 'Ramesh Patil',
      mother_name: 'Sunita Patil',
      date_of_birth: '2003-04-15',
      gender: 'Female',
      permanent_address: '14 Synthetic Lane, Pune',
      landmark: 'Near the synthetic temple',
      district: 'Pune',
      taluka: 'Haveli',
      division: 'Pune',
      pin_code: '411001',
      course_centre: 'PUN',
      technology: 'T03',
      education_qualification: EDUCATION,
      qualification_name: 'BCA',
      score: '72.50',
      score_type: 'PERCENTAGE',
      approval_status: 'APPROVED',
      documents_supplied: { doc_aadhaar_card: true },
    });
    for (const restricted of ['aadhaar_number', 'religion', 'caste', 'current_address', 'disability_status'])
      expect(record).not.toHaveProperty(restricted);
    expect(JSON.stringify(record)).not.toContain('MARKER-RELIGION');
    expect(await linkOf(s.id)).toMatchObject({ syncStatus: 'SENT', lastErrorCode: null });
  });

  it('a form without landmark or taluka: the student is added, and the sync keeps it back as MISSING_REQUIRED_FIELDS', async () => {
    const { ids, regs } = await submitted(1, { landmark: '', taluka: null });
    const [id] = ids;
    await approve(pune, id);
    await approve(coep, id);
    await approve(head, id);
    const s = (await studentOf(regs[0]))!;
    expect(s).toMatchObject({ status: 'RECEIVED', talukaName: null });

    await worker.runCycle();
    expect(sentFor(s.id)).toEqual([]);
    const link = await linkOf(s.id);
    expect(link).toMatchObject({ syncStatus: 'FAILED', lastErrorCode: 'MISSING_REQUIRED_FIELDS' });
    expect(link.lastErrorDetails.map((d) => d.field).sort()).toEqual(['landmark', 'taluka']);
  });
});
