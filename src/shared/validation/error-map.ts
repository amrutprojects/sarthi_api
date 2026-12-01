import { z } from 'zod';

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
export function fieldLabel(path: readonly PropertyKey[]): string {
  const names = path.filter((p): p is string => typeof p === 'string');
  const named = names[names.length - 1];
  const last = path[path.length - 1];
  let label = named ? humaniseField(named) : 'This value';
  if (named && LANGUAGES[named])
    label = names.length > 1 ? `${humaniseField(names[names.length - 2])} (${LANGUAGES[named]})` : LANGUAGES[named];
  return typeof last === 'number' ? `${label} (entry ${last + 1})` : label;
}

const list = (keys: string[]) => keys.map(humaniseField).join(', ');

type Issue = Parameters<z.core.$ZodErrorMap>[0];

export const plainErrorMap: z.core.$ZodErrorMap = (issue) => {
  const f = fieldLabel(issue.path ?? []);
  switch (issue.code) {
    case 'invalid_type':
      if (issue.input === undefined || issue.input === null) return `${f} is required.`;
      if (issue.expected === 'int') return `Enter a whole number for ${f}.`;
      if (issue.expected === 'number' || issue.expected === 'bigint') return `Enter a number for ${f}.`;
      if (issue.expected === 'boolean') return `Choose yes or no for ${f}.`;
      if (issue.expected === 'string') return `Enter text for ${f}.`;
      if (issue.expected === 'date') return `Enter a valid date for ${f}.`;
      if (issue.expected === 'array') return `${f} must be a list of values.`;
      return `${f} is not in the right format. Check it and try again.`;
    case 'unrecognized_keys':
      return `${issue.keys.length === 1 ? 'This field is' : 'These fields are'} not accepted here: ${list(issue.keys)}. Remove ${issue.keys.length === 1 ? 'it' : 'them'} and try again.`;
    case 'invalid_value': {
      /* Zod 3 reported an enum value of the wrong type (a number, a list, nothing) as invalid_type; keep its sentences. */
      const def = issue.inst?._zod.def;
      const isEnum = !!def && 'type' in def && def.type === 'enum';
      if (isEnum && !issue.values.some((v) => typeof v === typeof issue.input)) {
        if (issue.input === undefined || issue.input === null) return `${f} is required.`;
        return `${f} is not in the right format. Check it and try again.`;
      }
      return `Choose one of the allowed options for ${f}.`;
    }
    case 'invalid_union':
      /* A discriminated union whose discriminator matches no option (Zod 3: invalid_union_discriminator). */
      if (issue.note === 'No matching discriminator') return `Choose one of the allowed options for ${f}.`;
      return `${f} is not in the right format. Check it and try again.`;
    case 'invalid_format': {
      const v = issue.format;
      if (v === 'email') return `Enter a valid email address for ${f}.`;
      if (v === 'url') return `Enter a valid web link for ${f}.`;
      if (v === 'uuid' || v === 'guid' || v === 'cuid' || v === 'cuid2' || v === 'ulid' || v === 'nanoid')
        return `${f} does not point to a valid record. Reload the page and choose it again.`;
      if (v === 'datetime') return `Enter a valid date and time for ${f}.`;
      if (v === 'date') return `Enter a valid date for ${f}.`;
      if (v === 'time') return `Enter a valid time for ${f}.`;
      return `${f} is not in the right format. Check it and try again.`;
    }
    case 'too_small': {
      const n = Number(issue.minimum);
      if (issue.origin === 'string') return n <= 1 ? `${f} is required.` : `${f} must be at least ${n} characters.`;
      if (issue.origin === 'array' || issue.origin === 'set')
        return n <= 1 ? `Add at least one item to ${f}.` : `Add at least ${n} items to ${f}.`;
      if (issue.origin === 'date') return `${f} must be on or after ${new Date(n).toISOString().slice(0, 10)}.`;
      return issue.inclusive ? `${f} must be at least ${n}.` : `${f} must be more than ${n}.`;
    }
    case 'too_big': {
      const n = Number(issue.maximum);
      if (issue.origin === 'string') return `${f} must be at most ${n} characters.`;
      if (issue.origin === 'array' || issue.origin === 'set') return `${f} can have at most ${n} items.`;
      if (issue.origin === 'date') return `${f} must be on or before ${new Date(n).toISOString().slice(0, 10)}.`;
      return issue.inclusive ? `${f} must be at most ${n}.` : `${f} must be less than ${n}.`;
    }
    case 'not_multiple_of':
      return `${f} must be a multiple of ${String(issue.divisor)}.`;
    case 'custom':
      return `${f} is not valid. Check it and try again.`;
    case 'invalid_key':
    case 'invalid_element':
      /* A record key (or map / set entry) that fails its own schema keeps that schema's message, as in Zod 3. */
      return issue.issues[0]?.message ?? `${f} is not in the right format. Check it and try again.`;
    default:
      return undefined;
  }
};

/*
 * Zod 3's `required_error` / `invalid_type_error` on a schema: one message when the value is missing, one when it
 * has the wrong type. Every other issue (and a missing message) falls through to the global map above.
 * Usage: z.string(typeErrors({ required: 'Name is required', invalid: 'Name must be text' })).
 */
export const typeErrors = (m: { required?: string; invalid?: string }) => ({
  error: (issue: Issue) => (issue.input === undefined ? m.required : issue.code === 'invalid_type' ? m.invalid : undefined),
});

/*
 * The issues a client is told about. Zod 4 still runs length / size checks on a value that already failed its type
 * check (z.string().min(1) given [] reports "expected string" and "too small"); Zod 3 stopped at the type error. Keep
 * the Zod 3 report: once a path has a type error, later issues for the same path are dropped.
 */
export function reportedIssues<T extends { code?: string; path: PropertyKey[] }>(issues: readonly T[]): T[] {
  const typeFailed = new Set<string>();
  return issues.filter((i) => {
    const key = JSON.stringify(i.path.map(String));
    if (typeFailed.has(key)) return false;
    if (i.code === 'invalid_type') typeFailed.add(key);
    return true;
  });
}

/* Installed once, by the request validator (the only place schema messages reach a client). Idempotent. */
export const installPlainErrorMap = () => z.config({ customError: plainErrorMap });
