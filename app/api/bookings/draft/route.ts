import { fail, handleError, ok, readJson } from '@/lib/api';
import { parseDateQuery } from '@/lib/dates';
import { createDraft } from '@/lib/db';
import type { ClassCode, Passenger } from '@/lib/types';
import { validatePassengerField } from '@/lib/validators';

export const dynamic = 'force-dynamic';

const CLASSES: ClassCode[] = ['SL', '3A', '2A'];

export async function POST(request: Request) {
  try {
    const body = await readJson<{
      serviceId?: number;
      date?: string;
      cls?: string;
      passenger?: Passenger;
      draftId?: number;
    }>(request);

    const serviceId = Number(body.serviceId);
    if (!Number.isInteger(serviceId) || serviceId <= 0) {
      return fail('VALIDATION_FAILED', 'A train must be selected', 400);
    }

    const cls = body.cls as ClassCode;
    if (!CLASSES.includes(cls)) {
      return fail('INVALID_CLASS', 'That class is not offered', 400);
    }

    const parsed = parseDateQuery(String(body.date ?? ''));
    if (!parsed.ok) {
      return fail('DATE_OUT_OF_RANGE', 'The journey date is outside the booking window', 400);
    }

    const input = body.passenger ?? {};
    const passenger = {} as Required<Passenger>;
    for (const field of ['name', 'age', 'gender', 'mobile'] as const) {
      const result = validatePassengerField(field, String(input[field] ?? ''));
      if (!result.ok) {
        return fail('VALIDATION_FAILED', 'A passenger detail is not valid', 400, field);
      }
      if (field === 'age') passenger.age = Number(result.value);
      else passenger[field] = String(result.value);
    }

    const result = await createDraft({
      serviceId,
      date: parsed.date,
      cls,
      passenger,
      draftId: Number.isInteger(Number(body.draftId)) && Number(body.draftId) > 0 ? Number(body.draftId) : undefined,
    });

    return ok(result, 201);
  } catch (error) {
    return handleError(error);
  }
}
