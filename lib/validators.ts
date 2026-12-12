import type { PassengerField } from './types';

/**
 * Backend validation for passenger fields and spoken numbers (Section 8.2).
 * The UI validates for kindness; these rules run again on the server because
 * anyone can call the API directly (G-05).
 */

export interface FieldValidation {
  ok: boolean;
  value?: string | number;
  code?: string;
}

const DIGIT_WORDS: Record<string, string> = {
  zero: '0',
  oh: '0',
  o: '0',
  one: '1',
  two: '2',
  three: '3',
  four: '4',
  five: '5',
  six: '6',
  seven: '7',
  eight: '8',
  nine: '9',
};

const UNITS: Record<string, number> = {
  zero: 0,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  thirteen: 13,
  fourteen: 14,
  fifteen: 15,
  sixteen: 16,
  seventeen: 17,
  eighteen: 18,
  nineteen: 19,
};

const TENS: Record<string, number> = {
  twenty: 20,
  thirty: 30,
  forty: 40,
  fifty: 50,
  sixty: 60,
  seventy: 70,
  eighty: 80,
  ninety: 90,
};

/** "twenty nine" -> 29, "one hundred twenty" -> 120, "29" -> 29. */
export function parseSpokenNumber(input: string): number | null {
  const text = input.toLowerCase().replace(/-/g, ' ').replace(/\band\b/g, ' ').trim();
  if (!text) return null;
  if (/^\d+$/.test(text)) return Number(text);

  const tokens = text.split(/\s+/).filter((token) => token !== 'a' && token !== 'an');
  let total = 0;
  let current = 0;
  let matched = false;

  for (const token of tokens) {
    if (token in UNITS) {
      current += UNITS[token];
      matched = true;
    } else if (token in TENS) {
      current += TENS[token];
      matched = true;
    } else if (token === 'hundred') {
      current = (current || 1) * 100;
      matched = true;
    } else {
      return null;
    }
  }

  total += current;
  return matched ? total : null;
}

/** "nine eight seven six..." -> "9876..." */
export function parseSpokenDigits(input: string): string | null {
  const text = input.toLowerCase().replace(/-/g, ' ').trim();
  if (!text) return null;

  const words = text.split(/[\s,]+/).filter(Boolean);
  const allDigitWords = words.length > 0 && words.every((word) => word in DIGIT_WORDS);
  if (allDigitWords) return words.map((word) => DIGIT_WORDS[word]).join('');

  const digitsOnly = text.replace(/\D/g, '');
  if (digitsOnly && /^[\d\s]+$/.test(text)) return digitsOnly;
  return null;
}

export function cleanName(input: string): string {
  return input
    .replace(
      /^(?:my name is|the name is|name is|it is|it's|this is|i am|i'm|passenger name is|passenger is)\s+/i,
      ''
    )
    .replace(/\s+/g, ' ')
    .replace(/^[\s.]+|[\s.]+$/g, '')
    .trim();
}

export function validateName(raw: string): FieldValidation {
  const value = cleanName(raw);
  if (value.length < 2 || value.length > 50) return { ok: false, code: 'INVALID_NAME' };
  // Apostrophes and hyphens are common in real names (D'Souza, Anne-Marie).
  if (!/^[\p{L}\s.'-]+$/u.test(value)) return { ok: false, code: 'INVALID_NAME' };
  return { ok: true, value };
}

export function validateAge(raw: string): FieldValidation {
  const parsed = parseSpokenNumber(raw);
  if (parsed === null || !Number.isInteger(parsed) || parsed < 1 || parsed > 120) {
    return { ok: false, code: 'INVALID_AGE' };
  }
  return { ok: true, value: parsed };
}

export function validateGender(raw: string): FieldValidation {
  const text = raw.toLowerCase().replace(/[^a-z]/g, '');
  if (text === 'male' || text === 'm' || text === 'man' || text === 'boy') {
    return { ok: true, value: 'Male' };
  }
  if (text === 'female' || text === 'f' || text === 'woman' || text === 'girl') {
    return { ok: true, value: 'Female' };
  }
  if (text === 'other' || text === 'others' || text === 'nonbinary') {
    return { ok: true, value: 'Other' };
  }
  return { ok: false, code: 'INVALID_GENDER' };
}

export function validateMobile(raw: string): FieldValidation {
  const digits = parseSpokenDigits(raw) ?? '';
  if (!/^[6-9]\d{9}$/.test(digits)) return { ok: false, code: 'INVALID_MOBILE' };
  return { ok: true, value: digits };
}

export function validatePassengerField(field: PassengerField, raw: string): FieldValidation {
  switch (field) {
    case 'name':
      return validateName(raw);
    case 'age':
      return validateAge(raw);
    case 'gender':
      return validateGender(raw);
    case 'mobile':
      return validateMobile(raw);
    default:
      return { ok: false, code: 'VALIDATION_FAILED' };
  }
}

export function maskMobile(mobile: string | null | undefined): string {
  if (!mobile) return '';
  const digits = mobile.replace(/\D/g, '');
  if (digits.length < 4) return '******';
  return `${'*'.repeat(Math.max(0, digits.length - 4))}${digits.slice(-4)}`;
}
