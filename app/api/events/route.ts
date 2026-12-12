import { handleError, ok, readJson } from '@/lib/api';
import { insertEvent } from '@/lib/db';
import { maskMobile } from '@/lib/validators';

export const dynamic = 'force-dynamic';

const MOBILE_LIKE = /\b[6-9]\d{9}\b/g;

function maskText(value: string): string {
  return value.replace(MOBILE_LIKE, (match) => maskMobile(match));
}

function maskExtracted(input: unknown): Record<string, unknown> {
  if (!input || typeof input !== 'object') return {};
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(input as Record<string, unknown>)) {
    if (/mobile|phone/i.test(key) && typeof value === 'string') {
      out[key] = maskMobile(value);
    } else if (typeof value === 'string') {
      out[key] = maskText(value);
    } else {
      out[key] = value;
    }
  }
  return out;
}

export async function POST(request: Request) {
  try {
    const body = await readJson<{
      sessionId?: string;
      step?: string;
      transcript?: string;
      extracted?: Record<string, unknown>;
      responseCode?: string;
      speechEngine?: string;
      latencyMs?: number;
      outcome?: string;
    }>(request);

    await insertEvent({
      sessionId: String(body.sessionId ?? 'anonymous').slice(0, 80),
      step: String(body.step ?? 'UNKNOWN').slice(0, 40),
      transcript: maskText(String(body.transcript ?? '').slice(0, 1000)),
      extracted: maskExtracted(body.extracted),
      responseCode: String(body.responseCode ?? 'NONE').slice(0, 60),
      speechEngine: body.speechEngine === 'browser' ? 'browser' : 'groq',
      latencyMs: Math.max(0, Math.min(120000, Number(body.latencyMs ?? 0))),
      outcome: ['success', 'failure', 'info'].includes(String(body.outcome))
        ? String(body.outcome)
        : 'info',
    });

    return ok({ stored: true });
  } catch (error) {
    return handleError(error);
  }
}
