import { useEffect, useState } from 'react';

/** Whether a pane should fill the window; where the browser allows it, its own bars are hidden too. */
export function useFullScreen() {
  const [fullScreen, setFullScreen] = useState(false);

  useEffect(() => {
    if (!fullScreen) return;
    // Missing on iPhone, and may be refused: the pane still fills the page.
    document.documentElement.requestFullscreen?.().catch(() => {});
    // The browser's own way out (Esc, the phone's back gesture) must restore the page as well.
    const onChange = () => { if (!document.fullscreenElement) setFullScreen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setFullScreen(false); };
    document.addEventListener('fullscreenchange', onChange);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('fullscreenchange', onChange);
      window.removeEventListener('keydown', onKey);
      if (document.fullscreenElement) void document.exitFullscreen();
    };
  }, [fullScreen]);

  return [fullScreen, () => setFullScreen(on => !on)] as const;
}
