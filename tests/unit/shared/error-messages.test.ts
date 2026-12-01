import '../../helpers/unit-env';
import multer from 'multer';
import { z } from 'zod';
import { LMS_READ_MESSAGES } from '../../../src/modules/lms-reads/lms-reads.constants';
import { toAppError } from '../../../src/modules/lms-reads/lms-reads.service';
import { errorFromStatus } from '../../../src/modules/lms-reads/tenant-read-client';
import { uploadErrorMessage } from '../../../src/shared/http/upload-errors';
import { fieldLabel, humaniseField, installPlainErrorMap, reportedIssues, typeErrors } from '../../../src/shared/validation/error-map';
import { uuid } from '../../../src/shared/validation/common.validation';

installPlainErrorMap();

const messageOf = (schema: z.ZodTypeAny, value: unknown) => {
  const r = schema.safeParse(value);
  return r.success ? undefined : r.error.issues[0].message;
};

/* Zod's own wording must never reach a person. */
const TECHNICAL = /Expected|received|Unrecognized|String must|Number must|Invalid (input|uuid|enum|type)|Required$/;

describe('global validation error map', () => {
  it('humanises field names', () => {
    expect(humaniseField('firstName')).toBe('First name');
    expect(humaniseField('seat_count')).toBe('Seat count');
    expect(humaniseField('centreId')).toBe('Centre');
    expect(humaniseField('pinCode')).toBe('PIN code');
    expect(fieldLabel(['items', 2, 'name'])).toBe('Name');
    expect(fieldLabel(['tags', 0])).toBe('Tags (entry 1)');
    expect(fieldLabel([])).toBe('This value');
    expect(fieldLabel(['collectorName', 'en'])).toBe('Collector name (English)');
  });

  it.each([
    [z.object({ name: z.string() }), {}, 'Name is required.'],
    [z.object({ name: z.string().min(1) }), { name: '' }, 'Name is required.'],
    [z.object({ name: z.string().min(3) }), { name: 'ab' }, 'Name must be at least 3 characters.'],
    [z.object({ name: z.string().max(120) }), { name: 'x'.repeat(121) }, 'Name must be at most 120 characters.'],
    [z.object({ seats: z.number().int() }), { seats: 1.5 }, 'Enter a whole number for Seats.'],
    [z.object({ seats: z.number() }), { seats: 'ten' }, 'Enter a number for Seats.'],
    [z.object({ seats: z.number().min(1) }), { seats: 0 }, 'Seats must be at least 1.'],
    [z.object({ seats: z.number().max(9) }), { seats: 10 }, 'Seats must be at most 9.'],
    [z.object({ isActive: z.boolean() }), { isActive: 'yes' }, 'Choose yes or no for Is active.'],
    [z.object({ mode: z.enum(['A', 'B']) }), { mode: 'C' }, 'Choose one of the allowed options for Mode.'],
    [z.object({ email: z.string().email() }), { email: 'x' }, 'Enter a valid email address for Email.'],
    [
      z.object({ centreId: z.string().uuid() }),
      { centreId: 'x' },
      'Centre does not point to a valid record. Reload the page and choose it again.',
    ],
    [z.object({ tags: z.array(z.string()).min(1) }), { tags: [] }, 'Add at least one item to Tags.'],
    [z.object({}).strict(), { extra: 1 }, 'This field is not accepted here: Extra. Remove it and try again.'],
  ])('%#: writes a plain sentence', (schema, value, expected) => {
    const m = messageOf(schema, value);
    expect(m).toBe(expected);
    expect(m).not.toMatch(TECHNICAL);
  });

  it.each([
    [z.object({ mode: z.enum(['A', 'B']) }), {}, 'Mode is required.'],
    [z.object({ mode: z.enum(['A', 'B']) }), { mode: 3 }, 'Mode is not in the right format. Check it and try again.'],
    [z.object({ ok: z.literal(true) }), {}, 'Choose one of the allowed options for Ok.'],
    [z.object({ when: z.string().datetime() }), { when: 'x' }, 'Enter a valid date and time for When.'],
    [z.object({ link: z.string().url() }), { link: 'x' }, 'Enter a valid web link for Link.'],
    [z.object({ n: z.number().positive() }), { n: 0 }, 'N must be more than 0.'],
    [
      z.object({ m: z.partialRecord(z.string().pipe(z.enum(['en'], { error: 'Not a language.' })), z.string()) }),
      { m: { fr: 'x' } },
      'Not a language.',
    ],
  ])('%#: keeps the Zod 3 sentence', (schema, value, expected) => {
    expect(messageOf(schema, value)).toBe(expected);
  });

  it('reports a record key on that key', () => {
    const r = z.object({ m: z.partialRecord(z.string().pipe(z.enum(['en'])), z.string()) }).safeParse({ m: { fr: 'x' } });
    expect(r.success || r.error.issues.map((i) => i.path)).toEqual([['m', 'fr']]);
  });

  it('typeErrors: one message when missing, one for the wrong type, the global map for the rest', () => {
    const s = z.object({ name: z.string(typeErrors({ required: 'Name please', invalid: 'Text please' })).min(3) });
    expect(messageOf(s, {})).toBe('Name please');
    expect(messageOf(s, { name: 5 })).toBe('Text please');
    expect(messageOf(s, { name: 'ab' })).toBe('Name must be at least 3 characters.');
  });

  it('reports only the type error of a value, as Zod 3 did', () => {
    const r = z.object({ name: z.string().min(1, 'Required').max(5) }).safeParse({ name: [] });
    expect(r.success).toBe(false);
    if (r.success) return;
    expect(r.error.issues).toHaveLength(2);
    expect(reportedIssues(r.error.issues).map((i) => i.message)).toEqual(['Enter text for Name.']);
  });

  it('accepts any 8-4-4-4-12 hex id, as Zod 3 uuid() did', () => {
    expect(uuid.safeParse('11111111-1111-1111-1111-111111111111').success).toBe(true);
    expect(uuid.safeParse('not-an-id').success).toBe(false);
  });

  it('keeps a message written on the schema', () => {
    expect(messageOf(z.object({ name: z.string().min(1, 'Enter the centre name.') }), { name: '' })).toBe('Enter the centre name.');
  });
});

describe('upload refusals', () => {
  it.each([
    'LIMIT_PART_COUNT',
    'LIMIT_FILE_SIZE',
    'LIMIT_FILE_COUNT',
    'LIMIT_FIELD_KEY',
    'LIMIT_FIELD_VALUE',
    'LIMIT_FIELD_COUNT',
    'LIMIT_UNEXPECTED_FILE',
    'MISSING_FIELD_NAME',
  ] as const)('%s becomes a plain sentence', (code) => {
    const err = new multer.MulterError(code, 'file');
    expect(uploadErrorMessage(err)).not.toBe(err.message);
    expect(uploadErrorMessage(err)).toMatch(/\.$/);
  });
});

describe('live LMS failures', () => {
  it('sends a plain sentence, never the LMS status or code', () => {
    const e = toAppError(errorFromStatus(401, { error: { code: 'KEY_REVOKED' } }));
    expect(e.message).toBe(LMS_READ_MESSAGES.LMS_KEY_REJECTED);
    expect(e.message).not.toMatch(/401|KEY_REVOKED|HTTP_/);
    expect(e.code).toBe('LMS_KEY_REJECTED');
    expect(e.details).toEqual(expect.arrayContaining([{ field: 'lmsCode', message: 'KEY_REVOKED' }]));
  });
});
