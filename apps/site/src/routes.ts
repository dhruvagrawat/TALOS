import type { ComponentType } from 'react';
import type { PageData } from './types';

/** Each group of pages is its own chunk: a docs page doesn't download the home page's code. */
export type PageModule = Record<string, ComponentType<any>>;
export type ModuleKey = 'home' | 'contribute' | 'docs' | 'product';

export const loaders: Record<ModuleKey, () => Promise<PageModule>> = {
  home: () => import('./pages/Home'),
  contribute: () => import('./pages/Contribute'),
  docs: () => import('./pages/Docs'),
  product: () => import('./pages/Product'),
};

export function moduleFor({ route, doc }: PageData): ModuleKey {
  if (doc || route === '/docs/') return 'docs';
  if (route === '/') return 'home';
  if (route === '/contribute/') return 'contribute';
  return 'product';
}
