/*
 * Who may read which LMS data through the Panel (any one code of the list). Each read is guarded by the `.view` code
 * of the Panel screens it feeds (the existing menu permissions of admin-panel navConfig, see MENUS in
 * roles-permissions/permission.constants.ts), plus `lms.view` (LMS Integration), so no new permission code and no
 * migration is needed. The screens' own rights decide; the LMS key never reaches the browser.
 */
const LMS_INTEGRATION = 'lms.view';

export const LMS_READ_PERMISSIONS = {
  /* Dashboard, Executive Command, Today's Operations. */
  summary: ['dashboard.view', 'exec.view', 'today.view', LMS_INTEGRATION],
  /* Training Centres. */
  centres: ['centres.view', LMS_INTEGRATION],
  /* Entity-owned tracks and districts (ERD-1): reference data of the Training Centres screens, same rights. */
  tracks: ['centres.view', LMS_INTEGRATION],
  districts: ['centres.view', LMS_INTEGRATION],
  /* Batches. */
  batches: ['batches.view', LMS_INTEGRATION],
  /* Live Training Monitor, Offline Training, Online Training (class sessions and the live feed). */
  sessions: ['live.view', 'offline.view', 'online.view', LMS_INTEGRATION],
  /* Trainers, Trainer ToT. */
  trainers: ['trainers.view', 'tot.view', LMS_INTEGRATION],
  /* Attendance. */
  attendance: ['attendance.view', LMS_INTEGRATION],
  /* Dynamic LMS: the LMS curriculum, in the place of the Course, Module and Track Variant masters. */
  curriculum: ['lms-courses.view', 'lms-course-modules.view', 'lms-track-variants.view', LMS_INTEGRATION],
  /* MT-66 reads (lms-api tenant-api.md §2b, 2 Dec 2026). Batch and trainer detail: the list screens' own rights. */
  batchDetail: ['batches.view', LMS_INTEGRATION],
  trainerDetail: ['trainers.view', 'tot.view', LMS_INTEGRATION],
  /* Trainer ToT. */
  tot: ['tot.view', LMS_INTEGRATION],
  /* Student Progress. */
  progress: ['progress.view', LMS_INTEGRATION],
  /* At-Risk Engine, Lifecycle & Funnel (and the Candidates menu they came from). */
  learners: ['atrisk.view', 'lifecycle.view', 'candidates.view', LMS_INTEGRATION],
  /* Assessments. */
  assessments: ['assessments.view', LMS_INTEGRATION],
  /* Certification. */
  certificates: ['certification.view', LMS_INTEGRATION],
} as const satisfies Record<string, readonly string[]>;

/*
 * Learner-level reads carry only the LMS's external_student_id (= Amrut students.id) and learner code. The Panel adds the
 * student's name and register code from its own register, only for a user who may open the student register (the
 * register routes' own rights); anyone else sees the learner code alone. The LMS is never asked for a name.
 */
export const LMS_REGISTER_NAME_PERMISSIONS = ['candidates.view', 'imports.view'] as const;

/* The switch probe (GET /lms-reads/status): anyone who may open one of the screens above. */
export const LMS_READ_ANY = [...new Set(Object.values(LMS_READ_PERMISSIONS).flat())];

