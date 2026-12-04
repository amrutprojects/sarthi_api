import { randomUUID } from 'crypto';
import type { Express } from 'express';
import { IppHistoryClear1799300000000 } from '../../../src/database/migrations/1799300000000-IppHistoryClear';
import {
  divisionalOfficer,
  events,
  ippCall,
  MESSAGES,
  resetIpp,
  restoreLink,
  seedDistricts,
  signedIn,
  submit,
  switchLink,
  wireApplication,
  wireBatch,
  wireMessage,
  type WireApplication,
  type WireBatch,
} from '../../helpers/ipp';
import {
  actorWith,
  API,
  AppDataSource,
  auth,
  request,
  setupTestApp,
  superAdmin,
  teardownTestApp,
  type TestActor,
} from '../../helpers/test-app';

/*
 * IPP's Auditor moves a form to another batch (TRANSFER) and clears its approval history (CLEAR_HISTORY), while the form
 * is with them (docs/ipp-approvals.md, "Messages of IPP"). Sarthi records no event for either; a cleared history is gone
 * from every reader, and a cleared form is seen by nobody until IPP sends it to the Divisional Officer again.
 */
const BASE = `${API}/ipp-approvals`;
const VIEWS = ['TO_DECIDE', 'SENT_ON', 'SENT_BACK', 'ALL'] as const;
/* Reasons that a test can look for in an answer (none of them holds the word the clear is named by). */
const HEAD_REASON = 'Head Office: the marks do not match';
const COEP_REASON = 'COEP: the marks do not match';
const DO_REASON = 'Divisional Officer: the photo is blurred';
const APPROVAL = 'Documents match the originals';

let app: Express;
let districts: Record<'PUN' | 'NAS' | 'THA', string>;
let pune: TestActor;
let coep: TestActor;
let head: TestActor;
let admin: TestActor;
let sumago: TestActor;
let viewer: TestActor;
let everyone: [string, TestActor][];

beforeAll(async () => {
  app = await setupTestApp();
  districts = await seedDistricts();
  pune = await divisionalOfficer([districts.PUN], 'Officer Pune');
  coep = await signedIn(['COEP'], 'Officer COEP');
  head = await signedIn(['HEAD_OFFICER'], 'Officer Head');
  admin = await superAdmin();
  sumago = await signedIn(['SUMAGO_SUPER_ADMIN'], 'Sumago Admin');
  viewer = await actorWith(['ipp-approvals.view']);
  everyone = [
    ['Divisional Officer', pune],
    ['COEP', coep],
    ['Head Officer', head],
    ['Super Admin', admin],
    ['Sumago Super Admin', sumago],
    ['view only', viewer],
  ];
});
afterAll(async () => {
  restoreLink();
  await teardownTestApp();
});
beforeEach(async () => {
  switchLink(true);
  await resetIpp();
});

const send = (message: unknown) => ippCall(app, 'POST', MESSAGES, message);
const get = (who: TestActor, path: string) => request(app).get(`${BASE}${path}`).set(auth(who.token));
const post = (who: TestActor, path: string, body: object = {}) => request(app).post(`${BASE}${path}`).set(auth(who.token)).send(body);
/* Without a reason unless one is given: a first approval needs none, a second one is refused without it (422). */
const approve = (who: TestActor, id: string, reason?: string) => post(who, `/applications/${id}/approve`, reason ? { reason } : {});
const reject = (who: TestActor, id: string, reason: string) => post(who, `/applications/${id}/reject`, { reason });
const listed = async (who: TestActor, query = ''): Promise<string[]> => {
  const res = await get(who, `/applications?limit=100${query}`);
  expect(res.status).toBe(200);
  return (res.body.data as { id: string }[]).map((r) => r.id);
};
const application = async (id: string) =>
  ((await AppDataSource.query(`SELECT * FROM "ipp_applications" WHERE "id" = $1`, [id])) as Record<string, unknown>[])[0];
