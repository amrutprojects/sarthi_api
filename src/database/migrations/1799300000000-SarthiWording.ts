import type { MigrationInterface, QueryRunner } from 'typeorm';

/*
 * The programme is Sarthi: the content seeded under its earlier name ("AMRUT Kalash", अमृत कलश) says Sarthi from now on,
 * as the seeds already do (src/database/seeds). Older migrations seeded the FAQ, Eligibility, Apply and Live dashboard
 * texts and the Modules page title; the seeds the rest. Only the old name changes, inside each text: a text an editor
 * wrote without it is left as it is, and running the migration again changes nothing.
 *
 * "AMRUT" alone stays: it is the code of the organisation card on the Contact page and of other records, not the name
 * of the programme. down() restores nothing: the old name is not wanted back.
 */
const NAMES: readonly [from: string, to: string][] = [
  ['AMRUT-KALASH', 'SARTHI'],
  ['AMRUT KALASH', 'SARTHI'],
  ['AMRUT Kalash', 'Sarthi'],
  ['Amrut Kalash', 'Sarthi'],
  ['अमृत कलश', 'सारथी'],
];

/* The texts that held the old name, table → columns (jsonb ones are bilingual { mr, en } objects or lists of them). */
const TEXTS: Readonly<Record<string, readonly string[]>> = {
  advisory_section: ['headingMr', 'headingEn', 'subtitleMr', 'subtitleEn'],
  amrut_schemes: ['titleMr', 'titleEn', 'descriptionMr', 'descriptionEn'],
  apply_page_items: ['valueMr', 'valueEn'],
  brand_bar_settings: ['title'],
  ecosystem_programmes: ['nameMr', 'nameEn', 'descriptionMr', 'descriptionEn'],
  eligibility_page_settings: ['pageSubtitleMr', 'pageSubtitleEn'],
  faqs: ['questionMr', 'questionEn', 'answerMr', 'answerEn'],
  footer_links: ['labelMr', 'labelEn'],
  footer_sections: ['headingMr', 'headingEn'],
  home_hero_slides: ['titleMr', 'titleEn', 'subtitleMr', 'subtitleEn'],
  live_dashboard_settings: ['subtitleMr', 'subtitleEn'],
  lms_form_fields: ['label'],
  programme_highlight: ['headingMr', 'headingEn'],
  programme_module_settings: ['pageTitleMr', 'pageTitleEn'],
  programme_page_settings: ['certification'],
};

export class SarthiWording1799300000000 implements MigrationInterface {
  name = 'SarthiWording1799300000000';

  public async up(q: QueryRunner): Promise<void> {
    for (const [table, wanted] of Object.entries(TEXTS)) {
      /* Only the columns this database has (a column may be absent on an older shape of a table). */
      const present: { column_name: string; data_type: string }[] = await q.query(
        `SELECT column_name, data_type FROM information_schema.columns
          WHERE table_schema = current_schema() AND table_name = $1 AND column_name = ANY($2::text[])`,
        [table, wanted],
      );
      for (const { column_name: column, data_type: type } of present) {
        const col = `"${column}"`;
        const asText = type === 'jsonb' ? `${col}::text` : col;
        const replaced = NAMES.reduce((sql, [from, to]) => `replace(${sql}, '${from}', '${to}')`, asText);
        const value = type === 'jsonb' ? `(${replaced})::jsonb` : replaced;
        const hasOldName = NAMES.map(([from]) => `strpos(${asText}, '${from}') > 0`).join(' OR ');
        await q.query(`UPDATE "${table}" SET ${col} = ${value} WHERE ${hasOldName}`);
      }
    }
    /* The defaults of a new Modules page (migration 1793400000000). */
    await q.query(`
      ALTER TABLE "programme_module_settings"
        ALTER COLUMN "pageTitleMr" SET DEFAULT 'मॉड्यूल्स — सारथी',
        ALTER COLUMN "pageTitleEn" SET DEFAULT 'Modules — SARTHI'`);
  }

  public async down(q: QueryRunner): Promise<void> {
    /* The texts keep the name Sarthi; only the defaults go back. */
    await q.query(`
      ALTER TABLE "programme_module_settings"
        ALTER COLUMN "pageTitleMr" SET DEFAULT 'मॉड्यूल्स — अमृत कलश',
        ALTER COLUMN "pageTitleEn" SET DEFAULT 'Modules — AMRUT KALASH'`);
  }
}
