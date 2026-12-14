import { SpeechError, type ListenResult, type SpeechEngine } from './types';

/**
 * Default engine. The browser records a short audio clip and the server proxies
 * it to Groq speech-to-text; replies are synthesised by Groq text-to-speech.
 * The API key never reaches the browser. Silence ends the recording after
 * about 1.5 seconds (FR-02.2).
 */

function pickMimeType(): string | undefined {
  if (typeof MediaRecorder === 'undefined') return undefined;
  const candidates = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/mp4',
    'audio/ogg;codecs=opus',
  ];
  return candidates.find((type) => MediaRecorder.isTypeSupported(type));
}

function extensionFor(mime: string): string {
  if (mime.includes('mp4')) return 'mp4';
  if (mime.includes('ogg')) return 'ogg';
  return 'webm';
}

function mapFetchError(error: unknown): SpeechError {
  if (error instanceof SpeechError) return error;
  const name = error instanceof Error ? error.name : '';
  if (name === 'TimeoutError' || name === 'AbortError') return new SpeechError('TIMEOUT');
  return new SpeechError('NETWORK');
}

export class GroqEngine implements SpeechEngine {
  readonly name = 'groq' as const;
  private stream: MediaStream | null = null;
  private recorder: MediaRecorder | null = null;
  private audio: HTMLAudioElement | null = null;
  private stopRequested = false;
  private audioResolve: (() => void) | null = null;
  private readonly sessionId: string;

  constructor(sessionId: string) {
    this.sessionId = sessionId;
  }

  isSupported(): boolean {
    if (typeof window === 'undefined') return false;
    return Boolean(
      typeof MediaRecorder !== 'undefined' &&
        typeof fetch !== 'undefined' &&
        typeof navigator.mediaDevices !== 'undefined'
    );
  }

