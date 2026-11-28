import '../../helpers/unit-env';
import multer from 'multer';
import { z } from 'zod';
import { LMS_READ_MESSAGES } from '../../../src/modules/lms-reads/lms-reads.constants';
import { toAppError } from '../../../src/modules/lms-reads/lms-reads.service';
import { errorFromStatus } from '../../../src/modules/lms-reads/tenant-read-client';
import { uploadErrorMessage } from '../../../src/shared/http/upload-errors';
import { fieldLabel, humaniseField, installPlainErrorMap } from '../../../src/shared/validation/error-map';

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
