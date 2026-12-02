# Panel reads of LMS data through `/tenant/v1` (M1)

M1 item: "Amrut reads its LMS data (summary, centres, batches, sessions, trainers) through `/tenant/v1` with its
tenant key, instead of keeping copies." This module (`src/modules/lms-reads`) adds those reads to the Panel API.
It changes nothing that exists: the `lms_*` tables, the `/api/v1/lms/*` masters and their screens stay as they are
(retiring them is the separate G-2 decision, see [g2-lms-tables-mapping.md](g2-lms-tables-mapping.md)).

## Switch and configuration

| Variable | Default | Meaning |
| --- | --- | --- |
| `LMS_READS_ENABLED` | `false` | Off: every data route answers `404 LMS_READS_DISABLED` and no call leaves the server. `/status` still answers. |
| `LMS_EXTERNAL_BASE_URL` | — | LMS API host, e.g. `https://lms-api.example.org` (the client adds `/tenant/v1`). Required when on. |
| `LMS_TENANT_API_KEY` | — | Amrut's tenant key, issued once by the LMS Super Admin. Required when on. Server-side only. |
| `LMS_READS_TIMEOUT_MS` | `8000` | Timeout of one LMS call (500–60000). |
| `LMS_READS_CACHE_SECONDS` | `30` | How long an LMS answer is reused, in memory per process (0–600; 0 = no cache). |

Key scopes the reads need on the LMS side: **`stats.read`** (summary, centres, tracks, districts, batches and batch
detail, sessions, trainers and trainer detail), **`delivery.read`** (attendance, ToT), **`learners.read`** (progress,
learners, assessment results, certificates), **`sessions.read`** (live sessions), **`catalogue.read`** (curriculum, with
`DYNAMIC_MODULES_ENABLED`). The student sync uses the same key with `students.read` / `students.write`. A missing scope
answers `503 LMS_SCOPE_MISSING` with `details: [{ field: "scope", message: "<the scope>" }]` and a sentence naming the
scope, so a screen says which scope to add instead of failing.

Reading the LMS through `/tenant/v1` is the only LMS ↔ Amrut link besides the student sync (user decision, 2 Dec 2026):
the LMS's calls into Amrut (`/integration/v1/lms/sign-in`, `/integration/v1/lms/users/:id/access`,
`/integration/v1/reference`), the LMS-menus screens of LMS roles (`/api/v1/lms-access/*`) and `LMS_INTEGRATION_SECRET`
were removed, because the LMS retired the shared sign-in and the reference pull.

The key never leaves the server: it is sent only in the `X-Api-Key` header to the LMS, never in a URL, an error, a log
line, a response or the cache key. Errors keep the LMS's codes and request id, never its message text.

## Endpoints (`/api/v1/lms-reads`, GET only, session required)

