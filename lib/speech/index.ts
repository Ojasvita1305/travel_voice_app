import { BrowserEngine } from './browserEngine';
import { GroqEngine } from './groqEngine';
import { SpeechError, type ListenResult, type SpeechEngine } from './types';

/**
 * Speech layer. One interface for listening and speaking: starts on Groq and
 * stays there. Only a real quota or rate-limit answer from the speech API
 * switches the session to the browser engines (10.7, F14); every other error
 * is retried on Groq and, for playback, covered by the browser voice for that
 * one sentence. No other module knows which engine is active.
 */

export interface FailoverInfo {
  whileListening: boolean;
  browserSupported: boolean;
}

export class SpeechService {
  private groq: GroqEngine;
  private browser: BrowserEngine;
  private engine: SpeechEngine;
  mode: 'groq' | 'browser' = 'groq';
  onFailover?: (info: FailoverInfo) => void;
  private speaking = false;

  constructor(sessionId: string) {
    this.groq = new GroqEngine(sessionId);
    this.browser = new BrowserEngine();
    this.engine = this.groq;
  }

  get engineName(): 'groq' | 'browser' {
    return this.mode;
  }

  get isSpeaking(): boolean {
    return this.speaking;
  }

  get canListen(): boolean {
    return this.engine.isSupported();
  }

  /** Called from the login tap so the agent can speak without a second tap. */
  unlockAudio(): void {
    if (typeof window === 'undefined') return;
    try {
      const AudioContextClass =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (AudioContextClass) {
        const context = new AudioContextClass();
        void context.resume().then(() => context.close().catch(() => undefined));
      }
      if ('speechSynthesis' in window) {
        const utterance = new SpeechSynthesisUtterance(' ');
        utterance.volume = 0;
        window.speechSynthesis.speak(utterance);
      }
    } catch {
      /* audio unlock is best effort */
    }
  }

  private failover(whileListening: boolean): boolean {
    if (this.mode === 'browser') return false;
    this.mode = 'browser';
    this.engine = this.browser;
    this.onFailover?.({ whileListening, browserSupported: this.browser.isSupported() });
    return true;
  }

  async listen(): Promise<ListenResult> {
    if (this.mode === 'groq') {
      try {
        return await this.groq.listen();
      } catch (error) {
        const speechError = error instanceof SpeechError ? error : new SpeechError('NETWORK');
        if (
          speechError.code === 'CANCELLED' ||
          speechError.code === 'NO_SPEECH' ||
          speechError.code === 'MIC_DENIED' ||
          speechError.code === 'UNSUPPORTED'
        ) {
          throw speechError;
        }

        // Groq is always tried first. Only a real quota or rate limit on the
        // speech API hands the session to the browser engines; a single
        // service hiccup must not.
        if (speechError.code === 'SPEECH_QUOTA_EXCEEDED') {
          if (!this.failover(true)) throw speechError;
          throw new SpeechError('FAILED_OVER');
        }

        // Transient trouble: one more try on Groq, then report a missed answer
        // so the user can repeat (or type) it without losing the Groq voice.
        if (
          speechError.code === 'NETWORK' ||
          speechError.code === 'TIMEOUT' ||
          speechError.code === 'SPEECH_UNAVAILABLE'
        ) {
          try {
            return await this.groq.listen();
          } catch (retryError) {
            throw retryError instanceof SpeechError ? retryError : speechError;
          }
        }

        throw speechError;
      }
    }

    return this.browser.listen();
  }

  async speak(text: string): Promise<void> {
    this.speaking = true;
    try {
      try {
        await this.engine.speak(text);
        return;
      } catch (error) {
        const speechError = error instanceof SpeechError ? error : new SpeechError('NETWORK');
        if (speechError.code === 'CANCELLED') return;

        if (this.mode === 'browser') throw speechError;

        // A quota or rate limit is the one case that switches the session.
        if (speechError.code === 'SPEECH_QUOTA_EXCEEDED') {
          this.failover(false);
          try {
            await this.browser.speak(text);
          } catch {
            /* the caption carries the message if the browser voice fails too */
          }
          return;
        }

        // Any other failure stays on Groq for the session. Speak only this
        // sentence with the browser voice so the reply is not lost, and go
        // back to Groq for the next one.
        try {
          await this.browser.speak(text);
        } catch {
          /* the caption carries the message */
        }
      }
    } finally {
      this.speaking = false;
    }
  }

  stopSpeaking(): void {
    this.engine.stopSpeaking();
  }

  stopListening(): void {
    this.engine.stopListening();
  }
}
