import { NextResponse } from 'next/server';
import { fail, readJson } from '@/lib/api';
import { allow } from '@/lib/rateLimit';

export const runtime = 'nodejs';
export const maxDuration = 30;
export const dynamic = 'force-dynamic';

/** Cache fixed, repeated sentences for the session to save speech quota. */
const cache = new Map<string, Buffer>();

export async function POST(request: Request) {
  try {
    if (process.env.SPEECH_FORCE_GROQ_FAILURE === 'true') {
      return fail('SPEECH_QUOTA_EXCEEDED', 'Forced speech failure test switch is on', 429);
    }

    const body = await readJson<{ text?: string; sessionId?: string }>(request);
    const text = String(body.text ?? '').trim();
    const sessionId = String(body.sessionId ?? 'anonymous').slice(0, 80);

    if (!text) return fail('SPEECH_UNAVAILABLE', 'No text to speak', 400);
    if (text.length > 900) return fail('SPEECH_UNAVAILABLE', 'Text is too long to speak', 400);

    if (!allow(`tts:${sessionId}`, 200)) {
      return fail('SPEECH_QUOTA_EXCEEDED', 'This session has used its speech quota', 429);
    }

    const apiKey = process.env.GROQ_API_KEY;
    if (!apiKey) return fail('SPEECH_UNAVAILABLE', 'Speech service is not configured', 503);

    const model = process.env.GROQ_TTS_MODEL || 'canopylabs/orpheus-v1-english';
    const voice = process.env.GROQ_TTS_VOICE || 'hannah';
    const cacheKey = `${model}:${voice}:${text}`;

    const cached = cache.get(cacheKey);
    if (cached) {
      return new NextResponse(cached as unknown as BodyInit, {
        headers: { 'Content-Type': 'audio/wav', 'Cache-Control': 'no-store' },
      });
    }

    const response = await fetch('https://api.groq.com/openai/v1/audio/speech', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ model, input: text, voice, response_format: 'wav' }),
      signal: AbortSignal.timeout(20000),
    });

    if (response.status === 429) {
      return fail('SPEECH_QUOTA_EXCEEDED', 'Speech limit reached', 429);
    }
    if (!response.ok) {
      return fail('SPEECH_UNAVAILABLE', 'Speech service is unavailable', 502);
    }

    const buffer = Buffer.from(await response.arrayBuffer());
    if (cache.size > 40) cache.clear();
    cache.set(cacheKey, buffer);

    return new NextResponse(buffer as unknown as BodyInit, {
      headers: { 'Content-Type': 'audio/wav', 'Cache-Control': 'no-store' },
    });
  } catch (error) {
    console.error('Synthesize failed:', error instanceof Error ? error.message : 'unknown');
    return fail('SPEECH_UNAVAILABLE', 'Speech service is unavailable', 502);
  }
}
