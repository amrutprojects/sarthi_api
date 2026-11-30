import { Router } from 'express';
/* Composition root: the only place that mounts module routers (routers are not part of a module's public API). */
import { healthRouter } from './modules/health/health.routes';
import { auditLogRouter } from './modules/audit/audit-log.routes';
import { authRouter } from './modules/auth/auth.routes';
import { permissionRouter } from './modules/roles-permissions/permissions/permission.routes';
import { importRouter } from './modules/students/import/import.routes';
import { studentRouter } from './modules/students/register/student.routes';
import { registrationRouter } from './modules/students/registration/registration.routes';
import { edpRouter } from './modules/students/edp/edp.routes';
import { menuVisibilityRouter } from './modules/roles-permissions/menu-visibility/menu-visibility.routes';
import { roleRouter } from './modules/roles-permissions/roles/role.routes';
import { userRouter } from './modules/users/user.routes';
import { MASTERS } from './modules/masters';
import { masterRouter } from './modules/masters/master.routes';
import { lmsAccessRouter, lmsIntegrationRouter } from './modules/lms-access/lms-access.routes';
import { lmsReferenceRouter } from './modules/lms-access/lms-reference.routes';
import { lmsSyncRouter } from './modules/lms-sync/lms-sync.routes';
import { lmsReadsRouter } from './modules/lms-reads/lms-reads.routes';
import { attendanceReportsRouter } from './modules/attendance-reports/attendance-reports.routes';
import { ippApprovalsRouter } from './modules/ipp-approvals/ipp-approvals.routes';
import {
  cmsRouter,
  publicContactRouter,
  publicFooterRouter,
  publicGeographyRouter,
  publicModulesRouter,
  publicHighlightRouter,
  publicProgrammeRouter,
  publicFaqRouter,
  publicEligibilityRouter,
  publicApplyRouter,
  publicHeroRouter,
  publicBoardRouter,
  publicAdvisoryRouter,
  publicEcosystemRouter,
  publicSchemesRouter,
  publicAboutRouter,
  publicImpactRouter,
  publicAnnouncementsRouter,
  publicTopBarRouter,
  publicBrandBarRouter,
  publicNavMenuRouter,
  publicQuickActionsRouter,
  publicPageBannersRouter,
  publicLiveDashboardRouter,
} from './cms';
import { lmsRouter } from './lms';
import { lmsReadsService } from './modules/lms-reads';
import { trackListService } from './modules/lms-tracks';
import { apiKeyRouter } from './modules/api-keys/api-key.routes';
import { lmsIntegrationStudentRouter, lmsReviewRouter } from './modules/students/lms-integration/lms-integration.routes';
import { dependencyRouter } from './shared/dependencies/dependency.routes';

/* The track list follows the LMS through the lms-reads client (only while DYNAMIC_MODULES_ENABLED is on). */
trackListService.connect({ version: () => lmsReadsService.cacheVersion(), read: () => lmsReadsService.allTracks() });

/* All routes are mounted under /api/v1 by app.ts. New modules register their router here. */
export const apiRouter = Router();

apiRouter.use('/health', healthRouter);
apiRouter.use('/auth', authRouter);
apiRouter.use('/users', userRouter);
apiRouter.use('/roles', roleRouter);
apiRouter.use('/menu-visibility', menuVisibilityRouter);
apiRouter.use('/imports', importRouter);
apiRouter.use('/students', studentRouter);
apiRouter.use('/student-registrations', registrationRouter);
apiRouter.use('/permissions', permissionRouter);
apiRouter.use('/audit-logs', auditLogRouter);
apiRouter.use('/lms-access', lmsAccessRouter);
/* M1 Amrut → LMS student sync (sync flags, Push to LMS, Retry). */
apiRouter.use('/lms-sync', lmsSyncRouter);
/* M1: Amrut-issued API keys, the LMS student endpoints (X-Api-Key, no session) and their review queue. */
apiRouter.use('/api-keys', apiKeyRouter);
apiRouter.use('/lms-integration', lmsIntegrationStudentRouter);
apiRouter.use('/lms-integration-reviews', lmsReviewRouter);
/* M1: LMS data read live from the LMS tenant API, behind LMS_READS_ENABLED (src/modules/lms-reads). */
apiRouter.use('/lms-reads', lmsReadsRouter);
/* M3: attendance reports by division, district, centre and batch, read from the LMS (src/modules/attendance-reports). */
apiRouter.use('/attendance-reports', attendanceReportsRouter);
/* Approval of the student forms of IPP (src/modules/ipp-approvals). */
apiRouter.use('/ipp-approvals', ippApprovalsRouter);
for (const d of Object.values(MASTERS)) apiRouter.use(`/${d.path}`, masterRouter(d));
/* What still uses a record, asked before a delete (src/shared/dependencies); every delete checks it again itself. */
apiRouter.use('/dependencies', dependencyRouter);

/* CMS content, geography masters and the Masters group. Every route under /cms requires a session (see src/cms/index.ts). */
apiRouter.use('/cms', cmsRouter);

/* LMS Admin masters. Every route under /lms requires a session (see src/lms/index.ts). */
apiRouter.use('/lms', lmsRouter);

/* Read-only content for the public website. Unauthenticated by design — see the route files. */
apiRouter.use('/public/geography', publicGeographyRouter);
apiRouter.use('/public/contact', publicContactRouter);
apiRouter.use('/public/footer', publicFooterRouter);
apiRouter.use('/public/modules', publicModulesRouter);
apiRouter.use('/public/highlight', publicHighlightRouter);
apiRouter.use('/public/programme', publicProgrammeRouter);
apiRouter.use('/public/faqs', publicFaqRouter);
apiRouter.use('/public/eligibility', publicEligibilityRouter);
apiRouter.use('/public/apply', publicApplyRouter);

/*
 * Service-to-service calls, mounted at /integration/v1 by app.ts (not under /api/v1): no session, each router
 * authenticates its caller by request signature.
 */
export const integrationRouter = Router();
/* Calls of IPP, at /integration/v1/ipp: mounted by app.ts on its own, with its own body limit. */
export { ippIntegrationRouter } from './modules/ipp-approvals/ipp-integration.routes';
integrationRouter.use('/lms', lmsIntegrationRouter);
integrationRouter.use('/reference', lmsReferenceRouter);
apiRouter.use('/public/hero', publicHeroRouter);
apiRouter.use('/public/board-members', publicBoardRouter);
apiRouter.use('/public/advisory-committee', publicAdvisoryRouter);
apiRouter.use('/public/ecosystem', publicEcosystemRouter);
apiRouter.use('/public/schemes', publicSchemesRouter);
apiRouter.use('/public/about', publicAboutRouter);
apiRouter.use('/public/impact', publicImpactRouter);
apiRouter.use('/public/announcements', publicAnnouncementsRouter);
apiRouter.use('/public/top-bar', publicTopBarRouter);
apiRouter.use('/public/brand-bar', publicBrandBarRouter);
apiRouter.use('/public/nav-menu', publicNavMenuRouter);
apiRouter.use('/public/quick-actions', publicQuickActionsRouter);
apiRouter.use('/public/page-banners', publicPageBannersRouter);
apiRouter.use('/public/live-dashboard', publicLiveDashboardRouter);

/* ENTREPRENEURSHIP DEVELOPMENT PROGRAM portal (edp.sumago.ai) and its tracking panel; own tokens, see the route file. */
apiRouter.use('/edp', edpRouter);
