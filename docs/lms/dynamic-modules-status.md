# Dynamic modules: done / not done / next step

Wave 9, Amrut part (25 Nov 2026). Switch `DYNAMIC_MODULES_ENABLED`, off by default; how it works: [lms-masters.md](lms-masters.md).

**Done**
- API: the Course, Module and Track Variant masters refuse every write (`409 LMS_CURRICULUM_READ_ONLY`); reads and tables kept.
- API: track list from the LMS (`src/modules/lms-tracks`) for import, registration, EDP portal, centre allotment, templates,
  filters and reports, with the built-in list as the fallback; migration `1798900000000-LmsTrackCodes`.
- API: `/lms-reads/courses`, `/lms-reads/courses/:courseCode/curriculum`, `/student-registrations/tracks`, `/auth/me` `features`.
- Panel: the three menus hidden, "LMS Curriculum" list and page, registration tracks from the API (d873b7b, 749417d).
- Run on port 5001 against a fake LMS: refusals, reads, curriculum, track lists. The student sync is unchanged, its suites pass.

**Tests (27 Nov 2026)**
- `npm test` green: the reds that were also on `main` (rate limits and other `??=` test defaults that `.env.test` overrode, stale
  test expectations, supertest calling another program's port) are fixed in the test setup; no app code changed.

**Not done / not tested**
- The panel screens in a signed-in browser (component tests only); the real lms-api (its answers are faked).

**Next step**
- lms-api: a light `GET /tenant/v1/courses` with titles (the catalogue also sends batches and trainers), an `entity_code` filter on the
  curriculum read, `training[].kind`, a new track accepted by intake (`technology_track_map`), `catalogue.read` on Amrut's key.
- Then one run with both real APIs and the switch on.