  async listen(): Promise<ListenResult> {
    if (!this.isSupported()) throw new SpeechError('UNSUPPORTED');
    this.stopRequested = false;

    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true },
      });
    } catch {
      throw new SpeechError('MIC_DENIED');
    }
    this.stream = stream;

    const mimeType = pickMimeType();
    let recorder: MediaRecorder;
    try {
      recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
    } catch {
      this.releaseStream();
      throw new SpeechError('UNSUPPORTED');
    }
    this.recorder = recorder;

    const chunks: Blob[] = [];
    recorder.ondataavailable = (event) => {
      if (event.data && event.data.size > 0) chunks.push(event.data);
    };

    const stopped = new Promise<void>((resolve) => {
      recorder.onstop = () => resolve();
    });

    recorder.start(250);

    const AudioContextClass =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    let context: AudioContext | null = null;
    let raf = 0;

    const stopRecording = () => {
      if (recorder.state !== 'inactive') {
        try {
          recorder.stop();
        } catch {
          /* already stopped */
        }
      }
    };

    if (AudioContextClass) {
      context = new AudioContextClass();
      const source = context.createMediaStreamSource(stream);
      const analyser = context.createAnalyser();
      analyser.fftSize = 1024;
      source.connect(analyser);
      const buffer = new Uint8Array(analyser.fftSize);
      const startedAt = performance.now();
      let silenceSince = 0;

      const tick = () => {
        if (recorder.state === 'inactive') return;
        analyser.getByteTimeDomainData(buffer);
        let sum = 0;
        for (let i = 0; i < buffer.length; i += 1) {
          const value = (buffer[i] - 128) / 128;
          sum += value * value;
        }
        const rms = Math.sqrt(sum / buffer.length);
        const now = performance.now();
        if (rms < 0.015) {
          if (!silenceSince) silenceSince = now;
        } else {
          silenceSince = 0;
        }
        const elapsed = now - startedAt;
        if (elapsed > 900 && silenceSince > 0 && now - silenceSince > 1500) {
          stopRecording();
          return;
        }
        if (elapsed > 20000) {
          stopRecording();
          return;
        }
        raf = requestAnimationFrame(tick);
      };
      raf = requestAnimationFrame(tick);
    }

    await stopped;
    cancelAnimationFrame(raf);
    this.releaseStream();
    if (context) {
      void context.close().catch(() => undefined);
    }

    if (this.stopRequested) {
      this.stopRequested = false;
      if (chunks.length === 0) throw new SpeechError('CANCELLED');
    }

    const blob = new Blob(chunks, { type: recorder.mimeType || mimeType || 'audio/webm' });
    if (blob.size < 1200) throw new SpeechError('NO_SPEECH');

    return this.transcribe(blob, blob.type);
  }

  stopListening(): void {
    this.stopRequested = true;
    if (this.recorder && this.recorder.state !== 'inactive') {
      try {
        this.recorder.stop();
      } catch {
        /* already stopped */
      }
    }
    this.releaseStream();
  }

  private releaseStream(): void {
    this.stream?.getTracks().forEach((track) => track.stop());
    this.stream = null;
    this.recorder = null;
  }

  private async transcribe(blob: Blob, mime: string): Promise<ListenResult> {
    const form = new FormData();
    form.append('audio', blob, `clip.${extensionFor(mime)}`);
    form.append('sessionId', this.sessionId);

    let response: Response;
    try {
      response = await fetch('/api/speech/transcribe', {
        method: 'POST',
        body: form,
        signal: AbortSignal.timeout(15000),
      });
    } catch (error) {
      throw mapFetchError(error);
    }

    if (!response.ok) {
      let code = 'SPEECH_UNAVAILABLE';
      try {
        const body = (await response.json()) as { code?: string };
        if (body.code === 'SPEECH_QUOTA_EXCEEDED') code = 'SPEECH_QUOTA_EXCEEDED';
      } catch {
        /* keep default */
      }
      throw new SpeechError(code as SpeechError['code']);
    }

    const body = (await response.json()) as {
      data?: { text?: string; confidence?: number };
      text?: string;
      confidence?: number;
    };
    // The speech endpoint wraps successful payloads as { ok: true, data: ... }.
    const data = body.data ?? body;
    return {
      text: String(data.text ?? '').trim(),
      confidence: typeof data.confidence === 'number' ? data.confidence : undefined,
    };
  }

  async speak(text: string): Promise<void> {
    let response: Response;
    try {
      response = await fetch('/api/speech/synthesize', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text, sessionId: this.sessionId }),
        signal: AbortSignal.timeout(15000),
      });
    } catch (error) {
      throw mapFetchError(error);
    }

    if (!response.ok) {
      let code = 'SPEECH_UNAVAILABLE';
      try {
        const body = (await response.json()) as { code?: string };
        if (body.code === 'SPEECH_QUOTA_EXCEEDED') code = 'SPEECH_QUOTA_EXCEEDED';
      } catch {
        /* keep default */
      }
      throw new SpeechError(code as SpeechError['code']);
    }

    const blob = await response.blob();
    const url = URL.createObjectURL(blob);

    await new Promise<void>((resolve, reject) => {
      const audio = new Audio(url);
      this.audio = audio;
      let settled = false;

      const done = () => {
        if (settled) return;
        settled = true;
        this.audioResolve = null;
        URL.revokeObjectURL(url);
        resolve();
      };

      this.audioResolve = done;
      audio.onended = done;
      audio.onerror = () => {
        if (settled) return;
        settled = true;
        this.audioResolve = null;
        URL.revokeObjectURL(url);
        reject(new SpeechError('SPEECH_UNAVAILABLE'));
      };

      audio.play().catch(() => {
        if (settled) return;
        settled = true;
        this.audioResolve = null;
        URL.revokeObjectURL(url);
        reject(new SpeechError('SPEECH_UNAVAILABLE', 'Playback was blocked'));
      });
    });
  }

  stopSpeaking(): void {
    if (this.audio) {
      this.audio.pause();
      this.audio.currentTime = 0;
      this.audio = null;
    }
    this.audioResolve?.();
  }
}
