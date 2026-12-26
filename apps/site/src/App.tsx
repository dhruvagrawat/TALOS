import type { PageModule } from './routes';
import type { PageData } from './types';

/** Every route is prerendered to static HTML; this picks the page for one from its loaded module. */
export function App({ data, pages }: { data: PageData; pages: PageModule }) {
  const { route, stats, docsNav, doc } = data;
  const { Home, Contribute, DocsIndex, DocView, Simulator, Data, Ai, Mobile, NotFound } = pages;
  if (doc) return <DocView doc={doc} nav={docsNav} />;
  switch (route) {
    case '/':
      return <Home stats={stats} />;
    case '/docs/':
      return <DocsIndex nav={docsNav} />;
    case '/contribute/':
      return <Contribute />;
    case '/simulator/':
      return <Simulator stats={stats} />;
    case '/data/':
      return <Data />;
    case '/ai/':
      return <Ai />;
    case '/mobile/':
      return <Mobile />;
    default:
      return <NotFound />;
  }
}
