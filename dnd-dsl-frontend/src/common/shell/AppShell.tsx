import type { ReactNode } from 'react';
import TitleBar from './TitleBar';
import ActivityBar from './ActivityBar';
import SideBar from './Sidebar';
import StatusBar from './StatusBar';
import NoWorldGate from './NoWorldGate';
import { useStoredValue } from '../useStoredValue';

export default function AppShell({ children }: { children: ReactNode }) {
  // On a phone the sidebar would leave the page almost no width, so it starts hidden there.
  const [sidebar, setSidebar] = useStoredValue('dnd-dsl-sidebar', window.matchMedia('(max-width: 767px)').matches ? 'hidden' : 'shown');
  const showSidebar = sidebar !== 'hidden';

  return (
    <div
      style={{
        // dvh, not vh: a phone's address bar covers the bottom of 100vh.
        height: '100dvh',
        width: '100vw',
        overflow: 'hidden',
        display: 'grid',
        gridTemplateColumns: `var(--activity-w) ${showSidebar ? 'var(--sidebar-w)' : '0px'} 1fr`,
        gridTemplateRows: 'var(--titlebar-h) 1fr var(--status-h)',
        gridTemplateAreas: '"titlebar titlebar titlebar" "activitybar sidebar main" "statusbar statusbar statusbar"',
        background: 'var(--bg-editor)',
      }}
    >
      <div style={{ gridArea: 'titlebar' }}>
        <TitleBar />
      </div>
      <div style={{ gridArea: 'activitybar', minHeight: 0 }}>
        <ActivityBar sidebarShown={showSidebar} onToggleSidebar={() => setSidebar(showSidebar ? 'hidden' : 'shown')} />
      </div>
      <div style={{ gridArea: 'sidebar', minHeight: 0, display: showSidebar ? undefined : 'none' }}>
        <SideBar />
      </div>
      <div style={{ gridArea: 'main', display: 'flex', flexDirection: 'column', minWidth: 0, minHeight: 0 }}>
        <div style={{ flex: 1, minHeight: 0, overflow: 'auto' }}>
          <NoWorldGate>{children}</NoWorldGate>
        </div>
      </div>
      <div style={{ gridArea: 'statusbar' }}>
        <StatusBar />
      </div>
    </div>
  );
}
