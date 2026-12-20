import { StrictMode } from 'react';
import { createRoot, hydrateRoot } from 'react-dom/client';
import { App } from './App';
import './styles.css';
import type { PageData } from './types';

declare global {
  interface Window {
    __TALOS__?: PageData;
  }
}

const root = document.getElementById('root')!;
const data = window.__TALOS__;

if (data) {
  // Docs HTML is not duplicated into the data blob: reuse what the server rendered.
  if (data.doc) data.doc.html = document.getElementById('doc-body')?.innerHTML ?? '';
  hydrateRoot(
    root,
    <StrictMode>
      <App data={data} />
    </StrictMode>,
  );
} else {
  // `vite dev`: no prerendered data, render the landing page with placeholder stats.
  const stats = { roadsKm: 0, signals: 0, lamps: 0, buildings: 0, flyoverWays: 0, metroLines: 0, metroStations: 0, trees: 0 };
  const route = location.pathname.endsWith('/') ? location.pathname : location.pathname + '/';
  createRoot(root).render(
    <StrictMode>
      <App data={{ route, stats, docsNav: [] }} />
    </StrictMode>,
  );
}
