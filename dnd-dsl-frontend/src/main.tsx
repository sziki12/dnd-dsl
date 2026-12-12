//import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App.tsx'

import '@xyflow/react/dist/base.css';
import '@xyflow/react/dist/style.css';
import './index.css';
import './theme/darkplus.css';
import { applyKindColorVars } from './common/kind-colors';

applyKindColorVars();

createRoot(document.getElementById('root')!).render(
  //<StrictMode>
    <App />
  //</StrictMode>,
)

// Fetch the Monaco stack while the app is idle, so the first visit to the editor does not wait for the download.
window.requestIdleCallback?.(() => void import('./monaco-runtime'))