const batchIdOf = async (batch: WireBatch): Promise<string | undefined> =>
  ((await AppDataSource.query(`SELECT "id" FROM "ipp_batches" WHERE "ippId" = $1`, [batch.id])) as { id: string }[])[0]?.id;
const auditRows = async (): Promise<number> =>
  ((await AppDataSource.query(`SELECT count(*)::int AS n FROM "audit_logs"`)) as { n: number }[])[0].n;
const clearsOf = (id: string): Promise<{ id: string; messageId: string; at: Date }[]> =>
  AppDataSource.query(`SELECT * FROM "ipp_history_clears" WHERE "applicationId" = $1 ORDER BY "at"`, [id]);
const marks = (id: string): Promise<{ event: string; clearedAt: Date | null; historyClearId: string | null }[]> =>
  AppDataSource.query(
    `SELECT "event", "clearedAt", "historyClearId" FROM "ipp_approval_events" WHERE "applicationId" = $1 ORDER BY "seq"`,
    [id],
  );
const as = (form: WireApplication, action: string, over: Record<string, unknown> = {}) => ({ ...form, action, ...over });
/* 200, or the error that came instead. */
const expectOk = (res: { status: number; body: { error?: unknown } }) =>
  expect({ status: res.status, error: res.body.error ?? null }).toEqual({ status: 200, error: null });

/* Approved up to the final level, then sent back level by level to the IPP Auditor: COEP and Head Office have seen it. */
async function backFromTheTop(id: string): Promise<void> {
  expectOk(await approve(pune, id));
  expectOk(await approve(coep, id));
  expectOk(await reject(head, id, HEAD_REASON));
  expectOk(await reject(coep, id, COEP_REASON));
  expectOk(await reject(pune, id, DO_REASON));
}

const clear = (batch: WireBatch, form: WireApplication, over: Record<string, unknown> = {}) =>
  wireMessage(batch, [as(form, 'CLEAR_HISTORY', over)]);

