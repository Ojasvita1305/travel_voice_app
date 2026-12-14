'use client';

import { useEffect, useRef, useState } from 'react';
import type { ChatMessage } from '@/lib/agentClient';
import type { SessionState } from '@/lib/stateMachine';
import { ChatIcon } from './Icons';
import { VoiceButton } from './VoiceButton';

interface Props {
  state: SessionState;
  messages: ChatMessage[];
  listening: boolean;
  thinking: boolean;
  speaking: boolean;
  engine: 'groq' | 'browser';
  focusField?: string;
  onListen: () => void;
  onTyped: (text: string) => void;
  onUseText: () => void;
}

export function ConversationPanel({
  state,
  messages,
  listening,
  thinking,
  speaking,
  engine,
  onListen,
  onTyped,
  onUseText,
}: Props) {
  const logRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState('');

  useEffect(() => {
    const node = logRef.current;
    if (node) node.scrollTop = node.scrollHeight;
  }, [messages, thinking]);

  useEffect(() => {
    if (state.inputMode === 'text') inputRef.current?.focus();
  }, [state.inputMode, state.passengerField, state.step]);

  const lastAgent = [...messages].reverse().find((message) => message.role === 'agent');
  const textMode = state.inputMode === 'text';

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    const value = draft.trim();
    if (!value) return;
    onTyped(value);
    setDraft('');
  };

  return (
    <aside className="panel conversation" aria-label="Conversation">
      <div className="panel-head">
        <div>
          <span className="eyebrow">Voice assistant</span>
          <h2 className="panel-title">Conversation</h2>
        </div>
        <span className={`engine-badge ${engine}`} title="Speech engine in use this session">
          <span className="dot" aria-hidden />
          {engine === 'groq' ? 'Groq voice' : 'Browser voice'}
        </span>
      </div>

      <div className="chat-log" ref={logRef} aria-live="polite" aria-relevant="additions">
        {messages.length === 0 && (
          <div className="msg agent">
            <span className="msg-meta">Travelbytrain</span>
            Say where you are going. The agent asks one question at a time and fills the screen
            as you speak.
          </div>
        )}

        {messages.map((message) => (
          <div
            key={message.id}
            className={`msg ${message.role} ${
              message.role === 'agent' && message.id === lastAgent?.id ? 'latest' : ''
            }`}
          >
            <span className="msg-meta">
              {message.role === 'agent' ? 'Agent' : 'You'}
            </span>
            {message.text}
          </div>
        ))}

        {thinking && (
          <div className="msg agent" aria-label="Agent is thinking">
            <span className="msg-meta">Agent</span>
            <span className="typing" aria-hidden>
              <span />
              <span />
              <span />
            </span>
          </div>
        )}
      </div>

      {textMode ? (
        <form className="type-row" onSubmit={submit}>
          <input
            ref={inputRef}
            className="text-input"
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            placeholder="Type your answer and press Enter"
            aria-label="Type your answer"
            autoComplete="off"
          />
          <button type="submit" className="send-btn" disabled={!draft.trim()}>
            Send
          </button>
        </form>
      ) : (
        <button type="button" className="type-toggle" onClick={onUseText}>
          Prefer typing? Switch to text input
        </button>
      )}

      <div className="voice-dock">
        <VoiceButton
          listening={listening}
          thinking={thinking}
          speaking={speaking}
          onClick={onListen}
        />
      </div>

      {textMode && !state.autoTextMode && (
        <p className="hint" style={{ padding: '0 16px 12px', margin: 0 }}>
          <ChatIcon width={12} height={12} style={{ verticalAlign: '-2px', marginRight: 4 }} />
          Text mode is on. The agent still speaks its replies.
        </p>
      )}

      {textMode && state.autoTextMode && (
        <p className="hint" style={{ padding: '0 16px 12px', margin: 0 }}>
          <ChatIcon width={12} height={12} style={{ verticalAlign: '-2px', marginRight: 4 }} />
          Type this answer, or tap the microphone to speak it. The next question goes back to voice.
        </p>
      )}
    </aside>
  );
}
