import crypto from 'crypto';
import type { EntityManager } from 'typeorm';
import { triggerLmsSync } from '../lms-sync';
import { TRACK_CODE_MAX, trackListService, type TrackList } from '../lms-tracks';
import { mastersService, type MasterLookup } from '../masters';
import {
  allocateRegistrationNumber,
  loadGeographyLookup,
  REGISTRATION_NUMBER_LOCK,
  REGISTRATION_NUMBER_RE,
  Student,
  STUDENT_SOURCE,
  STUDENT_STATUS,
  type GeographyLookup,
} from '../students';
import type { SnapshotDocument, SnapshotField } from './ipp-approvals.entity';

/*
 * From the final approval to the LMS (docs/ipp-approvals.md, "To the LMS"). When an application reaches APPROVED (the
 * Head Officer's approval, or the Super Admin's while Head Office approval is off), the same transaction adds it to the
 * student register as an eligible student: status RECEIVED, source IPP. The LMS sync (src/modules/lms-sync) then sends it
 * with the existing LMS student API (POST /tenant/v1/students), exactly as it sends imported and registered students:
 * that API, its record and its answers stay as they are. Only approvals made from now on do this; applications approved
 * before stay as they were.
 */

/* An application and its batch, as the register needs them. */
export interface IppApprovedRow {
  id: string;
  registrationId: string;
  registrationNumber: string | null;
  name: string;
  email: string;
  mobile: string;
  aadhaarMasked: string | null;
  formDistrict: string | null;
  category: string | null;
  technology: string | null;
  submittedAt: Date | string;
  fields: SnapshotField[] | null;
  documents: SnapshotDocument[] | null;
  batchCode: string | null;
  batchTechnologyName: string | null;
}

/* The masters the form's values are matched against (as the import matches its rows). */
export interface IppStudentRefs {
  masters: MasterLookup;
  geography: GeographyLookup;
  tracks: TrackList;
}

/* The students row of an application, without its code and registration number (given by the database). */
export type IppStudentValues = Omit<Partial<Student>, 'code' | 'registrationNumber'> &
  Pick<Student, 'firstName' | 'lastName' | 'fatherName' | 'motherName' | 'currentAddress' | 'religion' | 'caste'>;

/* students.sourceRecordId of an application: one student per IPP application, whatever happens to it later. */
export const ippSourceRecordId = (registrationId: string): string => `IPP:${registrationId}`.slice(0, 64);

const text = (v: unknown): string => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '');
/* The value cut to the column's length; null when empty. */
const upTo = (v: string, max: number): string | null => (v ? v.slice(0, max) : null);
const digits = (v: string): string => v.replace(/\D+/g, '');
/* An Indian mobile number as its 10 digits ("+91 98765 00001", "098765 00001" → "9876500001"); other numbers as their digits. */
const mobileOf = (v: string): string => {
  const d = digits(v);
  if (d.length === 12 && d.startsWith('91')) return d.slice(2);
  if (d.length === 11 && d.startsWith('0')) return d.slice(1);
  return d;
};
const isoDate = (v: string): string | null => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return null;
  const d = new Date(`${v}T00:00:00Z`);
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== v ? null : v;
};
const yesNo = (v: string): boolean | null => (/^(yes|y|true|होय)$/i.test(v) ? true : /^(no|n|false|नाही)$/i.test(v) ? false : null);
const gradingTypeOf = (v: string): string | null => (/^percent/i.test(v) ? 'PERCENTAGE' : /^cgpa$/i.test(v) ? 'CGPA' : null);
/* "72.5%" → "72.50"; numeric(5,2) between 0 and 100 (CHK_students_score), else none. */
const scoreOf = (v: string): string | null => {
  const n = Number.parseFloat(v.replace(/[^0-9.]+/g, ''));
  return Number.isFinite(n) && n >= 0 && n <= 100 ? n.toFixed(2) : null;
};

/* The form's answers by field key (IPP's form as Sarthi received it). */
function answers(fields: SnapshotField[] | null): (key: string) => string {
  const byKey = new Map((fields ?? []).map((f) => [f.key, text(f.text)]));
  return (key) => byKey.get(key) ?? '';
}

