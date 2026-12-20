import { Home } from './pages/Home';
import { Contribute } from './pages/Contribute';
import { DocsIndex, DocView } from './pages/Docs';
import { Ai, Data, Mobile, NotFound, Simulator } from './pages/Product';
import type { PageData } from './types';

/** Every route is prerendered to static HTML; this picks the page for one. */
export function App({ data }: { data: PageData }) {
  const { route, stats, docsNav, doc } = data;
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