describe('TRANSFER', () => {
  it('moves a form with the Auditor to the batch of the message, with no event; a newer snapshot replaces the form', async () => {
    const from = wireBatch();
    const to = wireBatch({ size: 25 });
    const form = wireApplication();
    await submit(app, from, [form, wireApplication()]);
    await submit(app, to, [wireApplication()]);
    expectOk(await reject(pune, form.id, DO_REASON));
    const history = await events(form.id);
    const audited = await auditRows();

    const res = await send(wireMessage(to, [as(form, 'TRANSFER', { from_batch_id: from.id, name: 'Moved Name' })]));
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ duplicate: false, applications: [{ id: form.id, stage: 'AUDITOR' }] });
    expect(await application(form.id)).toMatchObject({
      batchId: await batchIdOf(to),
      name: 'Moved Name',
      stage: 'AUDITOR',
      stageEvent: 'REJECTED',
      reached: 1,
    });
    expect(await events(form.id)).toEqual(history);
    expect(await auditRows()).toBe(audited);

    /* Sarthi shows the current batch only; the move itself is nowhere. */
    const detail = (await get(viewer, `/applications/${form.id}`)).body.data;
    expect(detail.batch).toMatchObject({ code: to.code });
    expect((detail.history as { event: string }[]).map((h) => h.event)).toEqual(['REJECTED', 'RECEIVED']);
    expect(JSON.stringify(detail)).not.toContain(from.code);
    const batches = (await get(viewer, '/batches')).body.data as { code: string; students: number; size: number }[];
    expect(batches.map((b) => [b.code, b.students, b.size]).sort()).toEqual(
      [
        [from.code, 1, 30],
        [to.code, 2, 25],
      ].sort(),
    );
  });

  it('a repeat changes only a newer snapshot, at any stage; the same message again is a duplicate', async () => {
    const from = wireBatch();
    const to = wireBatch();
    const form = wireApplication();
    await submit(app, from, [form]);
    expectOk(await reject(pune, form.id, DO_REASON));
    const first = wireMessage(to, [as(form, 'TRANSFER', { from_batch_id: from.id })]);
    expectOk(await send(first));
    const again = await send(first);
    expect(again.body.data).toMatchObject({ duplicate: true, applications: [{ id: form.id, stage: 'AUDITOR' }] });
    const history = await events(form.id);

    expectOk(await send(wireMessage(to, [as(form, 'TRANSFER', { from_batch_id: from.id, name: 'Newer' })])));
    expect(await application(form.id)).toMatchObject({ name: 'Newer', batchId: await batchIdOf(to), stage: 'AUDITOR' });
    expectOk(await send(wireMessage(to, [as(form, 'TRANSFER', { from_batch_id: from.id, name: 'Older' })], { seq: 1 })));
    expect(await application(form.id)).toMatchObject({ name: 'Newer' });
    expect(await events(form.id)).toEqual(history);

    /* Back with the Divisional Officer of the new batch: a late repeat still changes nothing but the snapshot. */
    expectOk(await send(wireMessage(to, [as(form, 'RESUBMIT')])));
    expectOk(await send(wireMessage(to, [as(form, 'TRANSFER', { from_batch_id: from.id })])));
    expect(await application(form.id)).toMatchObject({ stage: 'DIVISION', batchId: await batchIdOf(to) });
    expect((await events(form.id)).map((e) => e.event)).toEqual(['RECEIVED', 'REJECTED', 'RESUBMITTED']);
  });

  it('refuses a form that is not with the Auditor, one in another batch, and an unknown one; nothing changes', async () => {
    const from = wireBatch();
    const to = wireBatch();
    const other = wireBatch();
    const [atDivision, withAuditor] = [wireApplication(), wireApplication()];
    await submit(app, from, [atDivision, withAuditor]);
    await submit(app, other, [wireApplication()]);
    expectOk(await reject(pune, withAuditor.id, DO_REASON));
    const refused = async (form: WireApplication, fromBatchId: string, code: string) => {
      const res = await send(wireMessage(to, [as(form, 'TRANSFER', { from_batch_id: fromBatchId })]));
      expect([res.status, res.body.error?.code]).toEqual([409, code]);
    };
    await refused(atDivision, from.id, 'STAGE_MISMATCH');
    await refused(withAuditor, other.id, 'APPLICATION_IN_OTHER_BATCH');
    await refused(withAuditor, randomUUID(), 'APPLICATION_IN_OTHER_BATCH');
    await refused(wireApplication(), from.id, 'APPLICATION_UNKNOWN');
    /* The whole message was refused: not even its batch was saved. */
    expect(await batchIdOf(to)).toBeUndefined();
    for (const form of [atDivision, withAuditor]) expect((await application(form.id)).batchId).toBe(await batchIdOf(from));
    /* Every other action still refuses a form of another batch. */
    for (const action of ['SUBMIT', 'UPDATE', 'RESUBMIT', 'CLEAR_HISTORY']) {
      const res = await send(wireMessage(other, [as(withAuditor, action)]));
      expect([action, res.status, res.body.error?.code]).toEqual([action, 409, 'APPLICATION_IN_OTHER_BATCH']);
    }
  });

  it('from_batch_id is required with TRANSFER and refused with any other action (422)', async () => {
    const from = wireBatch();
    const form = wireApplication();
    await submit(app, from, [form]);
    expectOk(await reject(pune, form.id, DO_REASON));
    const cases: [string, unknown][] = [
      ['TRANSFER without from_batch_id', as(form, 'TRANSFER')],
      ['TRANSFER with an empty from_batch_id', as(form, 'TRANSFER', { from_batch_id: null })],
      ['TRANSFER with a from_batch_id that is no uuid', as(form, 'TRANSFER', { from_batch_id: 'IPP-B-0001' })],
      ['UPDATE with a from_batch_id', as(form, 'UPDATE', { from_batch_id: from.id })],
      ['CLEAR_HISTORY with a from_batch_id', as(form, 'CLEAR_HISTORY', { from_batch_id: from.id })],
    ];
    for (const [what, wire] of cases) {
      const res = await send(wireMessage(wireBatch(), [wire]));
      expect([what, res.status, res.body.error?.code]).toEqual([what, 422, 'VALIDATION_ERROR']);
      expect(res.body.error.details).toEqual([{ field: 'body.applications.0.from_batch_id', message: expect.any(String) }]);
    }
    /* Another action may say it has none. */
    expectOk(await send(wireMessage(from, [as(form, 'UPDATE', { from_batch_id: null })])));
  });
});

