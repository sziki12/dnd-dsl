import FullscreenIcon from '@mui/icons-material/Fullscreen';
import FullscreenExitIcon from '@mui/icons-material/FullscreenExit';

export default function FullScreenButton({ on, onToggle }: { on: boolean; onToggle: () => void }) {
  const label = on ? 'Exit full screen' : 'Full screen';
  return (
    <button type="button" className="pane-tab" style={{ marginLeft: 'auto' }} title={label} aria-label={label} aria-pressed={on} onClick={onToggle}>
      {on ? <FullscreenExitIcon style={{ fontSize: 18 }} /> : <FullscreenIcon style={{ fontSize: 18 }} />}
    </button>
  );
}
