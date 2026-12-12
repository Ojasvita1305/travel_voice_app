'use client';

import { MicIcon, StopIcon } from './Icons';

interface Props {
  listening: boolean;
  thinking: boolean;
  speaking: boolean;
  disabled?: boolean;
  onClick: () => void;
}

/** One-tap record button, visible on every step, with text as well as colour. */
export function VoiceButton({ listening, thinking, speaking, disabled, onClick }: Props) {
  const label = listening
    ? 'Listening'
    : thinking
      ? 'Thinking'
      : speaking
        ? 'Speaking'
        : 'Tap to speak';

  const sub = listening
    ? 'Tap again to stop'
    : thinking
      ? 'Working on your answer'
      : speaking
        ? 'Tap to interrupt the agent'
        : 'Or type your answer below';

  return (
    <>
      <button
        type="button"
        className={`voice-btn ${listening ? 'listening' : ''} ${thinking && !listening ? 'processing' : ''}`}
        onClick={onClick}
        disabled={disabled}
        aria-label={`${label}. ${sub}.`}
        aria-pressed={listening}
      >
        {thinking && !listening ? (
          <span className="spinner" aria-hidden />
        ) : listening || speaking ? (
          <StopIcon width={22} height={22} />
        ) : (
          <MicIcon width={24} height={24} />
        )}
      </button>
      <div className="voice-meta">
        <span className="voice-label" aria-live="polite">
          {label}
        </span>
        <span className="voice-sub">{sub}</span>
      </div>
    </>
  );
}
