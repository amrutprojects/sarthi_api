/*
 * MT-66 reads (lms-api tenant-api.md §2b "Changed 2 Dec 2026"): mappers (strictly null-preserving), the service's wire
 * names and the register names added from Amrut's own student register (mocked here; the SQL runs in the route tests).
 */
jest.mock('../../../src/modules/students', () => ({ registerRefs: jest.fn() }));

import { registerRefs } from '../../../src/modules/students';
import {
  mapAssessmentResult,
  mapBatchDetail,
  mapCertificate,
  mapLearner,
  mapLearnerProgressRow,
  mapProgressRow,
  mapTotBatch,
  mapTrainerDetail,
} from '../../../src/modules/lms-reads/lms-reads.mappers';
import { LmsReadsService, withRegister, type LmsReadsSettings } from '../../../src/modules/lms-reads/lms-reads.service';
import { lmsLearnersQuery, lmsProgressQuery, lmsBatchParams } from '../../../src/modules/lms-reads/lms-reads.validation';

const on: LmsReadsSettings = {
  enabled: true,
  baseUrl: 'https://lms.example.test',
  apiKey: 'unit-test-tenant-key-0123456789',
  timeoutMs: 1000,
  cacheSeconds: 0,
};
const STUDENT = '0b5d7a52-3c1e-4f7a-9b1d-2a3c4d5e6f70';

function service(handler: (url: string) => Response) {
  const urls: string[] = [];
  const fetchImpl = (async (url: string) => {
    urls.push(String(url));
    return handler(String(url));
  }) as unknown as typeof fetch;
  return { svc: new LmsReadsService(() => on, fetchImpl), urls };
}
const page = (items: unknown[]) => new Response(JSON.stringify({ items, page: 1, page_size: 50, total: items.length }), { status: 200 });

beforeEach(() => jest.mocked(registerRefs).mockReset());

describe('MT-66 mappers keep what the LMS leaves out as null, never 0', () => {
  it('batch detail', () => {
    const empty = mapBatchDetail({});
    expect(empty).toMatchObject({ capacity: null, learnersEnrolled: null, learnersCompleted: null, acceptsEnrolment: null, trainers: [] });
    const full = mapBatchDetail({
      batch_code: 'B1',
      course_title: { en: 'Course', mr: 'कोर्स' },
      learners_enrolled: 0,
      module_3_start_date: '2026-12-01',
      accepts_enrolment: false,
      trainers: [{ trainer_code: 'TR-1', display_name: 'T', role: 'PRIMARY', assigned_at: '2026-11-01T00:00:00Z' }],
    });
    expect(full).toMatchObject({
      code: 'B1',
      courseTitle: { text: 'Course', languages: { en: 'Course', mr: 'कोर्स' } },
      learnersEnrolled: 0,
      module3StartDate: '2026-12-01',
      acceptsEnrolment: false,
      trainers: [{ trainerCode: 'TR-1', role: 'PRIMARY' }],
    });
  });

  it('trainer detail', () => {
    expect(mapTrainerDetail({}).sessions).toBeNull();
    expect(mapTrainerDetail({ sessions: { taken: 4 } }).sessions).toEqual({
      taken: 4,
      upcoming: null,
      notHeld: null,
      cancelled: null,
      lastTakenAt: null,
    });
    expect(mapTrainerDetail({ centres: [{ centre_code: 'C1', name: 'Centre' }] }).centres).toEqual([
      { code: 'C1', name: 'Centre', districtCode: null },
    ]);
  });

  it('ToT batch and records', () => {
    const t = mapTotBatch({ tot_batch_id: 'x', title: 'ToT 1', records: [{ trainer_code: 'TR-1', days_done: 2 }] });
    expect(t).toMatchObject({ title: 'ToT 1', nominated: null, completed: null, daysTotal: null });
    expect(t.records[0]).toEqual({ trainerCode: 'TR-1', displayName: null, status: null, daysDone: 2, score: null, resultSetAt: null });
  });

  it('progress per batch and per learner', () => {
    expect(mapProgressRow({ batch_code: 'B1', module_no: 1, learners: 3 })).toMatchObject({
      learners: 3,
      completed: null,
      completionPct: null,
      avgAttendancePct: null,
    });
    expect(mapLearnerProgressRow({ external_student_id: STUDENT, module_no: 2, progress_pct: 0 })).toMatchObject({
      externalStudentId: STUDENT,
      progressPct: 0,
      attendancePct: null,
      registerMatch: 'NOT_IN_REGISTER',
    });
  });

  it('learner with at-risk reasons', () => {
    expect(
      mapLearner({ learner_code: 'L1', at_risk: [{ reason_code: 'LOW_ATTENDANCE', raised_at: '2026-11-30T00:00:00Z' }] }),
    ).toMatchObject({
      learnerCode: 'L1',
      externalStudentId: null,
      atRisk: [{ reasonCode: 'LOW_ATTENDANCE', raisedAt: '2026-11-30T00:00:00Z' }],
    });
    expect(mapLearner({}).atRisk).toEqual([]);
  });

  it('assessment result bands (no score, no pass / fail)', () => {
    expect(mapAssessmentResult({}).competencyBandSummary).toBeNull();
    const r = mapAssessmentResult({
      assessments_attempted: 2,
      competency_band_summary: { components_banded: 3, bands: { band_1: 0, band_2: 1, band_3: 2, band_4: null } },
    });
    expect(r.assessmentsAttempted).toBe(2);
    expect(r.resultsReleased).toBeNull();
    expect(r.competencyBandSummary).toEqual({ componentsBanded: 3, bands: { band1: 0, band2: 1, band3: 2, band4: null } });
  });

  it('certificate', () => {
    expect(mapCertificate({ state: 'ISSUED', certificate_no: 'C-1', issue_date: '2026-11-30' })).toMatchObject({
      state: 'ISSUED',
      certificateNo: 'C-1',
      issueDate: '2026-11-30',
      eligibleAt: null,
    });
  });
});

