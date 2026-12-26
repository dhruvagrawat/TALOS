import { renderToString } from 'react-dom/server';
import { App } from './App';
import * as Home from './pages/Home';
import * as Contribute from './pages/Contribute';
import * as Docs from './pages/Docs';
import * as Product from './pages/Product';
import { moduleFor, type ModuleKey, type PageModule } from './routes';
import type { PageData } from './types';

const modules: Record<ModuleKey, PageModule> = { home: Home, contribute: Contribute, docs: Docs, product: Product };

export { moduleFor };

export function render(data: PageData) {
  return renderToString(<App data={data} pages={modules[moduleFor(data)]} />);
}
