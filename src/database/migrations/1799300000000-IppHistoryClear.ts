import type { MigrationInterface, QueryRunner } from 'typeorm';

/*
 * IPP's Auditor may clear the approval history of a form that a Divisional Officer sent back (docs/ipp-approvals.md,
 * "Messages of IPP": CLEAR_HISTORY). Internal: no API of Sarthi reads any of this.
 *
 * - ipp_history_clears: one row per clear (the application, the id of IPP's message, when). Append-only (trigger).
 * - ipp_approval_events: "clearedAt" and "historyClearId", both set or both empty. The history stays append-only: every
 *   DELETE is refused, and every UPDATE but the one that marks a row cleared (both columns from empty to a value, every
 *   other column as it was). A cleared row never changes again.
 * - ipp_applications."reached": 0 = has reached no officer since its history was cleared; only with the IPP Auditor.
 *   Nobody in Sarthi sees such a form until IPP sends it to the Divisional Officer again (RESUBMIT: reached 1).
 */
const RANK_OF_STAGE = (auditor: number) =>
  `CASE "stage" WHEN 'AUDITOR' THEN ${auditor} WHEN 'DIVISION' THEN 1 WHEN 'COEP' THEN 2 WHEN 'APPROVED' THEN 4 ELSE 3 END`;
const REACHED = (lowest: number) => `
  "reached" BETWEEN ${lowest} AND 4
  AND "reached" >= ${RANK_OF_STAGE(lowest)}
  AND ("reached" = 4) = ("stage" = 'APPROVED')`;

export class IppHistoryClear1799300000000 implements MigrationInterface {
  name = 'IppHistoryClear1799300000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`
      CREATE TABLE "ipp_history_clears" (
        "id"            uuid        NOT NULL DEFAULT gen_random_uuid(),
        "applicationId" uuid        NOT NULL,
        "messageId"     uuid        NOT NULL,
        "at"            timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "PK_ipp_history_clears" PRIMARY KEY ("id"),
        CONSTRAINT "FK_ipp_history_clears_application" FOREIGN KEY ("applicationId") REFERENCES "ipp_applications"("id") ON DELETE RESTRICT,
        CONSTRAINT "UQ_ipp_history_clears_message" UNIQUE ("messageId", "applicationId")
      )`);
    await q.query(`CREATE INDEX "IDX_ipp_history_clears_application" ON "ipp_history_clears" ("applicationId", "at")`);
    await q.query(`
      CREATE OR REPLACE FUNCTION "ipp_history_clears_immutable"() RETURNS trigger AS $$
      BEGIN
        RAISE EXCEPTION 'ipp_history_clears is append-only';
      END;
      $$ LANGUAGE plpgsql`);
    await q.query(
      `CREATE TRIGGER "TRG_ipp_history_clears_immutable" BEFORE UPDATE OR DELETE ON "ipp_history_clears" FOR EACH ROW EXECUTE FUNCTION "ipp_history_clears_immutable"()`,
    );

    await q.query(`
      ALTER TABLE "ipp_approval_events"
        ADD COLUMN "clearedAt" timestamptz NULL,
        ADD COLUMN "historyClearId" uuid NULL,
        ADD CONSTRAINT "FK_ipp_approval_events_history_clear" FOREIGN KEY ("historyClearId") REFERENCES "ipp_history_clears"("id") ON DELETE RESTRICT,
        ADD CONSTRAINT "CHK_ipp_approval_events_cleared" CHECK (("clearedAt" IS NULL) = ("historyClearId" IS NULL))`);
    await q.query(
      `CREATE INDEX "IDX_ipp_approval_events_history_clear" ON "ipp_approval_events" ("historyClearId") WHERE "historyClearId" IS NOT NULL`,
    );
    /* The trigger stays; its function lets one UPDATE through: marking a row cleared, once, and nothing else. */
    await q.query(`
      CREATE OR REPLACE FUNCTION "ipp_approval_events_immutable"() RETURNS trigger AS $$
      BEGIN
        IF TG_OP = 'UPDATE'
           AND OLD."clearedAt" IS NULL AND OLD."historyClearId" IS NULL
           AND NEW."clearedAt" IS NOT NULL AND NEW."historyClearId" IS NOT NULL
           AND (to_jsonb(NEW) - 'clearedAt' - 'historyClearId') = (to_jsonb(OLD) - 'clearedAt' - 'historyClearId') THEN
          RETURN NEW;
        END IF;
        RAISE EXCEPTION 'ipp_approval_events is append-only';
      END;
      $$ LANGUAGE plpgsql`);

    await q.query(`ALTER TABLE "ipp_applications" DROP CONSTRAINT "CHK_ipp_applications_reached"`);
    await q.query(`ALTER TABLE "ipp_applications" ADD CONSTRAINT "CHK_ipp_applications_reached" CHECK (${REACHED(0)})`);
  }

  /*
   * Back to the schema before: the clears are forgotten (the cleared events show again in the history), and a form whose
   * history was cleared is with the Auditor again as after any rejection (reached 1).
   */
  public async down(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "ipp_applications" DROP CONSTRAINT "CHK_ipp_applications_reached"`);
    await q.query(`UPDATE "ipp_applications" SET "reached" = 1 WHERE "reached" = 0`);
    await q.query(`ALTER TABLE "ipp_applications" ADD CONSTRAINT "CHK_ipp_applications_reached" CHECK (${REACHED(1)})`);

    await q.query(`
      CREATE OR REPLACE FUNCTION "ipp_approval_events_immutable"() RETURNS trigger AS $$
      BEGIN
        RAISE EXCEPTION 'ipp_approval_events is append-only';
      END;
      $$ LANGUAGE plpgsql`);
    await q.query(`DROP INDEX "IDX_ipp_approval_events_history_clear"`);
    await q.query(`
      ALTER TABLE "ipp_approval_events"
        DROP CONSTRAINT "CHK_ipp_approval_events_cleared",
        DROP CONSTRAINT "FK_ipp_approval_events_history_clear",
        DROP COLUMN "historyClearId",
        DROP COLUMN "clearedAt"`);

    await q.query(`DROP TABLE "ipp_history_clears"`);
    await q.query(`DROP FUNCTION "ipp_history_clears_immutable"()`);
  }
}
