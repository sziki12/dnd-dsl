import { useCallback, useContext, useEffect, useMemo, useState } from 'react';
import PlayArrowIcon from '@mui/icons-material/PlayArrow';
import SaveOutlinedIcon from '@mui/icons-material/SaveOutlined';
import CloseIcon from '@mui/icons-material/Close';
import { DslContext, type ScriptRunResult } from '../contexts/DslContext';
import { ScriptStateContext, type ScriptHistoryItem } from '../contexts/ScriptStateContext';
import { useScriptEditor } from '../common/useScriptEditor';
import { useResizablePane } from '../common/useResizablePane';
import ScriptOutput from '../common/ScriptOutput';
import RunLogPanel, { LogToggle } from '../common/RunLogPanel';
import { useStoredValue } from '../common/useStoredValue';
import { panel } from '../common/panel-style';
import type { ScriptEvent } from '@dnd-language/evaluation/dnd-dsl-commands';

const HEADER_LINE = /^\s*reference\s+world\b.*$/m;

/** "2 print · 1 write · 1 trigger" - a one-line count of a run's events, for the
 *  history sidebar. Empty string when there's nothing to summarize. */
function summarizeEvents(events?: ScriptEvent[]): string {
  if (!events?.length) return '';
  const counts = { print: 0, write: 0, trigger: 0, handler: 0, warning: 0 };
  for (const e of events) counts[e.kind]++;
  const plural = (n: number, label: string) => `${n} ${label}${n === 1 ? '' : 's'}`;
  return (['print', 'write', 'trigger', 'handler', 'warning'] as const)
    .filter(kind => counts[kind] > 0)
    .map(kind => plural(counts[kind], kind))
    .join(' · ');
}

/** A draggable divider - `axis: 'row'` for a horizontal split (drag up/down),
 *  `'col'` for a vertical one (drag left/right). */
function ResizeHandle({ axis, onMouseDown }: { axis: 'row' | 'col'; onMouseDown: (e: React.MouseEvent) => void }) {
  return (
    <div
      onMouseDown={onMouseDown}
      style={{
        flexShrink: 0,
        cursor: axis === 'row' ? 'ns-resize' : 'ew-resize',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        ...(axis === 'row' ? { height: 8, width: '100%' } : { width: 8, height: '100%' }),
      }}
    >
      <div style={{ background: 'var(--bd-divider)', ...(axis === 'row' ? { width: '100%', height: 1 } : { height: '100%', width: 1 }) }} />
    </div>
  );
}

