import { Fragment, useContext, useState, type ReactNode } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import BoltIcon from '@mui/icons-material/Bolt';
import GridViewIcon from '@mui/icons-material/GridView';
import ViewListIcon from '@mui/icons-material/ViewList';
import { DslContext } from '../contexts/DslContext';
import EntityLink from '../common/EntityLink';
import RunLogPanel, { LogToggle } from '../common/RunLogPanel';
import { useStoredValue } from '../common/useStoredValue';
import { triggeredEventNames } from '@dnd-language/evaluation/dnd-dsl-world-graph.js';
import type { SerializedEvent } from '@dnd-language/evaluation/dnd-dsl-serialized-types.js';

const LAYOUT_KEY = 'dnd-dsl-events-layout';
const LOG_KEY = 'dnd-dsl-events-log';

function TriggerButton({ name }: { name: string }) {
  const { execute } = useContext(DslContext);
  const [busy, setBusy] = useState(false);

  // The result shows up in the run log, and a refused command in the shared error toast.
  const trigger = async () => {
    setBusy(true);
    await execute({ type: 'TRIGGER_EVENT', eventName: name });
    setBusy(false);
  };

  return (
    <button type="button" className="trigger-btn" disabled={busy} aria-label={`Trigger ${name}`} onClick={() => void trigger()}>
      <BoltIcon style={{ fontSize: 16 }} />
      Trigger
    </button>
  );
}

function EventCard({ name, title, description }: { name: string; title: ReactNode; description?: string }) {
  return (
    <div className="event-card">
      <div>
        {title}
        {description && <p className="desc">{description}</p>}
      </div>
      <TriggerButton name={name} />
    </div>
  );
}

type EventListProps = { layout: string; onLayout: (layout: string) => void; logToggle: ReactNode };

function EventList({ layout, onLayout, logToggle }: EventListProps) {
  const { worldState } = useContext(DslContext);
  const [params, setParams] = useSearchParams();
  const query = params.get('q') ?? '';
  const grid = layout === 'grid';

  const events: SerializedEvent[] = worldState?.World?.events ?? [];
  const needle = query.trim().toLowerCase();
  const shown = needle
    ? events.filter(e => e.name.toLowerCase().includes(needle) || (e.description ?? '').toLowerCase().includes(needle))
    : events;

  return (
    <div className="events-main">
      <div className="pane-hd with-search">
        <div className="pane-tabs">
          <span className="pane-tab active">Events<span className="cnt">{needle ? `${shown.length}/${events.length}` : events.length}</span></span>
        </div>
        <input
          className="filter-input"
          type="search"
          placeholder="Filter by name or description"
          value={query}
          // `replace` keeps typing out of the history, so Back leaves the page instead of undoing keystrokes.
          onChange={e => setParams(e.target.value ? { q: e.target.value } : {}, { replace: true })}
        />
        <div className="view-controls">
          <button type="button" className="view-btn" title="List" aria-label="List" aria-pressed={!grid} onClick={() => onLayout('list')}>
            <ViewListIcon style={{ fontSize: 16 }} />
          </button>
          <button type="button" className="view-btn" title="Grid" aria-label="Grid" aria-pressed={grid} onClick={() => onLayout('grid')}>
            <GridViewIcon style={{ fontSize: 16 }} />
          </button>
          {logToggle}
        </div>
      </div>

      {!worldState && <div className="npc-stub">No world loaded.</div>}
      {worldState && events.length === 0 && <div className="npc-stub">No events declared in this world.</div>}
      {worldState && events.length > 0 && shown.length === 0 && <div className="npc-stub">No event matches "{query}".</div>}

      <div className={grid ? 'event-column grid' : 'event-column'}>
        {shown.map(event => (
          <EventCard
            key={event.name}
            name={event.name}
            title={<EntityLink kind="event" name={event.name} />}
            description={event.description}
          />
        ))}
      </div>
    </div>
  );
}

function EventDetail({ name, logToggle }: { name: string; logToggle: ReactNode }) {
  const { worldState } = useContext(DslContext);
  const event = worldState?.World?.events.find(e => e.name === name);
  const triggers = worldState && event ? triggeredEventNames(worldState, event) : [];

  return (
    <div className="events-main">
      <div className="pane-hd">
        <div className="pane-tabs"><span className="pane-tab active">Event</span></div>
        <Link className="entity-link back-link" to="/events">&larr; All events</Link>
        <div className="view-controls">{logToggle}</div>
      </div>

      {!worldState && <div className="npc-stub">No world loaded.</div>}
      {worldState && !event && <div className="npc-stub">No event named "{name}" in this world.</div>}

      {event && (
        <div className="event-column">
          <EventCard key={event.name} name={event.name} title={<h1>{event.name}</h1>} description={event.description} />
          <div className="detail-section">
            <h2>Triggers</h2>
            {triggers.length === 0
              ? <span className="none">Triggers no other events.</span>
              : triggers.map((trigger, i) => (
                  <Fragment key={trigger}>
                    {i > 0 && ', '}
                    <EntityLink kind="event" name={trigger} />
                  </Fragment>
                ))}
          </div>
        </div>
      )}
    </div>
  );
}

/** `/events` is the filterable list, `/events/:eventName` one event; the run log sits beside either. */
export default function EventsView() {
  const { eventName } = useParams();
  const [layout, setLayout] = useStoredValue(LAYOUT_KEY, 'list');
  const [log, setLog] = useStoredValue(LOG_KEY, 'shown');
  const showLog = log !== 'hidden';
  const logToggle = <LogToggle shown={showLog} onToggle={() => setLog(showLog ? 'hidden' : 'shown')} />;

  return (
    <div className="events-page">
      {eventName === undefined
        ? <EventList layout={layout} onLayout={setLayout} logToggle={logToggle} />
        : <EventDetail name={eventName} logToggle={logToggle} />}
      {showLog && <RunLogPanel />}
    </div>
  );
}
