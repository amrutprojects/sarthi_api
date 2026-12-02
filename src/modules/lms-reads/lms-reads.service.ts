import { env } from '../../config/env.config';
import { HTTP_STATUS, type HttpStatus } from '../../constants/api-response.constants';
import { AppError, type ErrorDetail } from '../../shared/errors/app-error';
import type { PaginationMeta } from '../../utils/api-response';
import { registerRefs } from '../students';
import { LMS_FULL_PAGE_SIZE, LMS_FULL_PAGES_MAX, LMS_READ_MESSAGES, LMS_READS_DISABLED, LMS_TENANT_READS } from './lms-reads.constants';
import {
  mapAssessmentResult,
  mapAttendance,
  mapBatch,
  mapBatchDetail,
  mapCertificate,
  mapLearner,
  mapLearnerProgressRow,
  mapProgressRow,
  mapTotBatch,
  mapTrainerDetail,
  mapCentre,
  mapCourses,
  mapCurriculum,
  mapDistrict,
  mapLiveSessions,
  mapSession,
  mapSummary,
  mapTrainer,
  mapTrack,
  readPage,
  toMeta,
  type LmsAssessmentResult,
  type LmsAttendance,
  type LmsBatch,
  type LmsBatchDetail,
  type LmsCertificate,
  type LmsLearner,
  type LmsLearnerProgressRow,
  type LmsLearnerRef,
  type LmsProgressRow,
  type LmsTotBatch,
  type LmsTrainerDetail,
  type LmsCentre,
  type LmsCourse,
  type LmsCurriculum,
  type LmsDistrict,
  type LmsLiveSessions,
  type LmsSession,
  type LmsSummary,
  type LmsTrainer,
  type LmsTrack,
} from './lms-reads.mappers';
import type {
  LmsAssessmentResultsQuery,
  LmsAttendanceQuery,
  LmsCertificatesQuery,
  LmsCoursesQuery,
  LmsDetailQuery,
  LmsLearnerProgressQuery,
  LmsLearnersQuery,
  LmsListQuery,
  LmsLiveSessionsQuery,
  LmsProgressQuery,
  LmsSummaryQuery,
  LmsTotQuery,
} from './lms-reads.validation';
import { createTenantReadClient, LmsReadError, type LmsQuery, type TenantRead, type TenantReadClient } from './tenant-read-client';

/*
 * The Panel's LMS reads (M1): every answer comes from the LMS tenant API through the read client, mapped to the
 * Panel's shapes. Nothing is stored in the database. Behind LMS_READS_ENABLED: while it is off every data read
 * answers 404 LMS_READS_DISABLED and no call leaves the server.
 *
 * Settings are read from `env` on each request, so a test (or a later runtime switch) can change them; the client
 * (and its cache) is rebuilt only when the base URL, key, timeout or cache time changes.
 */
export interface LmsReadsSettings {
  enabled: boolean;
  baseUrl?: string;
  apiKey?: string;
  timeoutMs: number;
  cacheSeconds: number;
}

export const settingsFromEnv = (): LmsReadsSettings => ({
  enabled: env.LMS_READS_ENABLED,
  baseUrl: env.LMS_EXTERNAL_BASE_URL,
  apiKey: env.LMS_TENANT_API_KEY,
  timeoutMs: env.LMS_READS_TIMEOUT_MS,
  cacheSeconds: env.LMS_READS_CACHE_SECONDS,
});

export interface LmsReadResult<T> {
  data: T;
  meta?: PaginationMeta;
  fetchedAt: Date;
  cache: TenantRead<unknown>['cache'];
}

export interface LmsReadsStatus {
  enabled: boolean;
  /* Base URL and key are both set (never says which values). */
  configured: boolean;
  cacheSeconds: number;
  timeoutMs: number;
}

/* Panel status for each client error: 404 and 422 mirror the LMS; anything else means "the LMS is not usable now". */
const PANEL_STATUS: Partial<Record<LmsReadError['code'], HttpStatus>> = {
  LMS_NOT_FOUND: HTTP_STATUS.NOT_FOUND,
  LMS_QUERY_REJECTED: HTTP_STATUS.UNPROCESSABLE_ENTITY,
};

/*
 * A client error → the Panel's error envelope: codes only, never the key, the LMS URL or an LMS message. `scope` is the
 * key scope of the read that failed: on LMS_SCOPE_MISSING it is named in the sentence and in `details` (field `scope`).
 */
