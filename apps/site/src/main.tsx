import { StrictMode } from 'react';
import { createRoot, hydrateRoot } from 'react-dom/client';
import { App } from './App';
import { loaders, moduleFor } from './routes';
import './styles.css';
import type { PageData } from './types';

const root = document.getElementById('root')!;
// Page data is a JSON block, not a script, so the Content-Security-Policy can forbid inline scripts.
const blob = document.getElementById('talos-data')?.textContent;
const prerendered: PageData | undefined = blob ? JSON.parse(blob) : undefined;

if (prerendered) {
  // Docs HTML is not duplicated into the data blob: reuse what the server rendered.
  if (prerendered.doc) prerendered.doc.html = document.getElementById('doc-body')?.innerHTML ?? '';
  // The page's chunk loads before hydration, so React sees exactly the markup the server produced.
  const pages = await loaders[moduleFor(prerendered)]();
  hydrateRoot(
    root,
    <StrictMode>
      <App data={prerendered} pages={pages} />
    </StrictMode>,
  );
} else {
  // `vite dev`: no prerendered data, render the route with placeholder stats.
  const stats = { roadsKm: 0, signals: 0, lamps: 0, buildings: 0, flyoverWays: 0, metroLines: 0, metroStations: 0, trees: 0 };
  const route = location.pathname.endsWith('/') ? location.pathname : location.pathname + '/';
  const data: PageData = { route, stats, docsNav: [] };
  const pages = await loaders[moduleFor(data)]();
  createRoot(root).render(
    <StrictMode>
      <App data={data} pages={pages} />
    </StrictMode>,
  );
}
