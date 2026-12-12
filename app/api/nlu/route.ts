import { fail, handleError, ok, readJson } from '@/lib/api';
import { NluUnavailable, understand } from '@/lib/nlu';
import { allow } from '@/lib/rateLimit';
import type { PassengerField, Step } from '@/lib/types';

export const dynamic = 'force-dynamic';

const STEPS: Step[] = [
  'LOGIN',
  'INTENT',
  'BOARDING',
  'DESTINATION',
  'DATE',
  'RESULTS',
  'SELECTION',
  'PASSENGER',
  'REVIEW',
  'PAYMENT',
  'TICKET',
];

const FIELDS: PassengerField[] = ['name', 'age', 'gender', 'mobile'];

export async function POST(request: Request) {
  try {
    const body = await readJson<{
      sessionId?: string;
      step?: string;
      utterance?: string;
      passengerField?: string;
      rulesOnly?: boolean;
    }>(request);

    const sessionId = String(body.sessionId ?? 'anonymous').slice(0, 80);
    const step = STEPS.includes(body.step as Step) ? (body.step as Step) : 'INTENT';
    const utterance = String(body.utterance ?? '').slice(0, 500).trim();
    const passengerField = FIELDS.includes(body.passengerField as PassengerField)
      ? (body.passengerField as PassengerField)
      : undefined;

    if (!utterance) {
      return fail('VALIDATION_FAILED', 'No words to understand', 400);
    }

    // Cap NLU calls per session so one demo cannot burn the free quota.
    if (!allow(`nlu:${sessionId}`, 120)) {
      return fail('RATE_LIMITED', 'This session has used its language quota', 429);
    }

    const result = await understand({
      step,
      utterance,
      passengerField,
      rulesOnly: body.rulesOnly === true,
    });

    return ok(result);
  } catch (error) {
    if (error instanceof NluUnavailable) {
      return fail(
        error.code,
        error.message,
        error.code === 'RATE_LIMITED' ? 429 : 503
      );
    }
    return handleError(error);
  }
}