export function toAppError(err: LmsReadError, scope?: string): AppError {
  if (err.code === 'LMS_SCOPE_MISSING' && scope) {
    const details: ErrorDetail[] = [{ field: 'scope', message: scope }];
    if (err.lmsRequestId) details.push({ field: 'lmsRequestId', message: err.lmsRequestId });
    return new AppError(
      HTTP_STATUS.SERVICE_UNAVAILABLE,
      `The LMS key of this panel lacks the scope "${scope}" this screen needs. Ask the LMS administrator to add it to the Amrut tenant key.`,
      err.code,
      details,
    );
  }
  const details: ErrorDetail[] = err.details.map((d) => ({ ...(d.field ? { field: d.field } : {}), message: d.code }));
  if (err.lmsCode) details.push({ field: 'lmsCode', message: err.lmsCode });
  if (err.lmsRequestId) details.push({ field: 'lmsRequestId', message: err.lmsRequestId });
  if (err.retryAfterSeconds !== undefined) details.push({ field: 'retryAfterSeconds', message: String(err.retryAfterSeconds) });
  return new AppError(
    PANEL_STATUS[err.code] ?? HTTP_STATUS.SERVICE_UNAVAILABLE,
    LMS_READ_MESSAGES[err.code],
    err.code,
    details.length ? details : undefined,
  );
}

export class LmsReadsService {
  private current?: { key: string; client: TenantReadClient };
  private identity?: string;
  private generation = 0;

  constructor(
    private readonly settings: () => LmsReadsSettings = settingsFromEnv,
    private readonly fetchImpl?: typeof fetch,
  ) {}

  status(): LmsReadsStatus {
    const s = this.settings();
    return { enabled: s.enabled, configured: !!(s.baseUrl && s.apiKey), cacheSeconds: s.cacheSeconds, timeoutMs: s.timeoutMs };
  }

  /* Drops every cached LMS answer. */
  clearCache(): void {
    this.current?.client.clear();
    this.generation++;
  }

  /*
   * Changes when the cached answers were dropped or the settings changed: a value derived from an answer (the track
   * list) is stale then.
   */
  cacheVersion(): number {
    const s = this.settings();
    /* In-memory identity of the configuration; never logged or returned. */
    const identity = JSON.stringify([s.enabled, s.baseUrl, s.apiKey, s.timeoutMs, s.cacheSeconds]);
    if (identity !== this.identity) {
      this.identity = identity;
      this.generation++;
    }
    return this.generation;
  }

  private client(): TenantReadClient {
    const s = this.settings();
    if (!s.enabled) throw new AppError(HTTP_STATUS.NOT_FOUND, LMS_READ_MESSAGES.LMS_READS_DISABLED, LMS_READS_DISABLED);
    if (!s.baseUrl || !s.apiKey)
      throw new AppError(HTTP_STATUS.SERVICE_UNAVAILABLE, LMS_READ_MESSAGES.LMS_NOT_CONFIGURED, 'LMS_NOT_CONFIGURED');
    /* In-memory identity of the configuration; never logged or returned. */
    const key = JSON.stringify([s.baseUrl, s.apiKey, s.timeoutMs, s.cacheSeconds]);
    if (this.current?.key !== key) {
      this.current = {
        key,
        client: createTenantReadClient({
          baseUrl: s.baseUrl,
          apiKey: s.apiKey,
          timeoutMs: s.timeoutMs,
          cacheTtlMs: s.cacheSeconds * 1000,
          fetchImpl: this.fetchImpl,
        }),
      };
    }
    return this.current.client;
  }

  private async read<T>(
    path: string,
    query: LmsQuery,
    map: (raw: unknown) => { data: T; meta?: PaginationMeta },
  ): Promise<LmsReadResult<T>> {
    const client = this.client();
    try {
      const r = await client.get<unknown>(path, query);
      return { ...map(r.data), fetchedAt: r.fetchedAt, cache: r.cache };
    } catch (err) {
      if (err instanceof LmsReadError) throw toAppError(err, scopeOf(path));
      throw err;
    }
  }

  private list<T>(path: string, q: LmsListQuery, mapItem: (raw: unknown) => T, extra: LmsQuery = {}): Promise<LmsReadResult<T[]>> {
    return this.read(
      path,
      { page: q.page, page_size: q.limit, updated_since: q.updatedSince, entity_code: q.entityCode, ...extra },
      (raw) => {
        const page = readPage(raw);
        return { data: page.items.map(mapItem), meta: toMeta(page) };
      },
    );
  }

