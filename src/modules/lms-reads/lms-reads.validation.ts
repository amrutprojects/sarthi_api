import { z } from 'zod';
import { PAGINATION } from '../../shared/constants/app.constants';
import { LMS_PAGE_SIZE_MAX } from './lms-reads.constants';

/*
 * Query schemas of the /lms-reads routes. Panel conventions (page / limit, camelCase); the service turns them into the
 * LMS's wire names (page / page_size, snake_case). Limits stay inside the LMS's own (page_size ≤ 200, entity_code ≤ 40,
 * dates YYYY-MM-DD), so a query the Panel accepts is one the LMS accepts.
 */
const code = z
  .string()
  .trim()
  .min(1)
  .max(40)
  .regex(/^[A-Za-z0-9_.:-]+$/, 'Letters, digits, _ . : - only');
const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD')
  .refine((v) => !Number.isNaN(Date.parse(`${v}T00:00:00Z`)), 'Not a date');

export const lmsSummaryQuery = z.object({ entityCode: code.optional() });

export const lmsListQuery = z.object({
  page: z.coerce.number().int().min(1).default(PAGINATION.DEFAULT_PAGE),
  limit: z.coerce.number().int().min(1).max(PAGINATION.MAX_LIMIT).default(PAGINATION.DEFAULT_LIMIT),
  /* Only rows the LMS changed after this instant (ISO 8601 with offset). */
  updatedSince: z.string().datetime({ offset: true }).optional(),
  entityCode: code.optional(),
});

/* Courses and curriculum (dynamic LMS). */
export const lmsCoursesQuery = lmsListQuery.pick({ page: true, limit: true });
export const lmsCourseParams = z.object({ courseCode: code });

export const lmsLiveSessionsQuery = z.object({
  /* The IST civil date; the LMS uses today when absent. */
  date: isoDate.optional(),
  centreCode: code.optional(),
  batchCode: code.optional(),
  /*
   * The class session's own mode. A HYBRID batch's sessions are each OFFLINE or ONLINE (decision 28 Nov 2026), so this
   * filter stays binary and refuses HYBRID. Batch-level LMS values (a batch's deliveryMode) may be HYBRID and pass
   * through unchanged.
   */
  deliveryMode: z.enum(['OFFLINE', 'ONLINE']).optional(),
});

export const lmsAttendanceQuery = z
  .object({
    /* `day`: one item per day with a counted fact, `code` = the day (YYYY-MM-DD); lms-api MT-A14 follow-up. */
    groupBy: z.enum(['district', 'division', 'centre', 'batch', 'day']).default('district'),
    /* Default (LMS): the last 30 days; at most 366 days. */
    dateFrom: isoDate.optional(),
    dateTo: isoDate.optional(),
    entityCode: code.optional(),
  })
  .refine((q) => !q.dateFrom || !q.dateTo || q.dateFrom <= q.dateTo, { message: 'dateFrom must not be after dateTo', path: ['dateFrom'] });

/* ------------------------------------------------------------------ MT-66 reads (lms-api tenant-api.md §2b) */

/* The LMS's own patterns (docs/openapi/tenant-v1.json): batch code upper case, student id as sent to POST /students. */
const batchCode = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z0-9][A-Z0-9-]{0,39}$/, 'Letters, digits and - only (at most 40)');
const trainerCode = z
  .string()
  .trim()
  .min(1)
  .max(20)
  .regex(/^[A-Za-z0-9_.:-]+$/, 'Letters, digits, _ . : - only');
const externalStudentId = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9_:.-]{1,64}$/, 'Letters, digits, _ : . - only (at most 64)');
const moduleNo = z.coerce.number().int().min(1).max(999);
/* "true" / "false" only (z.coerce.boolean would read "false" as true). */
const boolParam = z.enum(['true', 'false']).transform((v) => v === 'true');

