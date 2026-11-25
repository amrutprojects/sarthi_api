import type { MigrationInterface, QueryRunner } from 'typeorm';

/*
 * Dynamic LMS, wave 9: track codes come from the LMS (src/modules/lms-tracks), not only T01–T12.
 * - students.trackCode: 4 → 20 characters (the LMS's code length).
 * - edp_centre_technologies: an allocation names either a row of technology_tracks (as before) or, for a track that
 *   only the LMS has, the LMS code and its name. technology_tracks stays the Admin Panel's own list, unchanged.
 * No row changes. down() puts the old shape back, and refuses while a student or a centre still has a code the old
 * shape cannot hold, so nothing is lost silently.
 */
export class LmsTrackCodes1798900000000 implements MigrationInterface {
  name = 'LmsTrackCodes1798900000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "students" ALTER COLUMN "trackCode" TYPE varchar(20)`);

    await q.query(`ALTER TABLE "edp_centre_technologies" ADD COLUMN "lmsTrackCode" varchar(20) NULL`);
    await q.query(`ALTER TABLE "edp_centre_technologies" ADD COLUMN "lmsTrackName" varchar(120) NULL`);
    await q.query(`ALTER TABLE "edp_centre_technologies" ALTER COLUMN "technologyTrackId" DROP NOT NULL`);
    await q.query(`
      ALTER TABLE "edp_centre_technologies"
        ADD CONSTRAINT "CHK_edp_centre_technologies_one_track" CHECK (
          ("technologyTrackId" IS NOT NULL AND "lmsTrackCode" IS NULL AND "lmsTrackName" IS NULL)
          OR ("technologyTrackId" IS NULL AND "lmsTrackCode" IS NOT NULL AND "lmsTrackName" IS NOT NULL)
        )`);
    await q.query(
      `ALTER TABLE "edp_centre_technologies" ADD CONSTRAINT "CHK_edp_centre_technologies_lms_code" CHECK ("lmsTrackCode" ~ '^[A-Z0-9-]{2,20}$')`,
    );
    await q.query(
      `CREATE UNIQUE INDEX "UQ_edp_centre_technologies_lms_active" ON "edp_centre_technologies" ("centreId", "lmsTrackCode") WHERE "isDelete" = false AND "lmsTrackCode" IS NOT NULL`,
    );
  }

  public async down(q: QueryRunner): Promise<void> {
    const [inUse]: { students: number; centres: number }[] = await q.query(`
      SELECT (SELECT count(*)::int FROM "students" WHERE length("trackCode") > 4) AS "students",
             (SELECT count(*)::int FROM "edp_centre_technologies" WHERE "technologyTrackId" IS NULL AND "isDelete" = false) AS "centres"`);
    if (inUse.students || inUse.centres)
      throw new Error(
        `Cannot revert LmsTrackCodes: ${inUse.students} student(s) and ${inUse.centres} centre allocation(s) use a track of the LMS. Change them first.`,
      );
    await q.query(`DELETE FROM "edp_centre_technologies" WHERE "technologyTrackId" IS NULL`);
    await q.query(`DROP INDEX "UQ_edp_centre_technologies_lms_active"`);
    await q.query(`ALTER TABLE "edp_centre_technologies" DROP CONSTRAINT "CHK_edp_centre_technologies_lms_code"`);
    await q.query(`ALTER TABLE "edp_centre_technologies" DROP CONSTRAINT "CHK_edp_centre_technologies_one_track"`);
    await q.query(`ALTER TABLE "edp_centre_technologies" ALTER COLUMN "technologyTrackId" SET NOT NULL`);
    await q.query(`ALTER TABLE "edp_centre_technologies" DROP COLUMN "lmsTrackName"`);
    await q.query(`ALTER TABLE "edp_centre_technologies" DROP COLUMN "lmsTrackCode"`);
    await q.query(`ALTER TABLE "students" ALTER COLUMN "trackCode" TYPE varchar(4)`);
  }
}
