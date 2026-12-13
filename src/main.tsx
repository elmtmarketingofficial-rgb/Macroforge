import React from 'react';
import { createRoot } from 'react-dom/client';
import { Analytics } from '@vercel/analytics/react';
import './fonts.css';
import './index.css';
// @ts-ignore — app core is JSX ported from the artifact build
import App from './core/App.jsx';
import { analyticsUrl } from './lib/privacy';

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
    {/* every address Vercel records is the page path plus campaign tags only:
        the invite key (?k=) and anything else in the query or fragment never
        reach it (src/lib/privacy.ts analyticsUrl) */}
    <Analytics beforeSend={(event) => ({ ...event, url: analyticsUrl(event.url) })} />
  </React.StrictMode>
);
