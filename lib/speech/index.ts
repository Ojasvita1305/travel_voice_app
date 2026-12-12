import { BrowserEngine } from './browserEngine';
import { GroqEngine } from './groqEngine';
import { SpeechError, type ListenResult, type SpeechEngine } from './types';

/**
 * Speech layer. One interface for listening and speaking: starts on Groq,
 * switches to the browser engines for the rest of the session on a quota,
 * service, network or timeout error (10.7, F14). No other module knows which
 * engine is active.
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

        // One retry for a network failure or timeout, none for a quota error.
        if (speechError.code === 'NETWORK' || speechError.code === 'TIMEOUT') {
          try {
            return await this.groq.listen();
          } catch (retryError) {
            const retrySpeechError =
              retryError instanceof SpeechError ? retryError : new SpeechError('NETWORK');
            if (!this.failover(true)) throw retrySpeechError;
            throw new SpeechError('FAILED_OVER');
          }
        }

        if (!this.failover(true)) throw speechError;
        throw new SpeechError('FAILED_OVER');
      }
    }

    return this.browser.listen();
  }

  async speak(text: string): Promise<void> {
    this.speaking = true;
    try {
      await this.engine.speak(text);
    } catch (error) {
      const speechError = error instanceof SpeechError ? error : new SpeechError('NETWORK');
      if (speechError.code === 'CANCELLED') return;

      const canFailOver =
        this.mode === 'groq' &&
        (speechError.code === 'SPEECH_QUOTA_EXCEEDED' ||
          speechError.code === 'SPEECH_UNAVAILABLE' ||
          speechError.code === 'NETWORK' ||
          speechError.code === 'TIMEOUT');

      if (!canFailOver) throw speechError;

      this.failover(false);
      // Speak the same sentence through the browser voice so the user does not
      // lose the reply; the machine also says the one-line failover notice.
      try {
        await this.browser.speak(text);
      } catch {
        /* captions carry the message if the browser voice also fails */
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