  /*
   * A learner-level page with the Panel's register name and code added (one bounded query for the page's ids).
   * `showNames` false: every row is HIDDEN and the register is not read.
   */
  private async learnerList<T extends LmsLearnerRef>(
    path: string,
    q: LmsListQuery,
    mapItem: (raw: unknown) => T,
    extra: LmsQuery,
    showNames: boolean,
  ): Promise<LmsReadResult<T[]>> {
    const r = await this.list(path, q, mapItem, extra);
    return { ...r, data: await withRegister(r.data, showNames) };
  }

  summary(q: LmsSummaryQuery): Promise<LmsReadResult<LmsSummary>> {
    return this.read(LMS_TENANT_READS.summary.path, { entity_code: q.entityCode }, (raw) => ({ data: mapSummary(raw) }));
  }

  centres(q: LmsListQuery): Promise<LmsReadResult<LmsCentre[]>> {
    return this.list(LMS_TENANT_READS.centres.path, q, mapCentre);
  }

  tracks(q: LmsListQuery): Promise<LmsReadResult<LmsTrack[]>> {
    return this.list(LMS_TENANT_READS.tracks.path, q, mapTrack);
  }

  /*
   * Every track of the tenant's entities, for the track list (src/modules/lms-tracks). Bounded: more than
   * LMS_FULL_PAGE_SIZE × LMS_FULL_PAGES_MAX tracks is refused rather than answered in part. `fetchedAt` is the newest
   * page's, so it changes whenever any page was read again.
   */
  async allTracks(): Promise<{ rows: LmsTrack[]; fetchedAt: Date }> {
    const rows: LmsTrack[] = [];
    let fetchedAt = new Date(0);
    for (let page = 1; page <= LMS_FULL_PAGES_MAX; page++) {
      const r = await this.list(LMS_TENANT_READS.tracks.path, { page, limit: LMS_FULL_PAGE_SIZE }, mapTrack);
      rows.push(...r.data);
      if (r.fetchedAt > fetchedAt) fetchedAt = r.fetchedAt;
      if (page >= (r.meta?.totalPages ?? 1)) return { rows, fetchedAt };
    }
    throw new AppError(HTTP_STATUS.SERVICE_UNAVAILABLE, LMS_READ_MESSAGES.LMS_BAD_ANSWER, 'LMS_BAD_ANSWER');
  }

  /* Dynamic LMS: the published courses of the tenant's entities (the course part of API-100). */
  courses(q: LmsCoursesQuery): Promise<LmsReadResult<LmsCourse[]>> {
    return this.read(LMS_TENANT_READS.courses.path, { page: q.page, page_size: q.limit }, (raw) => {
      const { items, ...page } = mapCourses(raw);
      return { data: items, meta: toMeta(page) };
    });
  }

  /* Dynamic LMS: the newest published version of a course. */
  curriculum(courseCode: string): Promise<LmsReadResult<LmsCurriculum>> {
    return this.read(`${LMS_TENANT_READS.curriculum.path}/${encodeURIComponent(courseCode)}/curriculum`, {}, (raw) => ({
      data: mapCurriculum(raw, courseCode),
    }));
  }

  districts(q: LmsListQuery): Promise<LmsReadResult<LmsDistrict[]>> {
    return this.list(LMS_TENANT_READS.districts.path, q, mapDistrict);
  }

  batches(q: LmsListQuery): Promise<LmsReadResult<LmsBatch[]>> {
    return this.list(LMS_TENANT_READS.batches.path, q, mapBatch);
  }

  sessions(q: LmsListQuery): Promise<LmsReadResult<LmsSession[]>> {
    return this.list(LMS_TENANT_READS.sessions.path, q, mapSession);
  }

  trainers(q: LmsListQuery): Promise<LmsReadResult<LmsTrainer[]>> {
    return this.list(LMS_TENANT_READS.trainers.path, q, mapTrainer);
  }

  liveSessions(q: LmsLiveSessionsQuery): Promise<LmsReadResult<LmsLiveSessions>> {
    return this.read(
      LMS_TENANT_READS.liveSessions.path,
      { date: q.date, centre_code: q.centreCode, batch_code: q.batchCode, delivery_mode: q.deliveryMode },
      (raw) => ({ data: mapLiveSessions(raw) }),
    );
  }

  attendance(q: LmsAttendanceQuery): Promise<LmsReadResult<LmsAttendance>> {
    return this.read(
      LMS_TENANT_READS.attendance.path,
      { group_by: q.groupBy, date_from: q.dateFrom, date_to: q.dateTo, entity_code: q.entityCode },
      (raw) => ({ data: mapAttendance(raw) }),
    );
  }