describe('MT-66 service', () => {
  it('turns Panel queries into the LMS wire names', async () => {
    const { svc, urls } = service(() => page([]));
    await svc.progress(lmsProgressQuery.parse({ batchCode: 'b-1', moduleNo: '2', limit: '200' }));
    await svc.learners(lmsLearnersQuery.parse({ atRisk: 'false', enrolmentStatus: 'ACTIVE' }), false);
    await svc.tot({ page: 1, limit: 10, status: 'COMPLETED' });
    await svc.certificates({ page: 1, limit: 10, state: 'PENDING', batchCode: 'B-1' }, false);
    await svc.assessmentResults({ page: 1, limit: 10, moduleNo: 1, externalStudentId: STUDENT }, false);
    await svc.learnerProgress({ page: 1, limit: 10, externalStudentId: STUDENT }, false);
    expect(urls).toEqual([
      'https://lms.example.test/tenant/v1/progress?batch_code=B-1&module_no=2&page=1&page_size=200',
      'https://lms.example.test/tenant/v1/learners?at_risk=false&enrolment_status=ACTIVE&page=1&page_size=10',
      'https://lms.example.test/tenant/v1/tot?page=1&page_size=10&status=COMPLETED',
      'https://lms.example.test/tenant/v1/certificates?batch_code=B-1&page=1&page_size=10&state=PENDING',
      `https://lms.example.test/tenant/v1/assessments/results?external_student_id=${STUDENT}&module_no=1&page=1&page_size=10`,
      `https://lms.example.test/tenant/v1/progress?external_student_id=${STUDENT}&page=1&page_size=10`,
    ]);
  });

  it('reads the two details by code, escaped, with the entity', async () => {
    const { svc, urls } = service(() => new Response(JSON.stringify({ batch_code: 'B-1' }), { status: 200 }));
    await svc.batchDetail(lmsBatchParams.parse({ batchCode: ' b-1 ' }).batchCode, { entityCode: 'E1' });
    await svc.trainerDetail('tr.1:x', {});
    expect(urls).toEqual([
      'https://lms.example.test/tenant/v1/batches/B-1?entity_code=E1',
      'https://lms.example.test/tenant/v1/trainers/tr.1%3Ax',
    ]);
  });

  it.each([
    ['learners', 'learners.read'],
    ['tot', 'delivery.read'],
    ['batchDetail', 'stats.read'],
  ] as const)('a missing scope on %s names %s', async (read, scope) => {
    const { svc } = service(
      () =>
        new Response(JSON.stringify({ error: { code: 'FORBIDDEN', details: [{ field: 'scope', code: 'missing_scope' }] } }), {
          status: 403,
        }),
    );
    const call =
      read === 'learners'
        ? svc.learners({ page: 1, limit: 10 }, false)
        : read === 'tot'
          ? svc.tot({ page: 1, limit: 10 })
          : svc.batchDetail('B-1', {});
    await expect(call).rejects.toMatchObject({ statusCode: 503, code: 'LMS_SCOPE_MISSING', details: [{ field: 'scope', message: scope }] });
  });

  it('never asks the LMS for names: register names only from Amrut, only when allowed', async () => {
    jest.mocked(registerRefs).mockResolvedValue(new Map([[STUDENT, { name: 'Asha Patil', code: 'STU-1' }]]));
    const rows = [
      { external_student_id: STUDENT.toUpperCase(), learner_code: 'L1' },
      { external_student_id: null, learner_code: 'L2' },
      { external_student_id: 'not-ours', learner_code: 'L3' },
    ];
    const { svc, urls } = service(() => page(rows));
    const shown = await svc.learners({ page: 1, limit: 10 }, true);
    expect(shown.data.map((r) => [r.registerMatch, r.studentName, r.studentCode])).toEqual([
      ['MATCHED', 'Asha Patil', 'STU-1'],
      ['NOT_IN_REGISTER', null, null],
      ['NOT_IN_REGISTER', null, null],
    ]);
    expect(registerRefs).toHaveBeenCalledTimes(1);
    expect(urls.every((u) => !u.includes('name'))).toBe(true);

    jest.mocked(registerRefs).mockClear();
    const hidden = await svc.learners({ page: 1, limit: 10 }, false);
    expect(hidden.data.every((r) => r.registerMatch === 'HIDDEN' && r.studentName === null)).toBe(true);
    expect(registerRefs).not.toHaveBeenCalled();
  });

  it('withRegister keeps an empty page empty', async () => {
    jest.mocked(registerRefs).mockResolvedValue(new Map());
    await expect(withRegister([], true)).resolves.toEqual([]);
  });
});

describe('MT-66 query validation', () => {
  it('refuses filters the LMS would refuse', () => {
    expect(lmsLearnersQuery.safeParse({ atRisk: 'yes' }).success).toBe(false);
    expect(lmsLearnersQuery.safeParse({ enrolmentStatus: 'DONE' }).success).toBe(false);
    expect(lmsLearnersQuery.safeParse({ externalStudentId: 'a b' }).success).toBe(false);
    expect(lmsProgressQuery.safeParse({ limit: '201' }).success).toBe(false);
    expect(lmsProgressQuery.safeParse({ moduleNo: '0' }).success).toBe(false);
    expect(lmsBatchParams.safeParse({ batchCode: '-B' }).success).toBe(false);
    expect(lmsLearnersQuery.parse({ atRisk: 'false' }).atRisk).toBe(false);
  });
});