| Panel route | LMS read | Permission (any of) | Panel screens it can feed |
| --- | --- | --- | --- |
| `/status` | — (no LMS call) | any code below | feature probe |
| `/summary?entityCode=` | `GET /summary` | `dashboard.view`, `exec.view`, `today.view`, `lms.view` | Dashboard KPIs, Executive, Today |
| `/centres?page&limit&updatedSince&entityCode` | `GET /centres` | `centres.view`, `lms.view` | Training Centres |
| `/tracks?…` | `GET /tracks` | as `/centres` | LMS live tracks (Training Centres reference data) |
| `/districts?…` | `GET /districts` | as `/centres` | LMS live districts with their division |
| `/batches?…` | `GET /batches` | `batches.view`, `lms.view` | Batches |
| `/sessions?…` | `GET /sessions` | `live.view`, `offline.view`, `online.view`, `lms.view` | Offline / Online Training |
| `/live-sessions?date&centreCode&batchCode&deliveryMode` | `GET /live-sessions` (API-110) | as `/sessions` | Live Training Monitor |
| `/trainers?…` | `GET /trainers` | `trainers.view`, `tot.view`, `lms.view` | Trainers |
| `/attendance?groupBy&dateFrom&dateTo&entityCode` (`groupBy`: `district`, `division`, `centre`, `batch` or `day`) | `GET /attendance` | `attendance.view`, `lms.view` | Attendance (and its day trend) |
| `/batches/:batchCode?entityCode=` | `GET /batches/{batch_code}` | `batches.view`, `lms.view` | Batch detail |
| `/trainers/:trainerCode?entityCode=` | `GET /trainers/{trainer_code}` | `trainers.view`, `tot.view`, `lms.view` | Trainer detail |
| `/tot?page&limit&updatedSince&entityCode&status` | `GET /tot` (`delivery.read`) | `tot.view`, `lms.view` | Trainer ToT |
| `/progress?…&batchCode&moduleNo` | `GET /progress` (`learners.read`) | `progress.view`, `lms.view` | Student Progress (per batch and module) |
| `/learner-progress?externalStudentId&moduleNo&…` | `GET /progress?external_student_id=` | as `/progress` | Student Progress (one learner) |
| `/learners?…&externalStudentId&batchCode&enrolmentStatus&accountStatus&atRisk` | `GET /learners` (`learners.read`) | `atrisk.view`, `lifecycle.view`, `candidates.view`, `lms.view` | At-Risk Engine, Lifecycle |
| `/assessment-results?…&externalStudentId&batchCode&moduleNo` | `GET /assessments/results` (`learners.read`) | `assessments.view`, `lms.view` | Assessments |
| `/certificates?…&externalStudentId&batchCode&state` | `GET /certificates` (`learners.read`) | `certification.view`, `lms.view` | Certification |
| `/courses?page&limit` | the courses of `GET /catalogue` (API-100) | `lms-courses.view`, `lms-course-modules.view`, `lms-track-variants.view`, `lms.view` | LMS Curriculum |
| `/courses/:courseCode/curriculum` | `GET /courses/{course_code}/curriculum` | as `/courses` | LMS Curriculum |

The last two also need `DYNAMIC_MODULES_ENABLED` (off: `404 DYNAMIC_MODULES_DISABLED`) and the key scope **`catalogue.read`**.
`404 LMS_NOT_FOUND` there means: no published version of the course for the tenant, or the LMS's own switch is off.