describe('CLEAR_HISTORY', () => {
  it('clears the history and hides the form from every user and every view; no event, no audit', async () => {
    const batch = wireBatch();
    const form = wireApplication();
    const stays = wireApplication();
    await submit(app, batch, [form, stays]);
    await backFromTheTop(form.id);
    /* Before: COEP and the Head Officer see it (it reached them), and every reader has its history. */
    expect(await listed(coep, '&view=ALL')).toEqual([form.id]);
    expect(await listed(head, '&view=ALL')).toEqual([form.id]);
    expect((await get(viewer, '/dashboard')).body.data.pipeline.received).toBe(2);
    const before = await events(form.id);
    const audited = await auditRows();

    const message = clear(batch, form, { name: 'Cleared Name' });
    const res = await send(message);
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ id: message.id, duplicate: false, applications: [{ id: form.id, stage: 'AUDITOR' }] });

    /* Kept in the database: one clear, every event of the form marked with it; no event, no audit row. */
    const clears = await clearsOf(form.id);
    expect(clears).toEqual([expect.objectContaining({ messageId: message.id })]);
    const marked = await marks(form.id);
    expect(marked).toHaveLength(before.length);
    for (const e of marked) expect(e).toMatchObject({ clearedAt: clears[0].at, historyClearId: clears[0].id });
    expect(await marks(stays.id)).toEqual([expect.objectContaining({ clearedAt: null, historyClearId: null })]);
    expect(await auditRows()).toBe(audited);
    expect(await application(form.id)).toMatchObject({ stage: 'AUDITOR', stageEvent: 'REJECTED', reached: 0, name: 'Cleared Name' });

    /* Nobody sees it, wherever they look. */
    const answers: unknown[] = [];
    for (const [who, actor] of everyone) {
      for (const view of VIEWS) expect([who, view, (await listed(actor, `&view=${view}`)).includes(form.id)]).toEqual([who, view, false]);
      for (const path of [`/applications/${form.id}`, `/applications/${form.id}/documents/AADHAAR_CARD`]) {
        const one = await get(actor, path);
        expect([who, path, one.status]).toEqual([who, path, 404]);
      }
      for (const path of ['/summary', '/dashboard', '/batches', '/applications?view=ALL&limit=100'])
        answers.push((await get(actor, path)).body);
    }
    expect(JSON.stringify(answers)).not.toContain(form.id);
    expect(JSON.stringify(answers)).not.toMatch(/cleared|historyClear|Cleared Name/i);
    expect((await approve(pune, form.id, APPROVAL)).status).toBe(404);

    /* The counts leave it out: the summary, the batches, the dashboard. */
    expect((await get(viewer, '/summary')).body.data).toMatchObject({
      counts: { AUDITOR: 0, DIVISION: 1, COEP: 0, HEAD_OFFICE: 0, SUPER_ADMIN: 0, APPROVED: 0 },
      views: { ALL: 1 },
    });
    for (const who of [coep, head]) {
      expect((await get(who, '/summary')).body.data).toMatchObject({
        toDecide: 0,
        sentBack: 0,
        views: { TO_DECIDE: 0, SENT_ON: 0, SENT_BACK: 0, ALL: 0 },
      });
      expect((await get(who, '/batches')).body.data).toEqual([]);
    }
    expect((await get(pune, '/summary')).body.data).toMatchObject({
      toDecide: 1,
      sentBack: 0,
      views: { TO_DECIDE: 1, SENT_ON: 0, SENT_BACK: 0, ALL: 1 },
    });
    for (const who of [pune, viewer]) {
      expect((await get(who, '/batches')).body.data).toEqual([
        expect.objectContaining({ code: batch.code, students: 1, stages: expect.objectContaining({ AUDITOR: 0, DIVISION: 1 }) }),
      ]);
    }
    const figures = {
      pipeline: { received: 1, auditorApproved: 1, divisionApproved: 0, coepApproved: 0, finalApproved: 0 },
      batches: { total: 1, ongoing: 0, ended: 0 },
      inTraining: 0,
      courses: [{ name: 'Web Design & Development', applications: 1, enrolled: 0 }],
    };
    const shown = {
      received: 1,
      auditorApproved: 1,
      divisionApproved: 0,
      coepApproved: 0,
      finalApproved: 0,
      inTraining: 0,
      batches: 1,
      ongoing: 0,
      ended: 0,
    };
    const none = { ...shown, received: 0, auditorApproved: 0, batches: 0 };
    for (const [who, open] of [
      [viewer, shown],
      [admin, shown],
      [pune, shown],
      [coep, none],
      [head, none],
    ] as [TestActor, object][]) {
      expect((await get(who, '/dashboard')).body.data).toMatchObject({ ...figures, open });
    }
  });

  it('RESUBMIT brings it back to the Divisional Officer with no trace of the history before; COEP sees it once the DO approves', async () => {
    const batch = wireBatch();
    const form = wireApplication();
    await submit(app, batch, [form]);
    await backFromTheTop(form.id);
    expectOk(await send(clear(batch, form)));
    expectOk(await send(wireMessage(batch, [as(form, 'RESUBMIT', { auditor_approval_reason: null })])));
    /* As a form received for the first time: never "received again", which would tell of a round before. */
    expect(await application(form.id)).toMatchObject({ stage: 'DIVISION', stageEvent: 'RECEIVED', reached: 1 });

    const answers: unknown[] = [];
    const read = async (who: TestActor, path: string) => {
      const res = await get(who, path);
      answers.push(res.body);
      return res;
    };
    /* The Divisional Officer: to decide, as a first approval; only what came since the clear. */
    expect(await listed(pune)).toEqual([form.id]);
    expect(await listed(pune, '&view=SENT_BACK')).toEqual([]);
    const detail = (await read(pune, `/applications/${form.id}`)).body.data;
    expect(detail).toMatchObject({
      stage: 'DIVISION',
      canDecide: true,
      reasonRequired: false,
      lastEvent: { event: 'RECEIVED', from: null, reason: null },
    });
    expect((detail.history as { event: string }[]).map((h) => h.event)).toEqual(['RECEIVED']);
    const row = ((await read(pune, '/applications?limit=100')).body.data as Record<string, unknown>[])[0];
    expect(row).toMatchObject({ id: form.id, reasonRequired: false, lastEvent: { event: 'RECEIVED' } });
    /* Above the Divisional Officer nobody sees it yet: it has not reached them since the clear. */
    for (const who of [coep, head]) expect((await get(who, `/applications/${form.id}`)).status).toBe(404);
    expect(await listed(admin, '&view=ALL')).toEqual([form.id]);

    expectOk(await approve(pune, form.id));
    expect((await read(coep, `/applications/${form.id}`)).body.data).toMatchObject({ canDecide: true, reasonRequired: false });
    expect((await get(head, `/applications/${form.id}`)).status).toBe(404);
    expectOk(await approve(coep, form.id));
    const atHead = (await read(head, `/applications/${form.id}`)).body.data;
    expect(atHead).toMatchObject({ stage: 'HEAD_OFFICE', canDecide: true, reasonRequired: false });
    expect((atHead.history as { event: string; from: string | null }[]).map((h) => [h.event, h.from])).toEqual([
      ['APPROVED', 'COEP'],
      ['APPROVED', 'DIVISION'],
      ['RECEIVED', null],
    ]);
    expectOk(await approve(head, form.id));
    await read(viewer, `/applications/${form.id}`);
    const text = JSON.stringify(answers);
    for (const old of [HEAD_REASON, COEP_REASON, DO_REASON, 'REJECTED', 'RESUBMITTED', 'CORRECTED'])
      expect([old, text.includes(old)]).toEqual([old, false]);
    expect(text).not.toMatch(/cleared|historyClear/i);
  });

  it('a second clear marks only what came after the first; a cleared row keeps its first clear', async () => {
    const batch = wireBatch();
    const form = wireApplication();
    await submit(app, batch, [form]);
    expectOk(await reject(pune, form.id, DO_REASON));
    const first = clear(batch, form);
    expectOk(await send(first));
    const once = await marks(form.id);
    expectOk(await send(wireMessage(batch, [as(form, 'RESUBMIT')])));
    expectOk(await reject(pune, form.id, 'The certificate is missing'));
    const second = clear(batch, form);
    expectOk(await send(second));

    const clears = await clearsOf(form.id);
    expect(clears.map((c) => c.messageId)).toEqual([first.id, second.id]);
    const after = await marks(form.id);
    expect(after.slice(0, once.length)).toEqual(once);
    expect(after.slice(once.length)).toEqual([
      { event: 'RECEIVED', clearedAt: clears[1].at, historyClearId: clears[1].id },
      { event: 'REJECTED', clearedAt: clears[1].at, historyClearId: clears[1].id },
    ]);
    expect(await application(form.id)).toMatchObject({ reached: 0 });
  });

  it('the same message again is a duplicate; refused at another stage, in another batch, unknown; all or nothing', async () => {
    const batch = wireBatch();
    const [form, atDivision] = [wireApplication(), wireApplication()];
    await submit(app, batch, [form, atDivision]);
    expectOk(await reject(pune, form.id, DO_REASON));
    const refused = async (message: unknown, code: string) => {
      const res = await send(message);
      expect([res.status, res.body.error?.code]).toEqual([409, code]);
    };
    await refused(clear(batch, atDivision), 'STAGE_MISMATCH');
    await refused(clear(wireBatch(), form), 'APPLICATION_IN_OTHER_BATCH');
    await refused(clear(batch, wireApplication()), 'APPLICATION_UNKNOWN');
    await refused(wireMessage(batch, [as(form, 'CLEAR_HISTORY'), as(atDivision, 'CLEAR_HISTORY')]), 'STAGE_MISMATCH');
    expect(await clearsOf(form.id)).toEqual([]);
    for (const id of [form.id, atDivision.id]) {
      for (const e of await marks(id)) expect(e).toMatchObject({ clearedAt: null, historyClearId: null });
    }
    expect(await application(form.id)).toMatchObject({ reached: 1 });

    const message = clear(batch, form);
    expectOk(await send(message));
    const again = await send(message);
    expect(again.body.data).toEqual({ id: message.id, duplicate: true, applications: [{ id: form.id, stage: 'AUDITOR' }] });
    expect(await clearsOf(form.id)).toHaveLength(1);
  });

  it('a batch whose every form is hidden is not listed, not opened and not counted', async () => {
    const hidden = wireBatch();
    const shown = wireBatch();
    const form = wireApplication();
    await submit(app, hidden, [form]);
    await submit(app, shown, [wireApplication()]);
    expectOk(await reject(pune, form.id, DO_REASON));
    expectOk(await send(clear(hidden, form)));
    const id = (await batchIdOf(hidden))!;
    for (const [who, actor] of everyone) {
      const codes = ((await get(actor, '/batches')).body.data as { code: string }[]).map((b) => b.code);
      expect([who, codes.includes(hidden.code)]).toEqual([who, false]);
      expect([who, (await get(actor, `/batches/${id}`)).status]).toEqual([who, 404]);
    }
    expect((await post(pune, `/batches/${id}/approve`, { reason: APPROVAL })).status).toBe(404);
    expect(await listed(viewer, `&view=ALL&batchId=${id}`)).toEqual([]);
    expect((await get(viewer, '/dashboard')).body.data).toMatchObject({
      batches: { total: 1, ongoing: 0, ended: 0 },
      open: { batches: 1 },
    });
  });

  it('a correction while it is hidden replaces the form but writes no event; it then reads as received for the first time', async () => {
    const batch = wireBatch();
    const form = wireApplication();
    await submit(app, batch, [form]);
    expectOk(await reject(pune, form.id, DO_REASON));
    expectOk(await send(clear(batch, form)));
    const before = await marks(form.id);
    expectOk(await send(wireMessage(batch, [as(form, 'UPDATE', { name: 'Corrected While Hidden' })])));
    expect(await marks(form.id)).toEqual(before);
    expect(await application(form.id)).toMatchObject({ name: 'Corrected While Hidden', reached: 0 });
    /* IPP sends the form as it is now: corrected. */
    expectOk(await send(wireMessage(batch, [as(form, 'RESUBMIT', { name: 'Corrected While Hidden', auditor_approval_reason: null })])));
    const shown = (await get(pune, `/applications/${form.id}`)).body.data;
    expect(shown).toMatchObject({ name: 'Corrected While Hidden', stage: 'DIVISION', reasonRequired: false });
    expect((shown.history as { event: string; from: string | null }[]).map((h) => [h.event, h.from])).toEqual([['RECEIVED', null]]);
    /* A correction once it is shown again is an event as usual. */
    expectOk(await send(wireMessage(batch, [as(form, 'UPDATE', { name: 'Corrected Again' })])));
    expect((await marks(form.id)).slice(-1)).toEqual([{ event: 'CORRECTED', clearedAt: null, historyClearId: null }]);
  });

  it('without a clear, RESUBMIT keeps how far the form had come', async () => {
    const batch = wireBatch();
    const form = wireApplication();
    await submit(app, batch, [form]);
    expectOk(await approve(pune, form.id));
    expectOk(await reject(coep, form.id, COEP_REASON));
    expectOk(await reject(pune, form.id, DO_REASON));
    expectOk(await send(wireMessage(batch, [as(form, 'RESUBMIT')])));
    expect(await application(form.id)).toMatchObject({ stage: 'DIVISION', reached: 2 });
    expect(await listed(coep, '&view=ALL')).toEqual([form.id]);
    expect((await get(pune, `/applications/${form.id}`)).body.data).toMatchObject({
      reasonRequired: true,
      lastEvent: { event: 'RESUBMITTED' },
    });
  });
});

