import { fail, handleError, ok } from '@/lib/api';
import { allow } from '@/lib/rateLimit';

export const runtime = 'nodejs';
export const maxDuration = 30;
export const dynamic = 'force-dynamic';

/**
 * Speech proxy. The Groq key stays on the server, audio is never stored and
 * never logged (10.7). Limit and service errors map to the two codes the
 * speech layer understands.
 */
export async function POST(request: Request) {
  try {
    if (process.env.SPEECH_FORCE_GROQ_FAILURE === 'true') {
      return fail('SPEECH_QUOTA_EXCEEDED', 'Forced speech failure test switch is on', 429);
    }

    const apiKey = process.env.GROQ_API_KEY;
    if (!apiKey) return fail('SPEECH_UNAVAILABLE', 'Speech service is not configured', 503);

    const form = await request.formData();
    const sessionId = String(form.get('sessionId') ?? 'anonymous').slice(0, 80);
    if (!allow(`stt:${sessionId}`, 200)) {
      return fail('SPEECH_QUOTA_EXCEEDED', 'This session has used its speech quota', 429);
    }

    const audio = form.get('audio');
    if (!(audio instanceof Blob) || audio.size === 0) {
      return fail('SPEECH_UNAVAILABLE', 'No audio was received', 400);
    }
    if (audio.size > 8 * 1024 * 1024) {
      return fail('SPEECH_UNAVAILABLE', 'Audio clip is too large', 413);
    }

    const upstream = new FormData();
    const filename = (audio as File).name || 'clip.webm';
    upstream.append('file', audio, filename);
    upstream.append('model', process.env.GROQ_STT_MODEL || 'whisper-large-v3');
    upstream.append('language', 'en');
    upstream.append('response_format', 'json');
    upstream.append('temperature', '0');

    const response = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}` },
      body: upstream,
      signal: AbortSignal.timeout(20000),
    });

    if (response.status === 429) {
      return fail('SPEECH_QUOTA_EXCEEDED', 'Speech limit reached', 429);
    }
    if (!response.ok) {
      return fail('SPEECH_UNAVAILABLE', 'Speech service is unavailable', 502);
    }

    const data = (await response.json()) as { text?: string };
    return ok({ text: String(data.text ?? '').trim() });
  } catch (error) {
    console.error('Transcribe failed:', error instanceof Error ? error.message : 'unknown');
    return handleError(error);
  }
}
