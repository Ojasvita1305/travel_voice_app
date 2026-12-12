import type { SessionState } from '@/lib/stateMachine';
import type { Step } from '@/lib/types';

const STEPS: Array<{ label: string; match: Step[] }> = [
  { label: 'Intent', match: ['INTENT'] },
  { label: 'Stations', match: ['BOARDING', 'DESTINATION'] },
  { label: 'Date', match: ['DATE'] },
  { label: 'Train', match: ['RESULTS', 'SELECTION'] },
  { label: 'Passenger', match: ['PASSENGER'] },
  { label: 'Review', match: ['REVIEW'] },
  { label: 'Payment', match: ['PAYMENT'] },
  { label: 'Ticket', match: ['TICKET'] },
];

export function stepIndex(step: Step): number {
  const index = STEPS.findIndex((entry) => entry.match.includes(step));
  return index < 0 ? 0 : index;
}

export function Stepper({ state }: { state: SessionState }) {
  const current = stepIndex(state.step);

  return (
    <nav className="stepper" aria-label="Booking steps">
      {STEPS.map((entry, index) => {
        const status = index === current ? 'active' : index < current ? 'done' : '';
        return (
          <div key={entry.label} style={{ display: 'flex', alignItems: 'center' }}>
            <span
              className={`step ${status}`}
              aria-current={index === current ? 'step' : undefined}
            >
              <span className="step-num">{index < current ? '✓' : index + 1}</span>
              <span className="step-label">{entry.label}</span>
            </span>
            {index < STEPS.length - 1 && <span className="step-sep" aria-hidden />}
          </div>
        );
      })}
    </nav>
  );
}
