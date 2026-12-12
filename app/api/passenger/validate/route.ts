import { fail, handleError, ok, readJson } from '@/lib/api';
import type { PassengerField } from '@/lib/types';
import { validatePassengerField } from '@/lib/validators';

export const dynamic = 'force-dynamic';

const FIELDS: PassengerField[] = ['name', 'age', 'gender', 'mobile'];

export async function POST(request: Request) {
  try {
    const body = await readJson<{ field?: string; value?: string }>(request);
    const field = body.field as PassengerField;
    if (!FIELDS.includes(field)) {
      return fail('VALIDATION_FAILED', 'Unknown passenger field', 400);
    }

    const value = String(body.value ?? '').slice(0, 120);
    const result = validatePassengerField(field, value);
    if (!result.ok) {
      return fail(result.code ?? 'VALIDATION_FAILED', 'That value is not valid', 400, field);
    }

    return ok({ field, value: result.value });
  } catch (error) {
    return handleError(error);
  }
}