/* The MT-66 lists take the LMS's page size limit (≤ 200). */
const lmsWideListQuery = lmsListQuery.extend({
  limit: z.coerce.number().int().min(1).max(LMS_PAGE_SIZE_MAX).default(PAGINATION.DEFAULT_LIMIT),
});

export const lmsBatchParams = z.object({ batchCode });
export const lmsTrainerParams = z.object({ trainerCode });
/* `entityCode` names the entity where two have the code (else the LMS takes the first by entity code). */
export const lmsDetailQuery = z.object({ entityCode: code.optional() });

export const TOT_STATUSES = ['SCHEDULED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED'] as const;
export const ENROLMENT_STATUSES = [
  'PENDING_ACTIVATION',
  'ACTIVE',
  'IN_PROGRESS',
  'COMPLETED',
  'CERTIFICATE_ELIGIBLE',
  'CERTIFIED',
  'SUSPENDED',
  'TRANSFERRED',
  'WITHDRAWN',
] as const;
export const ACCOUNT_STATUSES = ['PENDING_ACTIVATION', 'ACTIVE', 'LOCKED', 'SUSPENDED', 'WITHDRAWN'] as const;
export const CERTIFICATE_STATES = ['ISSUED', 'PENDING', 'ELIGIBLE', 'NOT_ELIGIBLE', 'REVOKED'] as const;

export const lmsTotQuery = lmsWideListQuery.extend({ status: z.enum(TOT_STATUSES).optional() });
export const lmsProgressQuery = lmsWideListQuery.extend({ batchCode: batchCode.optional(), moduleNo: moduleNo.optional() });
export const lmsLearnerProgressQuery = lmsWideListQuery.extend({ externalStudentId, moduleNo: moduleNo.optional() });
export const lmsLearnersQuery = lmsWideListQuery.extend({
  externalStudentId: externalStudentId.optional(),
  batchCode: batchCode.optional(),
  enrolmentStatus: z.enum(ENROLMENT_STATUSES).optional(),
  accountStatus: z.enum(ACCOUNT_STATUSES).optional(),
  atRisk: boolParam.optional(),
});
export const lmsAssessmentResultsQuery = lmsWideListQuery.extend({
  externalStudentId: externalStudentId.optional(),
  batchCode: batchCode.optional(),
  moduleNo: moduleNo.optional(),
});
export const lmsCertificatesQuery = lmsWideListQuery.extend({
  externalStudentId: externalStudentId.optional(),
  batchCode: batchCode.optional(),
  state: z.enum(CERTIFICATE_STATES).optional(),
});

export type LmsBatchParams = z.infer<typeof lmsBatchParams>;
export type LmsTrainerParams = z.infer<typeof lmsTrainerParams>;
export type LmsDetailQuery = z.infer<typeof lmsDetailQuery>;
export type LmsTotQuery = z.infer<typeof lmsTotQuery>;
export type LmsProgressQuery = z.infer<typeof lmsProgressQuery>;
export type LmsLearnerProgressQuery = z.infer<typeof lmsLearnerProgressQuery>;
export type LmsLearnersQuery = z.infer<typeof lmsLearnersQuery>;
export type LmsAssessmentResultsQuery = z.infer<typeof lmsAssessmentResultsQuery>;
export type LmsCertificatesQuery = z.infer<typeof lmsCertificatesQuery>;

export type LmsSummaryQuery = z.infer<typeof lmsSummaryQuery>;
export type LmsListQuery = z.infer<typeof lmsListQuery>;
export type LmsCoursesQuery = z.infer<typeof lmsCoursesQuery>;
export type LmsCourseParams = z.infer<typeof lmsCourseParams>;
export type LmsLiveSessionsQuery = z.infer<typeof lmsLiveSessionsQuery>;
export type LmsAttendanceQuery = z.infer<typeof lmsAttendanceQuery>;

/* G-2: PUT /lms-reads/live-data switches "Show live LMS data" on or off. */
export const liveDataBody = z.object({ enabled: z.boolean() }).strict();
export type LiveDataBody = z.infer<typeof liveDataBody>;
