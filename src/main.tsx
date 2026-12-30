import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import PublicSite, { publicPathFor } from './PublicSite';
import './styles.css';

// Public landing at / (no code field) + /about /privacy /contact.
// The lock screen lives at /unlock. A deep link (?app=...) on a
// public path goes to /unlock with its query intact, and the gate
// still applies on every fresh app load.
const publicPath = publicPathFor(window.location.pathname);
const hasDeepLink = new URLSearchParams(window.location.search).has('app');

if (publicPath && hasDeepLink) {
  window.history.replaceState(
    null,
    '',
    `/unlock${window.location.search}${window.location.hash}`,
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {publicPath && !hasDeepLink ? <PublicSite path={publicPath} /> : <App />}
  </StrictMode>,
);