export default function ScriptView() {
  const { worldState, adventure, world, runScript } = useContext(DslContext);
  const scriptState = useContext(ScriptStateContext);
  const worldName = worldState?.World?.name;
  const header = useMemo(() => (worldName ? `reference world "${worldName}"\n\n` : ''), [worldName]);

  // Restore the page state stashed on the last navigation away (same world only).
  const restored = useMemo(() => {
    const s = scriptState.readState();
    return s.world === world ? s : null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<ScriptRunResult | null>(restored?.result ?? null);
  const [history, setHistory] = useState<ScriptHistoryItem[]>(restored?.history ?? []);

  // Which history entry (if any) the editor currently mirrors exactly - drives the
  // sidebar highlight. Restored by matching the restored result back to its entry
  // (same object, since ScriptStateContext is ref-backed, not serialized).
  const [selectedIndex, setSelectedIndex] = useState<number | null>(() => {
    if (!restored?.result) return null;
    const idx = (restored.history ?? []).findIndex(h => h.result === restored.result);
    return idx === -1 ? null : idx;
  });

  // Any edit that leaves the text no longer matching the selected entry's source
  // clears the highlight - editing forks away from that historical run rather than
  // "amending" it; the next Run always appends a fresh entry (below), which becomes
  // the new selection.
  const persistSource = useCallback(
    (text: string) => {
      scriptState.writeState({ world, source: text });
      setSelectedIndex(prev => (prev !== null && history[prev]?.source !== text ? null : prev));
    },
    [scriptState, world, history],
  );

  const { containerRef, getValue, setValue, ready } = useScriptEditor(
    adventure,
    world,
    restored?.source || header,
    persistSource,
  );

  // Dragged sizes persist across visits (localStorage) - the handle sits on the
  // output panel's top edge and the history sidebar's left edge, so both grow
  // toward 'up'/'left'.
  const [outputHeight, onOutputHandleDown] = useResizablePane('dnd-dsl-script-output-h', 180, { min: 80, max: 600, direction: 'up' });
  const [historyWidth, onHistoryHandleDown] = useResizablePane('dnd-dsl-script-history-w', 220, { min: 140, max: 480, direction: 'left' });

  const [log, setLog] = useStoredValue('dnd-dsl-script-log', 'shown');
  const showLog = log !== 'hidden';

  useEffect(() => {
    scriptState.writeState({ world, history, result });
  }, [scriptState, world, history, result]);

  const run = async () => {
    if (running || !ready) return;
    const source = getValue();
    if (source.replace(HEADER_LINE, '').trim().length === 0) {
      setResult({ ok: false, error: 'Write a statement below the header.' });
      return;
    }
    setRunning(true);
    const res = await runScript(source);
    setRunning(false);
    setResult(res);
    setHistory(prev => [{ source, result: res }, ...prev].slice(0, 20));
    setSelectedIndex(0);
  };

  // Stashes the current text as a history entry without running it - lets you park
  // a draft, flip through older entries, and come back to keep writing it later.
  const saveDraft = () => {
    const source = getValue();
    if (source.replace(HEADER_LINE, '').trim().length === 0) return;
    setHistory(prev => [{ source, result: null }, ...prev].slice(0, 20));
    setSelectedIndex(0);
    setResult(null);
  };

  // Only drafts are deletable - a run's entry is the record of what actually
  // happened, same as the rest of the history list.
  const deleteDraft = (i: number) => {
    setHistory(prev => prev.filter((_, idx) => idx !== i));
    setSelectedIndex(prev => {
      if (prev === null || prev === i) return null;
      return prev > i ? prev - 1 : prev;
    });
  };

  return (
    <div style={{ height: '100%', display: 'flex', background: 'var(--bg-editor)', color: 'var(--fg-primary)' }}>
      <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column' }}>
        <div className="pane-hd">
          <div className="pane-tabs"><span className="pane-tab active">Script</span></div>
          <div className="view-controls" style={{ marginLeft: 'auto' }}>
            <LogToggle shown={showLog} onToggle={() => setLog(showLog ? 'hidden' : 'shown')} />
          </div>
        </div>

        <div style={{ display: 'flex', flex: 1, minHeight: 0 }}>
          <div style={{ flex: 1, display: 'flex', flexDirection: 'column', padding: 12, gap: 8, minWidth: 0 }}>
            <div
              ref={containerRef}
              onKeyDownCapture={e => {
                if (e.ctrlKey && e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); void run(); }
              }}
              style={{ ...panel, flex: 1, minHeight: 80, overflow: 'hidden', padding: 0 }}
            />
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <button
                onClick={() => void run()}
                disabled={running || !ready || !worldName}
                style={{
                  display: 'inline-flex', alignItems: 'center', gap: 4,
                  background: 'var(--accent)', color: '#fff', border: 'none', borderRadius: 3,
                  padding: '4px 12px', fontSize: 12, cursor: running || !ready ? 'default' : 'pointer',
                  opacity: running || !ready || !worldName ? 0.5 : 1,
                }}
              >
                <PlayArrowIcon style={{ fontSize: 16 }} />
                {running ? 'Running…' : 'Run'}
              </button>
              <button
                onClick={saveDraft}
                disabled={!ready}
                title="Save the current script to history without running it"
                style={{
                  display: 'inline-flex', alignItems: 'center', gap: 4,
                  background: 'transparent', color: 'var(--fg-primary)', border: '1px solid var(--bd-soft)', borderRadius: 3,
                  padding: '4px 12px', fontSize: 12, cursor: !ready ? 'default' : 'pointer',
                  opacity: !ready ? 0.5 : 1,
                }}
              >
                <SaveOutlinedIcon style={{ fontSize: 16 }} />
                Save
              </button>
              <span style={{ color: 'var(--fg-secondary)', fontSize: 11 }}>Ctrl+Enter to run script | Ctrl+Space for suggestions</span>
            </div>

            {result && (
              <>
                <ResizeHandle axis="row" onMouseDown={onOutputHandleDown} />
                <ScriptOutput result={result} height={outputHeight} />
              </>
            )}
          </div>

          {history.length > 0 && (
            <ResizeHandle axis="col" onMouseDown={onHistoryHandleDown} />
          )}
          {history.length > 0 && (
            <div style={{ width: historyWidth, flexShrink: 0, overflow: 'auto', padding: 8 }}>
              <div style={{ color: 'var(--fg-secondary)', fontSize: 11, marginBottom: 6 }}>History</div>
              {history.map((h, i) => {
                const isDraft = h.result === null;
                const summary = h.result?.ok ? summarizeEvents(h.result.events) : '';
                const isSelected = i === selectedIndex;
                return (
                  <div
                    key={i}
                    role="button"
                    tabIndex={0}
                    onClick={() => { setValue(h.source); setResult(h.result); setSelectedIndex(i); }}
                    onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { setValue(h.source); setResult(h.result); setSelectedIndex(i); } }}
                    title={h.source}
                    style={{
                      position: 'relative', width: '100%', textAlign: 'left', marginBottom: 4,
                      background: isSelected ? 'var(--bg-selection)' : 'transparent',
                      border: `1px solid ${isSelected ? 'var(--accent)' : 'var(--bd-soft)'}`,
                      borderRadius: 3,
                      color: h.result === null ? 'var(--fg-secondary)' : h.result.ok ? 'var(--fg-primary)' : 'var(--error)',
                      fontFamily: 'var(--font-mono)', fontSize: 11, padding: '4px 6px', cursor: 'pointer',
                      boxSizing: 'border-box',
                    }}
                  >
                    <div style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', paddingRight: isDraft ? 16 : 0 }}>
                      {h.source.replace(HEADER_LINE, '').trim().split('\n')[0] || '(empty)'}
                    </div>
                    {isDraft ? (
                      <div style={{ color: 'var(--fg-muted)', fontSize: 10, marginTop: 2, fontStyle: 'italic' }}>draft - not run</div>
                    ) : summary && (
                      <div style={{ color: 'var(--fg-secondary)', fontSize: 10, marginTop: 2 }}>{summary}</div>
                    )}
                    {isDraft && (
                      <button
                        onClick={e => { e.stopPropagation(); deleteDraft(i); }}
                        title="Delete this draft"
                        style={{
                          position: 'absolute', top: 3, right: 3,
                          display: 'flex', alignItems: 'center', justifyContent: 'center',
                          width: 16, height: 16, padding: 0,
                          background: 'transparent', border: 'none', borderRadius: 3,
                          color: 'var(--fg-muted)', cursor: 'pointer',
                        }}
                      >
                        <CloseIcon style={{ fontSize: 13 }} />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
      {showLog && <RunLogPanel />}
    </div>
  );
}
