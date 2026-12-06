import { useState } from 'react';
import type { ScriptRunResult } from '../contexts/DslContext';
import { statePathText } from './state-path-text';
import { panel } from './panel-style';
import type { ScriptEvent } from '@dnd-language/evaluation/dnd-dsl-commands';

type EventNode = ScriptEvent & { children?: EventNode[] };

/** Rebuilds the flat, depth-tagged `events` list into a tree, so a `trigger`'s own
 *  cascade (writes/prints, and any triggers it fires in turn) nests under it instead
 *  of reading as a flat list with no link back to what caused it. See `ScriptEvent`'s
 *  doc comment (`dnd-dsl-commands.ts`) for how `depth` encodes this unambiguously. */
function buildEventTree(events: ScriptEvent[]): EventNode[] {
  const root: EventNode[] = [];
  const openTriggers: EventNode[] = []; // openTriggers[d] = the open trigger/handler node at depth d+1
  for (const e of events) {
    const opensCascade = e.kind === 'trigger' || e.kind === 'handler';
    const node: EventNode = opensCascade ? { ...e, children: [] } : { ...e };
    const targetDepth = opensCascade ? e.depth - 1 : e.depth;
    openTriggers.length = Math.max(0, targetDepth);
    const parent = openTriggers.length === 0 ? root : openTriggers[openTriggers.length - 1].children!;
    parent.push(node);
    if (opensCascade) openTriggers.push(node);
  }
  return root;
}

/** An operator that gave nothing although its operands are values: why, in which expression, where. */
export function WarningLine({ warning }: { warning: Extract<ScriptEvent, { kind: 'warning' }> }) {
  return (
    <div style={{ color: 'var(--warn)' }}>
      <span aria-hidden="true">&#9888; </span>
      {warning.message}
      {warning.expression && <>: <span className="tok-variable">{warning.expression}</span></>}
      {warning.at && <span style={{ color: 'var(--fg-secondary)' }}> ({warning.at})</span>}
    </div>
  );
}

/** One row of script output. A `trigger` row is a disclosure toggle over its own
 *  cascade, expanded by default. */
function EventRow({ node }: { node: EventNode }) {
  const [expanded, setExpanded] = useState(true);
  const [pretty, setPretty] = useState(false);

  if (node.kind === 'print') {
    const expandable = typeof node.value === 'object' && node.value !== null && Object.keys(node.value).length > 0;
    return (
      <div>
        <div
          onClick={() => expandable && setPretty(v => !v)}
          style={{ display: 'flex', alignItems: 'center', gap: 4, cursor: expandable ? 'pointer' : 'default' }}
        >
          <span style={{ color: 'var(--fg-secondary)', fontSize: 10, width: 10, display: 'inline-block' }}>
            {expandable ? (pretty ? '▾' : '▸') : ''}
          </span>
          <span style={{ color: 'var(--fg-secondary)' }}>print </span>
          {!pretty && <span className="tok-number">{JSON.stringify(node.value)}</span>}
        </div>
        {pretty && (
          <pre className="tok-number" style={{ margin: '2px 0 4px 14px', fontFamily: 'inherit', fontSize: 'inherit' }}>
            {JSON.stringify(node.value, null, 2)}
          </pre>
        )}
      </div>
    );
  }
  if (node.kind === 'warning') {
    return <WarningLine warning={node} />;
  }
  if (node.kind === 'write') {
    return (
      <div>
        <span style={{ color: 'var(--fg-secondary)' }}>set </span>
        <span className="tok-variable">{statePathText(node.path)}</span>
        <span style={{ color: 'var(--fg-secondary)' }}> = </span>
        <span className="tok-number">{JSON.stringify(node.value)}</span>
      </div>
    );
  }

  const hasChildren = !!node.children?.length;
  return (
    <div>
      <div
        onClick={() => hasChildren && setExpanded(v => !v)}
        style={{ display: 'flex', alignItems: 'center', gap: 4, cursor: hasChildren ? 'pointer' : 'default' }}
      >
        <span style={{ color: 'var(--fg-secondary)', fontSize: 10, width: 10, display: 'inline-block' }}>
          {hasChildren ? (expanded ? '▾' : '▸') : ''}
        </span>
        {node.kind === 'handler' ? (
          <span className="tok-variable">{node.label}</span>
        ) : (
          <>
            <span className="tok-variable">{node.eventName}</span>
            <span style={{ color: 'var(--fg-secondary)' }}> event triggered</span>
          </>
        )}
      </div>
      {hasChildren && expanded && (
        <div style={{ marginLeft: 14, paddingLeft: 8, borderLeft: '1px solid var(--bd-soft)' }}>
          {node.children!.map((child, i) => <EventRow key={i} node={child} />)}
        </div>
      )}
    </div>
  );
}

/** The log of one run: prints, writes and triggers as a tree. Without a `height` it takes its content's. */
export default function ScriptOutput({ result, height }: { result: ScriptRunResult; height?: number }) {
  if (!result.ok) {
    return (
      <pre style={{ ...panel, margin: 0, padding: 10, color: 'var(--error)', whiteSpace: 'pre-wrap', height, overflow: 'auto' }}>
        {result.error}
      </pre>
    );
  }
  const events = result.events ?? [];
  const hasReturn = result.returnValue !== undefined;
  return (
    <div style={{ ...panel, padding: 10, height, overflow: 'auto' }}>
      {buildEventTree(events).map((node, i) => <EventRow key={i} node={node} />)}
      {hasReturn && (
        <div style={{ marginTop: events.length ? 8 : 0 }}>
          <span style={{ color: 'var(--fg-secondary)' }}>returned </span>
          <span className="tok-number">{JSON.stringify(result.returnValue)}</span>
        </div>
      )}
      {!hasReturn && events.length === 0 && (
        <span style={{ color: 'var(--fg-secondary)' }}>ok, no changes</span>
      )}
    </div>
  );
}
