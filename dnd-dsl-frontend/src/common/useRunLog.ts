import { useCallback, useRef, useState } from 'react';
import type { CommandResponse, ScriptEvent } from '@dnd-language/evaluation/dnd-dsl-commands';

export type RunLogEntry = { id: number; clock: number; events: ScriptEvent[] };

const MAX_ENTRIES = 50;

/** Decides which command logs are kept in the run log. */
function isLogWorthy(events: ScriptEvent[]): boolean {
  
  //We might filter out the logging events later.
  return events.length > 0;
}

/** What has run this session, newest first. */
export function useRunLog() {
  const [entries, setEntries] = useState<RunLogEntry[]>([]);
  const [seenId, setSeenId] = useState(0);
  const lastId = useRef(0);

  const record = (response: CommandResponse) => {
    const { events } = response;
    if (!events || !isLogWorthy(events)) return;
    const clock = (response.worldState as { clock?: number }).clock ?? 0;
    const entry = { id: ++lastId.current, clock, events };
    setEntries(previous => [entry, ...previous].slice(0, MAX_ENTRIES));
  };

  const clear = () => setEntries([]);
  const markSeen = useCallback(() => setSeenId(lastId.current), []);
  const unreadEntries = entries.filter(entry => entry.id > seenId);
  const unread = unreadEntries.length;
  const unreadWarnings = unreadEntries.some(entry => entry.events.some(e => e.kind === 'warning'));

  return { entries, unread, unreadWarnings, record, clear, markSeen };
}
