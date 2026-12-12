import { useContext, useEffect } from 'react';
import { DslContext } from '../contexts/DslContext';
import ScriptOutput from './ScriptOutput';
import { formatClock } from '@dnd-language/evaluation/dnd-dsl-clock';

function gameTime(rounds: number): string {
  const { days, hours, minutes } = formatClock(rounds);
  return `Day ${days}, ${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
}

/** Shows or hides the panel; while hidden it counts what has not been read. */
export function LogToggle({ shown, onToggle }: { shown: boolean; onToggle: () => void }) {
  const { runLog: { unread, unreadWarnings } } = useContext(DslContext);
  return (
    <button type="button" className="view-btn" aria-pressed={shown} onClick={onToggle}>
      Log
      {!shown && unread > 0 && (
        <span className="cnt" style={unreadWarnings ? { background: 'var(--warn)', color: 'var(--bg-panel)' } : undefined} title={unreadWarnings ? 'Has warnings' : undefined}>
          {unread}
        </span>
      )}
    </button>
  );
}

/** The session's run log as a side panel; any page can place it. */
export default function RunLogPanel() {
  const { runLog: { entries, markSeen } } = useContext(DslContext);

  // Being on screen is what makes an entry read.
  useEffect(() => { markSeen(); }, [entries, markSeen]);

  return (
    <aside className="run-log" aria-label="Run log">
      <div className="pane-hd">
        <div className="pane-tabs"><span className="pane-tab active">Run log</span></div>
      </div>
      <div className="run-log-body">
        {entries.length === 0 && <div className="npc-stub">Nothing has run yet.</div>}
        {entries.map(entry => (
          <div key={entry.id} className="run-log-entry">
            <div className="run-log-time">{gameTime(entry.clock)}</div>
            <ScriptOutput result={{ ok: true, events: entry.events }} />
          </div>
        ))}
      </div>
    </aside>
  );
}