describe('the database', () => {
  let id: string;
  let clearId: string;
  beforeEach(async () => {
    const batch = wireBatch();
    const form = wireApplication();
    [id] = await submit(app, batch, [form]);
    expectOk(await reject(pune, id, DO_REASON));
    [{ id: clearId }] = (await AppDataSource.query(
      `INSERT INTO "ipp_history_clears" ("applicationId", "messageId") VALUES ($1, $2) RETURNING "id"`,
      [id, randomUUID()],
    )) as { id: string }[];
  });
  const update = (set: string, params: unknown[] = []) =>
    AppDataSource.query(`UPDATE "ipp_approval_events" SET ${set} WHERE "applicationId" = $1`, [id, ...params]);

  it('the history refuses every UPDATE and DELETE but the one clear; a cleared row never changes again', async () => {
    await expect(update(`"byName" = 'x'`)).rejects.toThrow(/append-only/);
    await expect(update(`"clearedAt" = now()`)).rejects.toThrow(/append-only/);
    await expect(update(`"historyClearId" = $2`, [clearId])).rejects.toThrow(/append-only/);
    await expect(update(`"clearedAt" = now(), "historyClearId" = $2, "reason" = NULL`, [clearId])).rejects.toThrow(/append-only/);
    await expect(update(`"clearedAt" = now(), "historyClearId" = $2, "at" = now()`, [clearId])).rejects.toThrow(/append-only/);
    await expect(update(`"clearedAt" = now(), "historyClearId" = $2`, [randomUUID()])).rejects.toThrow(
      /FK_ipp_approval_events_history_clear/,
    );
    await expect(AppDataSource.query(`DELETE FROM "ipp_approval_events" WHERE "applicationId" = $1`, [id])).rejects.toThrow(/append-only/);

    await update(`"clearedAt" = now(), "historyClearId" = $2`, [clearId]);
    expect((await marks(id)).every((e) => e.historyClearId === clearId && e.clearedAt)).toBe(true);
    await expect(update(`"clearedAt" = NULL, "historyClearId" = NULL`)).rejects.toThrow(/append-only/);
    await expect(update(`"clearedAt" = now() + interval '1 day'`)).rejects.toThrow(/append-only/);
    await expect(update(`"byName" = 'x'`)).rejects.toThrow(/append-only/);
    await expect(AppDataSource.query(`DELETE FROM "ipp_approval_events" WHERE "applicationId" = $1`, [id])).rejects.toThrow(/append-only/);
  });

  it('a clear is kept as it was written', async () => {
    await expect(AppDataSource.query(`UPDATE "ipp_history_clears" SET "at" = now() WHERE "id" = $1`, [clearId])).rejects.toThrow(
      /append-only/,
    );
    await expect(AppDataSource.query(`DELETE FROM "ipp_history_clears" WHERE "id" = $1`, [clearId])).rejects.toThrow(/append-only/);
  });

  it('reached 0 only with the IPP Auditor', async () => {
    await AppDataSource.query(`UPDATE "ipp_applications" SET "reached" = 0 WHERE "id" = $1`, [id]);
    for (const set of [
      `"stage" = 'DIVISION', "stageEvent" = 'RESUBMITTED'`,
      `"stage" = 'COEP', "stageEvent" = 'REJECTED'`,
      `"stage" = 'APPROVED', "stageEvent" = 'APPROVED'`,
      `"reached" = -1`,
    ]) {
      await expect(AppDataSource.query(`UPDATE "ipp_applications" SET ${set} WHERE "id" = $1`, [id])).rejects.toThrow(
        /CHK_ipp_applications_reached/,
      );
    }
    await AppDataSource.query(
      `UPDATE "ipp_applications" SET "stage" = 'DIVISION', "stageEvent" = 'RESUBMITTED', "reached" = 1 WHERE "id" = $1`,
      [id],
    );
    await expect(AppDataSource.query(`UPDATE "ipp_applications" SET "reached" = 4 WHERE "id" = $1`, [id])).rejects.toThrow(
      /CHK_ipp_applications_reached/,
    );
  });

  it('the migration goes down and up again', async () => {
    await update(`"clearedAt" = now(), "historyClearId" = $2`, [clearId]);
    await AppDataSource.query(`UPDATE "ipp_applications" SET "reached" = 0 WHERE "id" = $1`, [id]);
    const migration = new IppHistoryClear1799300000000();
    const runner = AppDataSource.createQueryRunner();
    try {
      await migration.down(runner);
      const columns = (await AppDataSource.query(
        `SELECT column_name FROM information_schema.columns WHERE table_name = 'ipp_approval_events' AND column_name IN ('clearedAt', 'historyClearId')`,
      )) as unknown[];
      expect(columns).toEqual([]);
      expect(await AppDataSource.query(`SELECT to_regclass('ipp_history_clears') AS t`)).toEqual([{ t: null }]);
      /* Back with the Auditor as after any rejection; the history is append-only as before. */
      expect(await application(id)).toMatchObject({ stage: 'AUDITOR', reached: 1 });
      await expect(AppDataSource.query(`UPDATE "ipp_applications" SET "reached" = 0 WHERE "id" = $1`, [id])).rejects.toThrow(
        /CHK_ipp_applications_reached/,
      );
      await expect(AppDataSource.query(`UPDATE "ipp_approval_events" SET "byName" = 'x'`)).rejects.toThrow(/append-only/);
    } finally {
      await migration.up(runner);
      await runner.release();
    }
    await AppDataSource.query(`UPDATE "ipp_applications" SET "reached" = 0 WHERE "id" = $1`, [id]);
    expect(await marks(id)).toEqual([
      { event: 'RECEIVED', clearedAt: null, historyClearId: null },
      { event: 'REJECTED', clearedAt: null, historyClearId: null },
    ]);
  });
});
