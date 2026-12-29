export class PhoneIdentityError extends Error {
  readonly code = 'INVALID_PHONE_IDENTITY';
  constructor() {
    super('電話格式不正確');
  }
}

function invalid(): never {
  throw new PhoneIdentityError();
}

const TAIWAN_LANDLINE_PATTERNS: ReadonlyArray<RegExp> = [
  /^2\d{8}$/,     // 02-xxxx-xxxx
  /^4\d{7,8}$/,   // 04-xxxx-xxxx / 04-xxx-xxxx / 049-xxx-xxxx
  /^37\d{6}$/,    // 037-xx-xxxx
  /^3\d{7}$/,     // 03-xxx-xxxx
  /^[567]\d{7}$/, // 05/06/07-xxx-xxxx
  /^89\d{6}$/,    // 089-xx-xxxx
  /^826\d{5}$/,   // 0826-x-xxxx
  /^836\d{5}$/,   // 0836-x-xxxx
  /^82\d{6}$/,    // 082-xx-xxxx
  /^8\d{7}$/,     // 08-xxx-xxxx
];

function taiwanNational(nationalNumber: string): string {
  if (/^9\d{8}$/.test(nationalNumber)) return `+886${nationalNumber}`;
  for (const pattern of TAIWAN_LANDLINE_PATTERNS) {
    if (pattern.test(nationalNumber)) return `+886${nationalNumber}`;
  }
  return invalid();
}

/** Normalize accepted Taiwan mobile/landline and international E.164 spellings to complete E.164. */
export function normalizePhoneIdentity(input: string): string {
  if (typeof input !== 'string' || input.length > 64) return invalid();

  let value = input.trim();
  // Google Sheets can prefix a text value with one apostrophe.
  if (value.startsWith("'")) value = value.slice(1).trim();
  if (!value || !/^[+0-9\s()-]+$/.test(value)) return invalid();

  const compact = value.replace(/[\s()-]/g, '');
  if (compact.startsWith('+')) {
    const digits = compact.slice(1);
    if (!/^\d+$/.test(digits)) return invalid();
    if (digits.startsWith('886')) return taiwanNational(digits.slice(3));
    if (!/^[1-9]\d{7,14}$/.test(digits)) return invalid();
    return `+${digits}`;
  }

  if (compact.startsWith('00886')) return taiwanNational(compact.slice(5));
  if (compact.startsWith('886')) return taiwanNational(compact.slice(3));
  if (compact.startsWith('0')) return taiwanNational(compact.slice(1));

  // Other countries must include an explicit E.164 '+' country code.
  return invalid();
}

/** Keep malformed historical rows visible without allowing them to match a query. */
export function tryNormalizePhoneIdentity(input: string | null | undefined): string | null {
  if (typeof input !== 'string') return null;
  try {
    return normalizePhoneIdentity(input);
  } catch (error) {
    if (error instanceof PhoneIdentityError) return null;
    throw error;
  }
}
