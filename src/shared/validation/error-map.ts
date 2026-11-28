import { z, ZodIssueCode, type ZodErrorMap } from 'zod';

/*
 * The one global Zod error map. Every constraint that has no message of its own gets a plain sentence that names
 * the field ("Name is required.", "Enter a whole number for Seats."), never Zod's default wording ("Expected number,
 * received string", "Unrecognized key(s) in object"). A message written on the schema itself always wins: Zod uses
 * an issue's own message before any error map.
 */

const ACRONYMS = new Set(['id', 'url', 'otp', 'pin', 'lms', 'pan', 'gst', 'ifsc', 'edp', 'dob', 'csv', 'zip', 'pdf', 'api']);

/* "firstName" / "first_name" / "first-name" → "First name"; "centreId" → "Centre"; "pinCode" → "PIN code". */
export function humaniseField(key: string): string {
  const words = key
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .split(/[\s_.-]+/)
    .filter(Boolean)
    .map((w) => w.toLowerCase());
  if (words.length > 1 && (words[words.length - 1] === 'id' || words[words.length - 1] === 'ids')) {
    const plural = words.pop() === 'ids';
    if (plural) words[words.length - 1] += 's';
  }
  if (!words.length) return 'This value';
  if (words.length === 1 && words[0] === 'ids') return 'Selected items';
  const out = words.map((w) => (ACRONYMS.has(w) ? w.toUpperCase() : w)).join(' ');
  return out.charAt(0).toUpperCase() + out.slice(1);
}

/* The field label for an issue path: the last named segment, with the list position when the value is in a list. */
const LANGUAGES: Record<string, string> = { en: 'English', mr: 'Marathi', hi: 'Hindi' };

/*
 * The field label for an issue path: the last named segment, with the list position when the value is in a list.
 * A language half of a bilingual value is named with its parent: ['collectorName', 'en'] → "Collector name (English)".
 */
export function fieldLabel(path: readonly (string | number)[]): string {
  const names = path.filter((p): p is string => typeof p === 'string');
  const named = names[names.length - 1];
  const last = path[path.length - 1];
  let label = named ? humaniseField(named) : 'This value';
  if (named && LANGUAGES[named])
    label = names.length > 1 ? `${humaniseField(names[names.length - 2])} (${LANGUAGES[named]})` : LANGUAGES[named];
  return typeof last === 'number' ? `${label} (entry ${last + 1})` : label;
}

const list = (keys: string[]) => keys.map(humaniseField).join(', ');

export const plainErrorMap: ZodErrorMap = (issue, ctx) => {
  const f = fieldLabel(issue.path);
  switch (issue.code) {
    case ZodIssueCode.invalid_type:
      if (issue.received === 'undefined' || issue.received === 'null') return { message: `${f} is required.` };
      if (issue.expected === 'integer') return { message: `Enter a whole number for ${f}.` };
      if (issue.expected === 'number' || issue.expected === 'bigint') return { message: `Enter a number for ${f}.` };
      if (issue.expected === 'boolean') return { message: `Choose yes or no for ${f}.` };
      if (issue.expected === 'string') return { message: `Enter text for ${f}.` };
      if (issue.expected === 'date') return { message: `Enter a valid date for ${f}.` };
      if (issue.expected === 'array') return { message: `${f} must be a list of values.` };
      return { message: `${f} is not in the right format. Check it and try again.` };
    case ZodIssueCode.unrecognized_keys:
      return {
        message: `${issue.keys.length === 1 ? 'This field is' : 'These fields are'} not accepted here: ${list(issue.keys)}. Remove ${issue.keys.length === 1 ? 'it' : 'them'} and try again.`,
      };
    case ZodIssueCode.invalid_enum_value:
    case ZodIssueCode.invalid_union_discriminator:
    case ZodIssueCode.invalid_literal:
      return { message: `Choose one of the allowed options for ${f}.` };
    case ZodIssueCode.invalid_union:
    case ZodIssueCode.invalid_intersection_types:
    case ZodIssueCode.invalid_arguments:
    case ZodIssueCode.invalid_return_type:
      return { message: `${f} is not in the right format. Check it and try again.` };
    case ZodIssueCode.invalid_date:
      return { message: `Enter a valid date for ${f}.` };
    case ZodIssueCode.invalid_string: {
      const v = issue.validation;
      if (v === 'email') return { message: `Enter a valid email address for ${f}.` };
      if (v === 'url') return { message: `Enter a valid web link for ${f}.` };
      if (v === 'uuid' || v === 'cuid' || v === 'cuid2' || v === 'ulid' || v === 'nanoid')
        return { message: `${f} does not point to a valid record. Reload the page and choose it again.` };
      if (v === 'datetime') return { message: `Enter a valid date and time for ${f}.` };
      if (v === 'date') return { message: `Enter a valid date for ${f}.` };
      if (v === 'time') return { message: `Enter a valid time for ${f}.` };
      return { message: `${f} is not in the right format. Check it and try again.` };
    }
    case ZodIssueCode.too_small: {
      const n = Number(issue.minimum);
      if (issue.type === 'string') return { message: n <= 1 ? `${f} is required.` : `${f} must be at least ${n} characters.` };
      if (issue.type === 'array' || issue.type === 'set')
        return { message: n <= 1 ? `Add at least one item to ${f}.` : `Add at least ${n} items to ${f}.` };
      if (issue.type === 'date') return { message: `${f} must be on or after ${new Date(n).toISOString().slice(0, 10)}.` };
      return { message: issue.inclusive ? `${f} must be at least ${n}.` : `${f} must be more than ${n}.` };
    }
    case ZodIssueCode.too_big: {
      const n = Number(issue.maximum);
      if (issue.type === 'string') return { message: `${f} must be at most ${n} characters.` };
      if (issue.type === 'array' || issue.type === 'set') return { message: `${f} can have at most ${n} items.` };
      if (issue.type === 'date') return { message: `${f} must be on or before ${new Date(n).toISOString().slice(0, 10)}.` };
      return { message: issue.inclusive ? `${f} must be at most ${n}.` : `${f} must be less than ${n}.` };
    }
    case ZodIssueCode.not_multiple_of:
      return { message: `${f} must be a multiple of ${String(issue.multipleOf)}.` };
    case ZodIssueCode.not_finite:
      return { message: `Enter a valid number for ${f}.` };
    case ZodIssueCode.custom:
      return { message: `${f} is not valid. Check it and try again.` };
    default:
      return { message: ctx.defaultError };
  }
};

/* Installed once, by the request validator (the only place schema messages reach a client). Idempotent. */
export const installPlainErrorMap = () => z.setErrorMap(plainErrorMap);