/* The students row of a final-approved application. */
export function studentFromIpp(app: IppApprovedRow, refs: IppStudentRefs, approvedAt: Date): IppStudentValues {
  const get = answers(app.fields);
  const nameParts = text(app.name).split(' ').filter(Boolean);

  const districtValue = get('district_id') || text(app.formDistrict);
  const district = districtValue ? refs.geography.district(districtValue) : null;
  const talukaValue = get('taluka');
  const taluka = talukaValue ? refs.geography.taluka(district?.id ?? null, talukaValue) : null;
  /* The region chosen on the form is the course centre (its code, as an import's course_centre) and the division. */
  const regionValue = get('region_id');
  const region = regionValue ? refs.masters.find('region', regionValue) : null;
  const casteValue = get('caste_id') || text(app.category);
  const caste = casteValue ? refs.masters.find('caste', casteValue) : null;
  const educationValue = get('education_id');
  const education = educationValue ? refs.masters.find('education', educationValue) : null;
  const technology = get('technology') || text(app.technology) || text(app.batchTechnologyName);
  const trackCode = technology ? refs.tracks.match(technology) : null;
  const aadhaarDigits = digits(app.aadhaarMasked ?? '');

  /* The documents IPP holds a file of, as the register's flags (the files stay in IPP). */
  const documents: Student['documents'] = {};
  for (const d of app.documents ?? []) if (d.kind === 'DOCUMENT' && d.file && d.code) documents[d.code] = { supplied: true, barcode: null };

  const sourceExtra: Record<string, string> = { ippRegistrationId: app.registrationId };
  if (app.registrationNumber) sourceExtra.ippRegistrationNumber = app.registrationNumber;
  if (app.batchCode) sourceExtra.ippBatch = app.batchCode;

  return {
    sourceRecordId: ippSourceRecordId(app.registrationId),
    sourceChecksum: crypto
      .createHash('sha256')
      .update(JSON.stringify({ fields: app.fields ?? [], documents: app.documents ?? [] }))
      .digest('hex'),
    firstName: (get('first_name') || nameParts[0] || '').slice(0, 100),
    lastName: (get('last_name') || (nameParts.length > 1 ? nameParts[nameParts.length - 1] : '')).slice(0, 100),
    fatherName: get('father_name').slice(0, 150),
    motherName: get('mother_name').slice(0, 150),
    email: upTo(get('email') || text(app.email), 254),
    dateOfBirth: isoDate(get('date_of_birth')),
    currentAddress: (get('current_address') || get('permanent_address')).slice(0, 500),
    permanentAddress: upTo(get('permanent_address'), 500),
    landmark: upTo(get('landmark'), 150),
    pinCode: /^[1-9][0-9]{5}$/.test(get('pin_code')) ? get('pin_code') : null,
    districtId: district?.id ?? null,
    districtName: upTo(district?.name ?? districtValue, 100),
    talukaId: taluka?.id ?? null,
    talukaName: upTo(taluka?.name ?? talukaValue, 100),
    division: upTo(region?.name ?? regionValue, 100),
    regionId: region?.id ?? null,
    centreCode: region?.code && region.code.length <= 10 ? region.code : null,
    aadhaarLast4: aadhaarDigits.length >= 4 ? aadhaarDigits.slice(-4) : null,
    mobile: upTo(mobileOf(get('mobile_number') || text(app.mobile)), 16),
    alternateMobile: upTo(mobileOf(get('alternate_mobile_number')), 16),
    alternateEmail: upTo(get('alternate_email'), 254),
    religion: get('religion').slice(0, 60),
    caste: (caste?.name ?? casteValue).slice(0, 80),
    casteId: caste?.id ?? null,
    gender: upTo(get('gender'), 20),
    maritalStatus: upTo(get('marital_status'), 20),
    disabilityStatus: yesNo(get('disability_status')),
    trackSourceValue: technology.slice(0, 120),
    trackCode: trackCode && trackCode.length <= TRACK_CODE_MAX ? trackCode : null,
    educationQualification: (education?.name ?? (educationValue || get('qualification_name'))).slice(0, 150),
    educationId: education?.id ?? null,
    qualificationName: upTo(get('qualification_name'), 150),
    qualificationStream: upTo(get('qualification_stream'), 150),
    qualificationBoard: upTo(get('qualification_board'), 200),
    qualificationCompletedOn: isoDate(get('qualification_completed_on')),
    gradingType: gradingTypeOf(get('grading_type')),
    score: scoreOf(get('score')),
    qualificationClass: upTo(get('qualification_class'), 40),
    /* Approved by Sarthi: eligible for the LMS as an approved import is. */
    status: STUDENT_STATUS.RECEIVED,
    source: STUDENT_SOURCE.IPP,
    externalStatus: 'APPROVED',
    approvedAt,
    evidenceRef: ippSourceRecordId(app.registrationId).slice(0, 120),
    documents,
    sourceSubmittedAt: new Date(app.submittedAt),
    sourceUpdatedAt: approvedAt,
    sourceExtra,
  };
}

