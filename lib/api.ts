import { NextResponse } from 'next/server';
import { DbError } from './db';

/** One error shape everywhere: code, plain-English message, optional field. */

export function ok(data: unknown, status = 200) {
  return NextResponse.json({ ok: true, data }, { status });
}

export function fail(code: string, message: string, status = 400, field?: string) {
  return NextResponse.json({ ok: false, code, message, ...(field ? { field } : {}) }, { status });
}

const STATUS_BY_CODE: Record<string, number> = {
  STATION_NOT_FOUND: 404,
  SAME_STATION: 400,
  DATE_OUT_OF_RANGE: 400,
  DATE_UNPARSED: 400,
  INVALID_CLASS: 400,
  VALIDATION_FAILED: 400,
  NO_SEATS: 409,
  INVALID_TOKEN: 403,
  NOT_A_DRAFT: 409,
  NOT_PENDING: 409,
  HOLD_EXPIRED: 409,
  NOT_CONFIRMED: 409,
  NOT_FOUND: 404,
  PNR_UNAVAILABLE: 503,
  DATABASE_UNAVAILABLE: 503,
};

export function handleError(error: unknown) {
  if (error instanceof DbError) {
    return fail(error.code, error.message, STATUS_BY_CODE[error.code] ?? 400, error.field);
  }
  console.error('Unhandled API error:', error instanceof Error ? error.message : 'unknown');
  return fail('INTERNAL', 'Something went wrong. Please try again.', 500);
}

export async function readJson<T = Record<string, unknown>>(request: Request): Promise<T> {
  try {
    return (await request.json()) as T;
  } catch {
    return {} as T;
  }
}
