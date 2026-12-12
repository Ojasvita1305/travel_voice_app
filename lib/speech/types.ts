export type SpeechErrorCode =
  | 'SPEECH_QUOTA_EXCEEDED'
  | 'SPEECH_UNAVAILABLE'
  | 'MIC_DENIED'
  | 'NO_SPEECH'
  | 'NETWORK'
  | 'TIMEOUT'
  | 'UNSUPPORTED'
  | 'CANCELLED'
  | 'FAILED_OVER';

export class SpeechError extends Error {
  code: SpeechErrorCode;

  constructor(code: SpeechErrorCode, message?: string) {
    super(message ?? code);
    this.code = code;
  }
}

export interface ListenResult {
  text: string;
  confidence?: number;
}

/** One small interface so no other file knows which engine is running (10.7). */
export interface SpeechEngine {
  readonly name: 'groq' | 'browser';
  isSupported(): boolean;
  listen(): Promise<ListenResult>;
  speak(text: string): Promise<void>;
  stopSpeaking(): void;
  stopListening(): void;
}