const loadRefs = async (): Promise<IppStudentRefs> => {
  const [masters, geography, tracks] = await Promise.all([mastersService.loadLookup(), loadGeographyLookup(), trackListService.load()]);
  return { masters, geography, tracks };
};

/*
 * The student's registration number: the one IPP gave the application when Sarthi has no student with it yet (the same
 * format, MMDDHHmmssSSSfff), else a new one. Under the registration-number lock, held until the transaction ends.
 */
async function registrationNumberFor(m: EntityManager, ippNumber: string | null): Promise<string> {
  await m.query(`SELECT pg_advisory_xact_lock($1)`, [REGISTRATION_NUMBER_LOCK]);
  if (ippNumber && REGISTRATION_NUMBER_RE.test(ippNumber)) {
    const taken = await m.query(`SELECT 1 FROM "students" WHERE "registrationNumber" = $1`, [ippNumber]);
    if (!taken.length) return ippNumber;
  }
  return allocateRegistrationNumber(m);
}

class IppStudentsService {
  constructor(private readonly refs: () => Promise<IppStudentRefs> = loadRefs) {}

  /*
   * The masters, read before the decision's transaction begins (ippApprovalsService). Read inside it they would take
   * more connections from the pool while the transaction holds one: many final approvals at once could then each hold a
   * connection and wait for another, until they time out.
   */
  loadRefs(): Promise<IppStudentRefs> {
    return this.refs();
  }

  /*
   * Adds the given final-approved applications to the student register (in the caller's transaction, which it uses
   * alone: `refs` from loadRefs() before the transaction). An application that already has its student is skipped.
   * Returns how many students were added.
   */
  async addApproved(m: EntityManager, applicationIds: string[], approvedAt: Date, preloaded?: IppStudentRefs): Promise<number> {
    if (!applicationIds.length) return 0;
    const rows: IppApprovedRow[] = await m.query(
      `SELECT a."id", a."registrationId", a."registrationNumber", a."name", a."email", a."mobile", a."aadhaarMasked",
              a."formDistrict", a."category", a."technology", a."submittedAt", a."fields", a."documents",
              b."code" AS "batchCode", b."technologyName" AS "batchTechnologyName"
         FROM "ipp_applications" a LEFT JOIN "ipp_batches" b ON b."id" = a."batchId"
        WHERE a."id" = ANY($1::uuid[]) AND a."stage" = 'APPROVED'
        ORDER BY a."id"`,
      [applicationIds],
    );
    if (!rows.length) return 0;
    const held: { sourceRecordId: string }[] = await m.query(
      `SELECT "sourceRecordId" FROM "students" WHERE "isDelete" = false AND "sourceRecordId" = ANY($1::varchar[])`,
      [rows.map((r) => ippSourceRecordId(r.registrationId))],
    );
    const have = new Set(held.map((h) => h.sourceRecordId));
    const todo = rows.filter((r) => !have.has(ippSourceRecordId(r.registrationId)));
    if (!todo.length) return 0;

    /* Only a caller that read none loads them here (a direct call outside a busy decision). */
    const refs = preloaded ?? (await this.refs());
    const students = m.getRepository(Student);
    for (const app of todo) {
      const [{ n }] = (await m.query(`SELECT nextval('students_code_seq') AS n`)) as { n: string }[];
      await students.insert({
        ...studentFromIpp(app, refs, approvedAt),
        code: 'STU-' + String(n).padStart(6, '0'),
        registrationNumber: await registrationNumberFor(m, app.registrationNumber),
      });
    }
    return todo.length;
  }

  /* After the transaction: one LMS sync cycle now instead of at the next poll (nothing when the sync is off). */
  sendToLms(): void {
    void triggerLmsSync();
  }
}

export const ippStudentsService = new IppStudentsService();
