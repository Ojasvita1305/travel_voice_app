import { sayCode } from './copy';
import { SpeechService } from './speech';
import { SpeechError } from './speech/types';
import { initialState, transition, type Effect, type Event, type SessionState } from './stateMachine';

/**
 * Orchestrator. Receives events, calls the APIs, feeds results into the pure
 * state machine and carries out the effects it returns. It holds no business
 * rules of its own (10.2).
 */

export interface ChatMessage {
  id: number;
  role: 'agent' | 'user';
  text: string;
  code?: string;
  at: number;
}

export interface AgentCallbacks {
  onState: (state: SessionState) => void;
  onMessage: (message: ChatMessage) => void;
  onListening: (listening: boolean) => void;
  onSpeaking: (speaking: boolean) => void;
  onEngine: (engine: 'groq' | 'browser') => void;
  onThinking: (thinking: boolean) => void;
  onFocusField: (field?: string) => void;
  onUser: (user: { id: number; name: string }) => void;
}

function newSessionId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  return `s-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

export class AgentSession {
  state: SessionState = initialState;
  readonly sessionId = newSessionId();
  private speech: SpeechService;
  private callbacks: AgentCallbacks;
  private messageId = 0;
  private effectChain: Promise<void> = Promise.resolve();
  private speakChain: Promise<void> = Promise.resolve();
  private turnTranscript = '';
  private turnSlots: Record<string, unknown> = {};
  private turnStep = 'LOGIN';
  private turnStart = 0;
  private disposed = false;

  constructor(callbacks: AgentCallbacks) {
    this.callbacks = callbacks;
    this.speech = new SpeechService(this.sessionId);
    this.speech.onFailover = (info) => {
      this.dispatch({
        type: 'SPEECH_ENGINE_ERROR',
        code: 'QUOTA',
        browserSupported: info.browserSupported,
        whileListening: info.whileListening,
      });
    };
  }

  get engine(): 'groq' | 'browser' {
    return this.speech.engineName;
  }

  get isSpeaking(): boolean {
    return this.speech.isSpeaking;
  }

  async login(): Promise<void> {
    this.speech.unlockAudio();
    try {
      const response = await fetch('/api/login', { method: 'POST' });
      const body = (await response.json()) as {
        user?: { id: number; name: string };
        data?: { user?: { id: number; name: string } };
      };
      const user = body.data?.user ?? body.user;
      if (user) this.callbacks.onUser(user);
    } catch {
      this.callbacks.onUser({ id: 0, name: 'Demo traveller' });
    }
    this.dispatch({ type: 'BUTTON', name: 'login' });
  }

  button(
    name: Extract<Event, { type: 'BUTTON' }>['name'],
    payload?: {
      field?: Extract<Event, { type: 'BUTTON' }>['field'];
      value?: string;
      serviceId?: number;
      cls?: Extract<Event, { type: 'BUTTON' }>['cls'];
    }
  ): void {
    this.dispatch({ type: 'BUTTON', name, ...payload });
  }

  editField(field: Extract<Event, { type: 'EDIT_FIELD' }>['field'], value: string): void {
    this.dispatch({ type: 'EDIT_FIELD', field, value });
  }

  useTextMode(): void {
    this.dispatch({ type: 'SET_INPUT_MODE', mode: 'text' });
  }

  sendTyped(text: string): void {
    const value = text.trim();
    if (!value) return;
    this.startTurn(value);
    this.dispatch({ type: 'TYPED_TEXT', text: value });
  }

  async listen(): Promise<void> {
    // The record button stays usable in text mode: an automatic text fallback
    // only covers the question that was not understood.
    if (this.disposed) return;

    if (this.speech.isSpeaking) {
      this.speech.stopSpeaking();
      this.callbacks.onSpeaking(false);
      return;
    }

    if (!this.speech.canListen) {
      // F10: no microphone or speech API in this browser.
      this.dispatch({ type: 'API_ERROR', endpoint: 'speech', code: 'MIC_DENIED' });
      return;
    }

    this.callbacks.onListening(true);
    this.callbacks.onThinking(false);

    try {
      const result = await this.speech.listen();
      this.callbacks.onListening(false);
      this.callbacks.onEngine(this.speech.engineName);

      if (!result.text || (result.confidence !== undefined && result.confidence < 0.4)) {
        this.dispatch({ type: 'RECOGNITION_FAILED' });
        return;
      }

      this.startTurn(result.text);
      this.dispatch({ type: 'TRANSCRIPT', text: result.text, confidence: result.confidence });
    } catch (error) {
      this.callbacks.onListening(false);
      if (error instanceof SpeechError) {
        if (error.code === 'FAILED_OVER') return;
        if (error.code === 'CANCELLED') return;
        if (error.code === 'MIC_DENIED') {
          this.dispatch({ type: 'API_ERROR', endpoint: 'speech', code: 'MIC_DENIED' });
          return;
        }
      }
      this.dispatch({ type: 'RECOGNITION_FAILED' });
    }
  }

  stopListening(): void {
    this.speech.stopListening();
  }

  stopSpeaking(): void {
    this.speech.stopSpeaking();
    this.callbacks.onSpeaking(false);
  }

  dispose(): void {
    this.disposed = true;
    this.speech.stopSpeaking();
    this.speech.stopListening();
  }

  private startTurn(transcript: string): void {
    this.turnTranscript = transcript;
    this.turnSlots = {};
    this.turnStep = this.state.step;
    this.turnStart = performance.now();
    this.callbacks.onMessage({
      id: (this.messageId += 1),
      role: 'user',
      text: transcript,
      at: Date.now(),
    });
  }

  private dispatch(event: Event): void {
    if (this.disposed) return;
    const result = transition(this.state, event);
    this.state = result.state;
    this.callbacks.onState(this.state);
    this.callbacks.onThinking(result.state.busy);
    this.callbacks.onEngine(this.speech.engineName);

    if (event.type === 'NLU_RESULT') {
      this.turnSlots = event.slots;
      const spoken = result.effects.filter((effect) => effect.type === 'SPEAK');
      const code = spoken.length > 0 ? spoken[spoken.length - 1].code : `NLU_${event.intent}`;
      this.logTurn(String(code));
    }

    const run = this.effectChain.then(() => this.runEffects(result.effects));
    this.effectChain = run.catch(() => undefined);
  }

  private async runEffects(effects: Effect[]): Promise<void> {
    for (const effect of effects) {
      if (this.disposed) return;
      switch (effect.type) {
        case 'SPEAK': {
          const text = sayCode(effect.code, effect.values);
          this.callbacks.onMessage({
            id: (this.messageId += 1),
            role: 'agent',
            text,
            code: effect.code,
            at: Date.now(),
          });
          this.speakChain = this.speakChain
            .then(async () => {
              this.callbacks.onSpeaking(true);
              await this.speech.speak(text);
              this.callbacks.onSpeaking(false);
            })
            .catch(() => {
              this.callbacks.onSpeaking(false);
            });
          break;
        }
        case 'CALL_NLU':
          await this.callNlu(effect.utterance);
          break;
        case 'CALL_API':
          await this.callApi(effect);
          break;
        case 'SET_INPUT_MODE':
          this.callbacks.onFocusField(undefined);
          break;
        case 'SET_SPEECH_ENGINE':
          this.callbacks.onEngine(effect.engine);
          break;
        case 'FOCUS_FIELD':
          this.callbacks.onFocusField(effect.field);
          break;
        default:
          break;
      }
    }
  }

  private async callNlu(utterance: string): Promise<void> {
    try {
      const response = await fetch('/api/nlu', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId: this.sessionId,
          step: this.turnStep,
          utterance,
          passengerField: this.state.passengerField,
          rulesOnly: this.state.nluRulesOnly,
        }),
        signal: AbortSignal.timeout(12000),
      });
      const body = (await response.json()) as {
        ok?: boolean;
        code?: string;
        intent?: string;
        slots?: Record<string, unknown>;
        confidence?: number;
        data?: {
          intent?: string;
          slots?: Record<string, unknown>;
          confidence?: number;
        };
      };
      if (!response.ok || body.ok === false) {
        this.dispatch({
          type: 'API_ERROR',
          endpoint: 'nlu',
          code: body.code ?? 'NLU_UNAVAILABLE',
        });
        return;
      }
      // The API wraps successful payloads as { ok: true, data: ... }.
      const payload = body.data ?? body;
      this.dispatch({
        type: 'NLU_RESULT',
        intent: String(payload.intent ?? 'unclear'),
        slots: payload.slots ?? {},
        confidence: Number(payload.confidence ?? 0),
      });
    } catch {
      this.dispatch({ type: 'API_ERROR', endpoint: 'nlu', code: 'NLU_UNAVAILABLE' });
    }
  }

  private async callApi(effect: Extract<Effect, { type: 'CALL_API' }>): Promise<void> {
    const body = effect.body ?? {};
    let url = '';
    let init: RequestInit = { method: 'GET' };

    try {
      switch (effect.endpoint) {
        case 'stations/resolve':
          url = `/api/stations/resolve?q=${encodeURIComponent(String(body.q ?? ''))}`;
          break;
        case 'dates/parse':
          url = `/api/dates/parse?q=${encodeURIComponent(String(body.q ?? ''))}`;
          break;
        case 'trains/search':
          url = `/api/trains/search?from=${encodeURIComponent(String(body.from ?? ''))}&to=${encodeURIComponent(
            String(body.to ?? '')
          )}&date=${encodeURIComponent(String(body.date ?? ''))}`;
          break;
        case 'passenger/validate':
          url = '/api/passenger/validate';
          init = {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
          };
          break;
        case 'bookings/draft':
          url = '/api/bookings/draft';
          init = {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
          };
          break;
        case 'bookings/confirm':
          url = `/api/bookings/${Number(body.bookingId)}/confirm`;
          init = {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ token: body.token, explicit: body.explicit }),
          };
          break;
        case 'bookings/pay':
          url = `/api/bookings/${Number(body.bookingId)}/pay`;
          init = { method: 'POST' };
          break;
        case 'bookings/ticket':
          url = `/api/bookings/${Number(body.bookingId)}/ticket`;
          break;
        default:
          return;
      }

      const response = await fetch(url, { ...init, signal: AbortSignal.timeout(15000) });
      const data = (await response.json()) as {
        ok?: boolean;
        code?: string;
        field?: string;
        data?: unknown;
      };

      if (!response.ok || data.ok === false) {
        this.dispatch({
          type: 'API_ERROR',
          endpoint: effect.endpoint,
          code: data.code ?? 'REQUEST_FAILED',
          field: data.field,
        });
        return;
      }

      this.dispatch({ type: 'API_RESULT', endpoint: effect.endpoint, data: data.data });
    } catch {
      this.dispatch({ type: 'API_ERROR', endpoint: effect.endpoint, code: 'NETWORK' });
    }
  }

  private logTurn(responseCode: string): void {
    if (!this.turnTranscript) return;
    const latency = this.turnStart ? Math.round(performance.now() - this.turnStart) : 0;
    const record = {
      sessionId: this.sessionId,
      step: this.turnStep,
      transcript: this.turnTranscript,
      extracted: this.turnSlots,
      responseCode,
      speechEngine: this.speech.engineName,
      latencyMs: latency,
      outcome: responseCode.startsWith('ERR_') ? 'failure' : 'success',
    };
    this.turnTranscript = '';
    void fetch('/api/events', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(record),
    }).catch(() => undefined);
  }
}
