'use client';

import { useEffect, useRef, useState } from 'react';
import { ConversationPanel } from '@/components/ConversationPanel';
import { ArrowRightIcon, CheckIcon, TrainIcon } from '@/components/Icons';
import { SharedScreen, type ButtonPayload } from '@/components/SharedScreen';
import { AgentSession, type ChatMessage } from '@/lib/agentClient';
import { initialState, type EditField, type SessionState } from '@/lib/stateMachine';
import type { Event } from '@/lib/stateMachine';

type ButtonName = Extract<Event, { type: 'BUTTON' }>['name'];

export default function Page() {
  const [state, setState] = useState<SessionState>(initialState);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [listening, setListening] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [thinking, setThinking] = useState(false);
  const [engine, setEngine] = useState<'groq' | 'browser'>('groq');
  const [user, setUser] = useState<{ id: number; name: string } | null>(null);
  const [focusField, setFocusField] = useState<string | undefined>(undefined);
  const [loggingIn, setLoggingIn] = useState(false);
  const sessionRef = useRef<AgentSession | null>(null);

  useEffect(() => {
    const session = new AgentSession({
      onState: setState,
      onMessage: (message) => setMessages((previous) => [...previous, message]),
      onListening: setListening,
      onSpeaking: setSpeaking,
      onThinking: setThinking,
      onEngine: setEngine,
      onFocusField: setFocusField,
      onUser: setUser,
    });
    sessionRef.current = session;
    return () => {
      session.dispose();
      sessionRef.current = null;
    };
  }, []);

  const login = async () => {
    setLoggingIn(true);
    await sessionRef.current?.login();
    setLoggingIn(false);
  };

  const send = (name: ButtonName, payload?: ButtonPayload) => {
    sessionRef.current?.button(name, payload);
  };

  const edit = (field: EditField, value: string) => {
    sessionRef.current?.editField(field, value);
  };

  const toggleVoice = () => {
    if (listening) sessionRef.current?.stopListening();
    else if (speaking) sessionRef.current?.stopSpeaking();
    else void sessionRef.current?.listen();
  };

  const header = (
    <header className="topbar">
      <div className="brand">
        <span className="brand-mark" aria-hidden>
          <TrainIcon width={22} height={22} />
        </span>
        <span className="brand-text">
          <span className="brand-name">Travelbytrain</span>
          <span className="brand-tag">Say where you’re going. We’ll find the train.</span>
        </span>
      </div>
      <span className="demo-notice">
        <span className="demo-dot" aria-hidden />
        Demo · all data simulated · do not enter real personal details
      </span>
      {user && (
        <span className="user-chip">
          <span className="user-avatar" aria-hidden>
            {user.name.slice(0, 1).toUpperCase()}
          </span>
          {user.name}
        </span>
      )}
    </header>
  );

  if (state.step === 'LOGIN') {
    return (
      <div className="app">
        {header}
        <main className="login-wrap">
          <div className="login-card">
            <div className="login-main">
              <div className="login-kicker">Prototype v1.0 · voice first</div>
              <h1 className="login-title">
                Say where you’re going.
                <br />
                We’ll find the train.
              </h1>
              <p className="login-sub">
                Book one train ticket by speaking. The agent asks one question at a time and fills
                a shared screen as you talk. Nothing is booked or charged without your explicit
                confirmation.
              </p>
              <button className="login-btn" onClick={login} disabled={loggingIn}>
                {loggingIn ? 'Starting…' : 'Continue as demo traveller'}
                <ArrowRightIcon width={17} height={17} />
              </button>

              <ul className="login-points">
                <li>
                  <CheckIcon width={15} height={15} />
                  One question at a time, with a one-tap record button on every step.
                </li>
                <li>
                  <CheckIcon width={15} height={15} />
                  Say it and see it: every captured field appears live and can be edited by hand.
                </li>
                <li>
                  <CheckIcon width={15} height={15} />
                  Fails clearly: every problem starts with “Sorry” and offers a way forward.
                </li>
              </ul>
            </div>

            <div className="login-aside">
              <div>
                <div className="login-kicker" style={{ color: '#e8a33d' }}>
                  The demo in three moves
                </div>
                <h2 className="aside-title">A phone-first booking, hands free</h2>
              </div>
              <ol className="aside-list">
                <li>
                  <span className="aside-num">1</span>
                  <span>Say “ticket booking”, then the stations and the date.</span>
                </li>
                <li>
                  <span className="aside-num">2</span>
                  <span>Pick a train and class by voice or tap, then give passenger details.</span>
                </li>
                <li>
                  <span className="aside-num">3</span>
                  <span>Confirm, tap the demo payment, download the watermarked ticket.</span>
                </li>
              </ol>
              <p className="aside-note">
                Indore Junction ↔ Mumbai Central · four sample trains · one passenger · ₹0 to run.
                Speech is transcribed by Groq, with the browser voice as automatic fallback.
              </p>
            </div>
          </div>
        </main>
        <p className="site-foot">
          All train, fare, passenger and payment data in this prototype is simulated and not
          valid for travel.
        </p>
      </div>
    );
  }

  return (
    <div className="app">
      {header}
      <main className="shell">
        <ConversationPanel
          state={state}
          messages={messages}
          listening={listening}
          thinking={thinking}
          speaking={speaking}
          engine={engine}
          focusField={focusField}
          onListen={toggleVoice}
          onTyped={(text) => sessionRef.current?.sendTyped(text)}
          onUseText={() => sessionRef.current?.useTextMode()}
        />
        <SharedScreen state={state} onButton={send} onEdit={edit} />
      </main>
      <p className="site-foot">
        Travelbytrain prototype · all train, fare and payment data is simulated · nothing here is
        valid for travel.
      </p>
    </div>
  );
}