/* The /tenant/v1 paths read, and the key scope each needs (lms-api docs/contracts/multi-tenant/tenant-api.md §2, §2b, §6). */
export const LMS_TENANT_READS = {
  summary: { path: '/summary', scope: 'stats.read' },
  centres: { path: '/centres', scope: 'stats.read' },
  tracks: { path: '/tracks', scope: 'stats.read' },
  districts: { path: '/districts', scope: 'stats.read' },
  batches: { path: '/batches', scope: 'stats.read' },
  sessions: { path: '/sessions', scope: 'stats.read' },
  trainers: { path: '/trainers', scope: 'stats.read' },
  attendance: { path: '/attendance', scope: 'delivery.read' },
  liveSessions: { path: '/live-sessions', scope: 'sessions.read' },
  /* API-100: only its courses are read here. */
  courses: { path: '/catalogue', scope: 'catalogue.read' },
  curriculum: { path: '/courses', scope: 'catalogue.read' },
  /* MT-66 (§2b "Changed 2 Dec 2026"): `{path}/{code}` for the two details. */
  batchDetail: { path: '/batches', scope: 'stats.read' },
  trainerDetail: { path: '/trainers', scope: 'stats.read' },
  tot: { path: '/tot', scope: 'delivery.read' },
  progress: { path: '/progress', scope: 'learners.read' },
  learners: { path: '/learners', scope: 'learners.read' },
  assessmentResults: { path: '/assessments/results', scope: 'learners.read' },
  certificates: { path: '/certificates', scope: 'learners.read' },
} as const;

/* The LMS's own page size limit of the MT-66 lists (page_size ≤ 200). */
export const LMS_PAGE_SIZE_MAX = 200;

export const LMS_READS_DISABLED = 'LMS_READS_DISABLED';
export const DYNAMIC_MODULES_DISABLED = 'DYNAMIC_MODULES_DISABLED';

/*
 * What the person sees for each live-LMS failure. The read client's own messages (status, LMS code, timeout) are
 * for the server log only; the screens get these sentences, and the codes stay in `error.code` / `details`.
 */
export const LMS_READ_MESSAGES = {
  LMS_TIMEOUT: 'The LMS took too long to answer. Try again in a minute.',
  LMS_UNREACHABLE: 'The LMS cannot be reached right now. Try again in a few minutes. If it keeps happening, contact support.',
  LMS_UNAVAILABLE: 'The LMS is not available right now. Try again in a few minutes.',
  LMS_RATE_LIMITED: 'The LMS is busy. Wait a minute and try again.',
  /* The read's own scope is added to the sentence (toAppError) and to `details` (field `scope`). */
  LMS_SCOPE_MISSING:
    'The LMS key of this panel lacks a scope this screen needs. Ask the LMS administrator to add it to the Amrut tenant key.',
  LMS_KEY_REJECTED:
    'The LMS did not accept the connection from this panel. Ask your system administrator to check the LMS connection settings.',
  LMS_NOT_FOUND: 'The LMS has no data for this item. It may not be published yet. Check it in the LMS and try again.',
  LMS_QUERY_REJECTED: 'The LMS could not answer this search. Change the filters and try again.',
  LMS_BAD_ANSWER: 'The LMS sent an answer this panel could not read. Try again later. If it keeps happening, contact support.',
  LMS_ERROR: 'The LMS could not complete the request. Try again later. If it keeps happening, contact support.',
  LMS_READS_DISABLED: 'Live LMS data is not available on this server. Ask your system administrator to switch it on.',
  LMS_NOT_CONFIGURED: 'The LMS connection is not set up on this server yet. Ask your system administrator to set it up.',
  DYNAMIC_MODULES_DISABLED: 'The LMS curriculum is not switched on yet. Ask your system administrator to switch it on.',
  LMS_LIVE_DATA_OFF: 'Live LMS data is switched off. Switch it on in System Settings to see it here.',
} as const;

/* Reads of a whole list (allTracks): rows per call, and the most calls one read may make. */
export const LMS_FULL_PAGE_SIZE = 200;
export const LMS_FULL_PAGES_MAX = 10;

/*
 * G-2 "Show live LMS data" (live-data-setting.service.ts). Reading the state: anyone who opens an LMS screen (for the
 * badge) or the System Settings screen. Changing it: the existing System Settings update right.
 */
export const LIVE_DATA_SETTING_PERMISSIONS = {
  view: [...LMS_READ_ANY, 'settings.view', 'settings.update'],
  update: ['settings.update'],
} as const;