  /* ---------------------------------------------------------------- MT-66 reads (tenant-api.md §2b) */

  batchDetail(batchCode: string, q: LmsDetailQuery): Promise<LmsReadResult<LmsBatchDetail>> {
    return this.read(`${LMS_TENANT_READS.batchDetail.path}/${encodeURIComponent(batchCode)}`, { entity_code: q.entityCode }, (raw) => ({
      data: mapBatchDetail(raw),
    }));
  }

  trainerDetail(trainerCode: string, q: LmsDetailQuery): Promise<LmsReadResult<LmsTrainerDetail>> {
    return this.read(`${LMS_TENANT_READS.trainerDetail.path}/${encodeURIComponent(trainerCode)}`, { entity_code: q.entityCode }, (raw) => ({
      data: mapTrainerDetail(raw),
    }));
  }

  tot(q: LmsTotQuery): Promise<LmsReadResult<LmsTotBatch[]>> {
    return this.list(LMS_TENANT_READS.tot.path, q, mapTotBatch, { status: q.status });
  }

  /* Per batch and module. */
  progress(q: LmsProgressQuery): Promise<LmsReadResult<LmsProgressRow[]>> {
    return this.list(LMS_TENANT_READS.progress.path, q, mapProgressRow, { batch_code: q.batchCode, module_no: q.moduleNo });
  }

  /* The module rows of one learner's current enrolment. */
  learnerProgress(q: LmsLearnerProgressQuery, showNames: boolean): Promise<LmsReadResult<LmsLearnerProgressRow[]>> {
    return this.learnerList(
      LMS_TENANT_READS.progress.path,
      q,
      mapLearnerProgressRow,
      { external_student_id: q.externalStudentId, module_no: q.moduleNo },
      showNames,
    );
  }

  learners(q: LmsLearnersQuery, showNames: boolean): Promise<LmsReadResult<LmsLearner[]>> {
    return this.learnerList(
      LMS_TENANT_READS.learners.path,
      q,
      mapLearner,
      {
        external_student_id: q.externalStudentId,
        batch_code: q.batchCode,
        enrolment_status: q.enrolmentStatus,
        account_status: q.accountStatus,
        at_risk: q.atRisk === undefined ? undefined : String(q.atRisk),
      },
      showNames,
    );
  }

  assessmentResults(q: LmsAssessmentResultsQuery, showNames: boolean): Promise<LmsReadResult<LmsAssessmentResult[]>> {
    return this.learnerList(
      LMS_TENANT_READS.assessmentResults.path,
      q,
      mapAssessmentResult,
      { external_student_id: q.externalStudentId, batch_code: q.batchCode, module_no: q.moduleNo },
      showNames,
    );
  }

  certificates(q: LmsCertificatesQuery, showNames: boolean): Promise<LmsReadResult<LmsCertificate[]>> {
    return this.learnerList(
      LMS_TENANT_READS.certificates.path,
      q,
      mapCertificate,
      { external_student_id: q.externalStudentId, batch_code: q.batchCode, state: q.state },
      showNames,
    );
  }
}

/* The key scope of an LMS path (LMS_TENANT_READS; a detail path `/batches/X` is matched by its list path). */
function scopeOf(path: string): string | undefined {
  const reads = Object.values(LMS_TENANT_READS) as { path: string; scope: string }[];
  const exact = reads.find((r) => r.path === path);
  if (exact) return exact.scope;
  return reads.filter((r) => path.startsWith(`${r.path}/`)).sort((a, b) => b.path.length - a.path.length)[0]?.scope;
}

/* Fills the register part of learner rows (MATCHED / NOT_IN_REGISTER), or marks them HIDDEN. */
export async function withRegister<T extends LmsLearnerRef>(rows: T[], showNames: boolean): Promise<T[]> {
  if (!showNames) return rows.map((r) => ({ ...r, registerMatch: 'HIDDEN' as const, studentName: null, studentCode: null }));
  const refs = await registerRefs(rows.map((r) => r.externalStudentId));
  return rows.map((r) => {
    const ref = r.externalStudentId ? refs.get(r.externalStudentId.toLowerCase()) : undefined;
    return ref
      ? { ...r, registerMatch: 'MATCHED' as const, studentName: ref.name, studentCode: ref.code }
      : { ...r, registerMatch: 'NOT_IN_REGISTER' as const, studentName: null, studentCode: null };
  });
}

export const lmsReadsService = new LmsReadsService();