Permissions are the existing `.view` codes of the Panel screens (no new code, no migration). List queries use the
Panel conventions (`page`, `limit` ≤ 100; ≤ 200 on the MT-66 lists `/tot`, `/progress`, `/learner-progress`,
`/learners`, `/assessment-results`, `/certificates`, the LMS's own limit) and become the LMS's `page` / `page_size`.

**Learner names.** The LMS's learner rows carry only `external_student_id` (= Amrut `students.id`) and `learner_code`,
never a name. The Panel adds `studentName` and `studentCode` from its own student register (one bounded query on the
page's ids, `registerRefs` of the students module) with `registerMatch`: `MATCHED`, `NOT_IN_REGISTER` (no id, or no
live student with it) or `HIDDEN` (the user holds neither `candidates.view` nor `imports.view`, the register's own
rights; the learner code is shown alone). The LMS is never asked for a name.

`/live-sessions` reads API-110, which is committed on lms-api branch `claude/mt-tenant-integration-ops-*` and not on
lms-api `main` yet: until it is merged and deployed the LMS answers 404, so this route answers `404 LMS_NOT_FOUND`.
All other reads are on lms-api `main`.

Entity-owned reference data (lms-api decision ERD-1, 23 Nov 2026): the LMS owns centres, tracks and districts per
LMS entity, and `/tenant/v1/centres` now returns only the centres the tenant's entities own. Amrut screens that show
LMS data read centres, tracks and districts from these routes. Student registration, the import, Amrut's own masters
(`src/masters`, `src/cms/masters`, `/api/v1/lms/*`), the attendance-reports builder and the student sync (`lms-sync`) are
unchanged, and no `lms_*` table is removed. Until the LMS serves `/tracks` and `/districts` it answers 404, so
these two routes answer `404 LMS_NOT_FOUND`.

## Response shapes

Standard envelope `{ success, status, message, data, meta? }`; lists carry `meta: { page, limit, total, totalPages }`.
Headers: `X-Lms-Fetched-At` (when the LMS produced the answer) and `X-Lms-Cache` (`HIT`, `MISS`, `REVALIDATED`).
The exact schemas are in the OpenAPI document (`LmsSummary`, `LmsCentre`, `LmsTrack`, `LmsDistrict`, `LmsBatch`, `LmsSession`, `LmsLiveSessions`,
`LmsTrainer`, `LmsAttendance`, `LmsReadsStatus`; tag "LMS reads").

None of these facts had a Panel endpoint before (the Panel's Delivery / Training / Dashboard screens run on mock
services), so the shapes are new: the LMS wire fields in camelCase, with these choices:

- **Centre** follows the field names of `/lms/reference/centres` where they overlap: `code`, `name`, `districtCode`,
  `districtName`, `centreTypeName`, `isActive`, `sourceUpdatedAt`; plus the LMS `status` and the entity-owned
  fields (ERD-1) `entityCode`, `taluka`, `readinessStatus`, `maxSeating`, `computerSystems`, `tracksOffered`
  (list of track codes, `[]` when absent), `divisionCode`, `divisionName` (`null` when the LMS does not send them).
- **Track** `{ entityCode, code, name, nameMr, sortOrder, status, isActive, updatedAt }` (from `track_code`, `name_mr`,
  `sort_order`).
- **District** `{ entityCode, code, nameEn, nameMr, divisionCode, divisionName, status, isActive, updatedAt }` (from
  `district_code`, `name_en`, `name_mr`).
- **Batch** `{ id, code, entityCode, courseCode, centreCode, centreName, trackCode, startDate, endDate, deliveryMode,
  status, capacity, learnersEnrolled, learnersActive, learnersCompleted, learnersWithdrawn, updatedAt }`. `deliveryMode`
  is the batch mode, passed through unchanged: `OFFLINE`, `ONLINE` or `HYBRID` (28 Nov 2026; the Batch Master's
  `BLENDED` is the same mode and both are shown as "Hybrid").
- **Session** `{ id, batchCode, centreCode, entityCode, title, moduleNo, startsAt, endsAt, deliveryMode, attendanceMode,
  status, trainerCode, attendance: { present, late, absent, excused }, updatedAt }`.
- **Live sessions** `{ asOf, date, items: [{ id, batchCode, centreCode, deliveryMode, trainerCode, trainerName, topic,
  startsAt, endsAt, status, inProgress, enrolled, present, late }] }` (the LMS-internal `lms_entity_id` is dropped).
  Session and live-session `deliveryMode` is the class session's own mode, `OFFLINE` or `ONLINE`; a hybrid batch's
  sessions are each one of the two, so the `/live-sessions` `deliveryMode` filter refuses `HYBRID` (422).
- **Course** `{ code, entityCode, status }`. The batches and trainers the LMS's catalogue sends beside the courses are dropped.
- **Curriculum** `{ courseCode, entityCode, title, languages, versionNo, publishedAt, modules: [{ moduleNo, trackCode, title,
  mandatory, hours: { core, trainingMin, trainingMax }, units: [{ code, title, lessons: [{ title, type, required }] }],
  training: [{ code, title, kind, hoursMin, hoursMax }], assessments: [{ title, type }], gates: [{ no, title }] }] }`. Every
  title is `{ text, languages }` (the English text, else the first; the texts per language) or `null`.
- **Trainer** `{ id, code, displayName, status, entityCode, centreCodes, batchCodes, updatedAt }` (no phone or e-mail;
  the LMS sends none).
- **Attendance** `{ groupBy, dateFrom, dateTo, items: [{ code, batches, sessionsHeld, present, late, absent, excused,
  selfCheckIns, geoCheckIns, selfies, groupPhotos }] }` (codes only, as the LMS sends them). With `groupBy=day` there is
  one item per day with a counted fact and `code` is the day (YYYY-MM-DD). `selfCheckIns`, `geoCheckIns` and `selfies`
  are `null` while the LMS hides how marks were made (lms-api `REPORTS_HIDE_MARK_SOURCE`, decision TC-7): hidden is not
  zero, so the Panel shows "—".
- **Summary** `{ tenant, entity, entities, generatedAt, learners, batches, centresActive, trainersActive, attendance:
  { sessionsScheduled, recordsMarked, attended, attendancePercent }, outcomes, byCentre, byTrack, byBatch }`. The
  LMS leaves `learners`, `batches`, `outcomes` and the `by*` rows open-ended, so they are passed through with their
  keys camelCased.

Mapping is tolerant: a missing LMS field becomes `null` (a count `0`, except the attendance mark sources above, which
stay `null`; a list `[]`), and unknown LMS fields are
ignored, so additive LMS changes never break a screen. The MT-66 reads (batch and trainer detail, ToT, progress,
learners, assessment results, certificates) are strictly null-preserving: every count, percentage and date the LMS
leaves out stays `null`, never `0` (DTOs in `lms-reads.openapi.ts`).

## Errors

| Panel answer | `error.code` | When |
| --- | --- | --- |
| 404 | `LMS_READS_DISABLED` | `LMS_READS_ENABLED` is off |
| 503 | `LMS_NOT_CONFIGURED` | on, but base URL or key missing (startup also refuses this) |
| 503 | `LMS_TIMEOUT` | no answer within `LMS_READS_TIMEOUT_MS` |
| 503 | `LMS_UNREACHABLE` | DNS / connection failure |
| 503 | `LMS_UNAVAILABLE` | LMS 5xx (`retryAfterSeconds` detail when the LMS sent Retry-After) |
| 503 | `LMS_RATE_LIMITED` | LMS 429 (with `retryAfterSeconds`) |
| 503 | `LMS_KEY_REJECTED` | LMS 401 / 403 (key missing, revoked, expired, tenant inactive) |
| 503 | `LMS_SCOPE_MISSING` | LMS 403 with `details[{field: "scope", code: "missing_scope"}]`: the key lacks the read's scope, named in the message and in `details` (`field: "scope"`) |
| 503 | `LMS_BAD_ANSWER` | the LMS answer is not JSON |
| 404 | `LMS_NOT_FOUND` | LMS 404 (multi-tenant switch off on the LMS, unknown `entityCode`, route not deployed) |
| 422 | `LMS_QUERY_REJECTED` | LMS 400 / 422 |
| 422 | `VALIDATION_ERROR` | the Panel query is invalid (checked before any LMS call) |

`error.details` carries `lmsCode`, `lmsRequestId` (quote it to the LMS team) and the LMS field codes.

## Client behaviour (`tenant-read-client.ts`)

- One timeout per call, no retry loop (a screen waits on it); errors are never cached.
- Cache per path + query (keys sorted). Concurrent identical reads share one call.
- ETag / If-None-Match: when the LMS sends an `ETag`, a stale entry is revalidated and a `304` renews it. The tenant
  API answers `Cache-Control: no-store` without an ETag today, so only the TTL applies until the LMS adds ETags.
  The short server-side TTL is the Panel's own choice for screen load; set `LMS_READS_CACHE_SECONDS=0` to disable it.

## Relation to the student sync (`src/modules/lms-sync`)

- Same configuration: `LMS_EXTERNAL_BASE_URL` and `LMS_TENANT_API_KEY` are the sync's variables; this module adds only
  `LMS_READS_ENABLED`, `LMS_READS_TIMEOUT_MS` and `LMS_READS_CACHE_SECONDS`. The startup check refuses
  `LMS_SYNC_ENABLED` or `LMS_READS_ENABLED` without both (the sync also needs `LMS_TENANT_CODE`). None of these values is
  preset: all are entered by hand when the Amrut tenant and its LMS link are set up.
- Separate small client: the sync's `lms-client.ts` is for writes (typed student methods, retries with backoff);
  a screen read must fail fast and wants a cache. The read client reuses the sync's `tenantBaseUrl()` and
  `parseRetryAfter()` (exported from the lms-sync module index).

## Tests

- Unit: `tests/unit/lms-reads/*` (client: caching, ETag, timeouts, error mapping, key never leaked; mappers; service).
- Route: `tests/integration/lms-reads/lms-reads.routes.test.ts` with the LMS faked in process
  (`tests/helpers/fake-lms-reads.ts`), on the isolated test database from `.env.test`.
