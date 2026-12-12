import { SpeechError, type ListenResult, type SpeechEngine } from './types';

/**
 * Browser fallback engine: Web Speech API for listening and speechSynthesis for
 * speaking. Free, no key, Chrome and Edge only. Used for the rest of the
 * session after a Groq quota or service error (F14).
 */

type RecognitionLike = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((event: any) => void) | null;
  onerror: ((event: any) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
};

export class BrowserEngine implements SpeechEngine {
  readonly name = 'browser' as const;
  private recognition: RecognitionLike | null = null;
  private currentResolve: (() => void) | null = null;

  isSupported(): boolean {
    if (typeof window === 'undefined') return false;
    const w = window as unknown as Record<string, unknown>;
    return Boolean(w.SpeechRecognition || w.webkitSpeechRecognition);
  }

  private createRecognition(): RecognitionLike | null {
    const w = window as unknown as Record<string, unknown>;
    const Ctor = (w.SpeechRecognition || w.webkitSpeechRecognition) as
      | (new () => RecognitionLike)
      | undefined;
    return Ctor ? new Ctor() : null;
  }

  listen(): Promise<ListenResult> {
    return new Promise<ListenResult>((resolve, reject) => {
      const recognition = this.createRecognition();
      if (!recognition) {
        reject(new SpeechError('UNSUPPORTED'));
        return;
      }

      this.recognition = recognition;
      recognition.lang = 'en-IN';
      recognition.continuous = false;
      recognition.interimResults = false;
      recognition.maxAlternatives = 1;

      let settled = false;
      let finalText = '';
      let confidence: number | undefined;

      const finish = (result: ListenResult) => {
        if (settled) return;
        settled = true;
        this.recognition = null;
        resolve(result);
      };

      const fail = (error: SpeechError) => {
        if (settled) return;
        settled = true;
        this.recognition = null;
        reject(error);
      };

      recognition.onresult = (event: any) => {
        const result = event?.results?.[event.results.length - 1]?.[0];
        if (result) {
          finalText = String(result.transcript ?? '').trim();
          if (typeof result.confidence === 'number' && result.confidence > 0) {
            confidence = result.confidence;
          }
        }
      };

      recognition.onerror = (event: any) => {
        const code = String(event?.error ?? '');
        if (code === 'not-allowed' || code === 'service-not-allowed') fail(new SpeechError('MIC_DENIED'));
        else if (code === 'no-speech') fail(new SpeechError('NO_SPEECH'));
        else if (code === 'aborted') fail(new SpeechError('CANCELLED'));
        else if (code === 'network') fail(new SpeechError('NETWORK'));
        else fail(new SpeechError('SPEECH_UNAVAILABLE', code));
      };

      recognition.onend = () => {
        if (finalText) finish({ text: finalText, confidence });
        else fail(new SpeechError('NO_SPEECH'));
      };

      try {
        recognition.start();
      } catch {
        fail(new SpeechError('SPEECH_UNAVAILABLE'));
      }
    });
  }

  stopListening(): void {
    try {
      this.recognition?.stop();
    } catch {
      /* already stopped */
    }
  }

  speak(text: string): Promise<void> {
    return new Promise<void>((resolve) => {
      if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
        resolve();
        return;
      }
      window.speechSynthesis.cancel();
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.lang = 'en-IN';
      utterance.rate = 1;
      utterance.pitch = 1;

      const voices = window.speechSynthesis.getVoices();
      const indian = voices.find((voice) => /en[-_]IN/i.test(voice.lang));
      if (indian) utterance.voice = indian;

      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        this.currentResolve = null;
        resolve();
      };
      this.currentResolve = done;
      utterance.onend = done;
      utterance.onerror = done;
      window.speechSynthesis.speak(utterance);
    });
  }

  stopSpeaking(): void {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    this.currentResolve?.();
  }
}
