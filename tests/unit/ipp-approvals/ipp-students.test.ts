import {
  ippSourceRecordId,
  studentFromIpp,
  type IppApprovedRow,
  type IppStudentRefs,
} from '../../../src/modules/ipp-approvals/ipp-students';
import { FIXED_TRACK_LIST } from '../../../src/modules/lms-tracks';
import { buildMasterLookup, type MasterRecords } from '../../../src/modules/masters';
import { buildGeographyLookup } from '../../../src/modules/students/import/geography';

/* A final-approved IPP application as a students row (ipp-students.ts): the form's answers, matched as an import's are. */
const MASTERS = {
  region: [{ id: 'r-pun', code: 'PUN', name: 'Pune' }],
  caste: [{ id: 'c-1', code: 'C12', name: 'ब्राह्मण', nameEn: 'Brahmin' }],
  education: [{ id: 'e-1', code: 'GRAD', name: 'Graduate' }],
} as unknown as MasterRecords;
const refs: IppStudentRefs = {
  masters: buildMasterLookup(MASTERS),
  geography: buildGeographyLookup(
    [{ id: 'd-pun', code: 'PUN', name: 'Pune' }],
    [{ id: 't-hav', code: null, name: 'Haveli', districtId: 'd-pun' }],
  ),
  tracks: FIXED_TRACK_LIST,
};
const AT = new Date('2026-12-01T10:00:00.000Z');
const f = (key: string, text: string, step: 1 | 2 = 1) => ({ key, step, label_en: key, label_mr: key, type: 'TEXT', text });
const app = (fields: ReturnType<typeof f>[], over: Partial<IppApprovedRow> = {}): IppApprovedRow => ({
  id: 'a-1',
  registrationId: 'IPP-000007',
  registrationNumber: '1201125956462609',
  name: 'Asha Rani Patil',
  email: 'asha@example.invalid',
  mobile: '+91 98765 00001',
  aadhaarMasked: 'XXXX-XXXX-0073',
  formDistrict: 'Pune',
  category: 'ब्राह्मण',
  technology: 'Web Design & Development',
  submittedAt: '2026-11-26T04:00:00.000Z',
  fields,
  documents: [],
  batchCode: 'IPP-B-0001',
  batchTechnologyName: null,
  ...over,
});

describe('studentFromIpp', () => {
  it('maps every answer and matches district, taluka, region, caste, education and track', () => {
    const s = studentFromIpp(
      app([
        f('first_name', 'Asha'),
        f('last_name', 'Patil'),
        f('father_name', 'Ramesh Patil'),
        f('mother_name', 'Sunita Patil'),
        f('date_of_birth', '2003-04-15'),
        f('current_address', '12 Road'),
        f('permanent_address', '14 Lane'),
        f('landmark', 'Temple'),
        f('pin_code', '411001'),
        f('district_id', 'pune'),
        f('taluka', 'Haveli'),
        f('religion', 'हिंदू'),
        f('caste_id', 'ब्राह्मण'),
        f('gender', 'Female'),
        f('marital_status', 'Unmarried'),
        f('disability_status', 'No'),
        f('region_id', 'Pune', 2),
        f('technology', 'Web Design & Development', 2),
        f('education_id', 'graduate', 2),
        f('qualification_completed_on', '2024-06-01', 2),
        f('grading_type', 'Percentage', 2),
        f('score', '72.5%', 2),
      ]),
      refs,
      AT,
    );
    expect(s).toMatchObject({
      sourceRecordId: 'IPP:IPP-000007',
      firstName: 'Asha',
      lastName: 'Patil',
      dateOfBirth: '2003-04-15',
      currentAddress: '12 Road',
      permanentAddress: '14 Lane',
      pinCode: '411001',
      districtId: 'd-pun',
      districtName: 'Pune',
      talukaId: 't-hav',
      talukaName: 'Haveli',
      division: 'Pune',
      regionId: 'r-pun',
      centreCode: 'PUN',
      caste: 'ब्राह्मण',
      casteId: 'c-1',
      educationQualification: 'Graduate',
      educationId: 'e-1',
      trackSourceValue: 'Web Design & Development',
      trackCode: 'T03',
      disabilityStatus: false,
      gradingType: 'PERCENTAGE',
      score: '72.50',
      qualificationCompletedOn: '2024-06-01',
      /* The application's own mobile (no answer on the form), as its 10 digits. */
      mobile: '9876500001',
      aadhaarLast4: '0073',
      status: 'RECEIVED',
      source: 'IPP',
      externalStatus: 'APPROVED',
      approvedAt: AT,
      sourceUpdatedAt: AT,
      evidenceRef: 'IPP:IPP-000007',
      sourceExtra: { ippRegistrationId: 'IPP-000007', ippRegistrationNumber: '1201125956462609', ippBatch: 'IPP-B-0001' },
    });
    expect(s.sourceChecksum).toMatch(/^[0-9a-f]{64}$/);
  });

  it('falls back on the application, keeps unmatched values as text, and drops what a column would refuse', () => {
    const s = studentFromIpp(
      app(
        [
          f('pin_code', '011001'),
          f('date_of_birth', '2003-02-30'),
          f('score', '172'),
          f('grading_type', 'Grade'),
          f('region_id', 'Atlantis', 2),
          f('education_id', 'Unknown degree', 2),
          f('caste_id', ''),
          f('landmark', '   '),
        ],
        { technology: null, batchTechnologyName: 'Cyber Security', category: 'Open', registrationNumber: null, batchCode: null },
      ),
      refs,
      AT,
    );
    expect(s).toMatchObject({
      /* Name split from the application's name. */
      firstName: 'Asha',
      lastName: 'Patil',
      fatherName: '',
      motherName: '',
      email: 'asha@example.invalid',
      pinCode: null,
      dateOfBirth: null,
      score: null,
      gradingType: null,
      landmark: null,
      division: 'Atlantis',
      regionId: null,
      centreCode: null,
      educationQualification: 'Unknown degree',
      educationId: null,
      caste: 'Open',
      casteId: null,
      trackSourceValue: 'Cyber Security',
      trackCode: 'T07',
      sourceExtra: { ippRegistrationId: 'IPP-000007' },
    });
  });

  it('flags only the documents IPP holds a file of, never videos', () => {
    const doc = (code: string, kind: 'DOCUMENT' | 'VIDEO', file: boolean) => ({
      code,
      name: code,
      name_mr: null,
      required: false,
      kind,
      file: file ? { name: `${code}.pdf`, mime: 'application/pdf', size: 1, uploaded_at: '2026-11-20T09:00:00.000Z' } : null,
      verified: false,
      verified_at: null,
      verified_by: null,
    });
    const s = studentFromIpp(
      app([], { documents: [doc('PHOTO', 'DOCUMENT', true), doc('PAN_CARD', 'DOCUMENT', false), doc('APPLICANT_VIDEO', 'VIDEO', true)] }),
      refs,
      AT,
    );
    expect(s.documents).toEqual({ PHOTO: { supplied: true, barcode: null } });
  });

  it('keeps every text within its column', () => {
    const long = 'x'.repeat(600);
    const s = studentFromIpp(app([f('first_name', long), f('current_address', long), f('landmark', long), f('religion', long)]), refs, AT);
    expect([s.firstName.length, s.currentAddress.length, s.landmark?.length, s.religion.length]).toEqual([100, 500, 150, 60]);
    expect(ippSourceRecordId('R'.repeat(100))).toHaveLength(64);
  });
});
