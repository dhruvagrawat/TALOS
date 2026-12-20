import { ArrowLeft, ArrowRight, BookOpen, Pencil } from 'lucide-react';
import { Page } from '../components/layout';
import { SpotlightCard } from '../components/ui/primitives';
import { SITE } from '../lib/site';
import { cn } from '../lib/cn';
import type { DocNavItem, DocPage } from '../types';

const GROUP_ORDER = ['Start here', 'The system', 'Simulator', 'Data', 'AI / ML', 'Apps & hardware', 'Project'];

function grouped(nav: DocNavItem[]) {
  const map = new Map<string, DocNavItem[]>();
  for (const n of nav) (map.get(n.group) ?? map.set(n.group, []).get(n.group)!).push(n);
  return [...map.entries()].sort((a, b) => GROUP_ORDER.indexOf(a[0]) - GROUP_ORDER.indexOf(b[0]));
}

function Sidebar({ nav, current }: { nav: DocNavItem[]; current?: string }) {
  return (
    <nav aria-label="Documentation" className="space-y-7">
      {grouped(nav).map(([group, items]) => (
        <div key={group}>
          <div className="mb-2 font-mono text-[10.5px] uppercase tracking-[0.2em] text-mute">{group}</div>
          <ul className="space-y-0.5 border-l border-line">
            {items.map((n) => (
              <li key={n.slug}>
                <a href={`/docs/${n.slug}/`} className={cn('-ml-px block border-l py-1.5 pl-3.5 text-[13.5px] transition-colors', current === n.slug ? 'border-accent text-white' : 'border-transparent text-fg-2 hover:border-line-2 hover:text-white')}>
                  {n.title}
                </a>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </nav>
  );
}

export function DocsIndex({ nav }: { nav: DocNavItem[] }) {
  return (
    <Page path="/docs/">
      <section className="relative mx-auto max-w-7xl px-5 pb-28 pt-32 sm:px-8">
        <div aria-hidden className="bg-grid mask-radial pointer-events-none absolute inset-x-0 top-0 h-[420px] opacity-60" />
        <div className="relative max-w-3xl">
          <div className="font-mono text-[11.5px] uppercase tracking-[0.22em] text-accent">Documentation</div>
          <h1 className="mt-4 font-display text-5xl font-bold tracking-tight text-white">Build, drive, contribute.</h1>
          <p className="mt-5 text-lg leading-relaxed text-fg-2">How TALOS works, from camera geometry to the safety state machine; how to run the simulator, record drives, train models and connect a real vehicle.</p>
        </div>
        <div className="relative mt-14 space-y-12">
          {grouped(nav).map(([group, items]) => (
            <div key={group}>
              <h2 className="mb-4 font-mono text-[12px] uppercase tracking-[0.2em] text-mute">{group}</h2>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {items.map((n) => (
                  <a key={n.slug} href={`/docs/${n.slug}/`} className="block">
                    <SpotlightCard className="h-full p-5">
                      <div className="flex items-center gap-2.5">
                        <BookOpen className="size-4 text-accent" />
                        <span className="font-semibold text-white">{n.title}</span>
                        <ArrowRight className="ml-auto size-4 -translate-x-1 text-mute opacity-0 transition group-hover:translate-x-0 group-hover:opacity-100" />
                      </div>
                    </SpotlightCard>
                  </a>
                ))}
              </div>
            </div>
          ))}
        </div>
      </section>
    </Page>
  );
}

export function DocView({ doc, nav }: { doc: DocPage; nav: DocNavItem[] }) {
  const idx = nav.findIndex((n) => n.slug === doc.slug);
  const prev = idx > 0 ? nav[idx - 1] : null;
  const next = idx >= 0 && idx < nav.length - 1 ? nav[idx + 1] : null;
  return (
    <Page path="/docs/">
      <div className="mx-auto grid max-w-7xl gap-10 px-5 pb-24 pt-28 sm:px-8 lg:grid-cols-[230px_minmax(0,1fr)_200px]">
        <aside className="hidden lg:block">
          <div className="sticky top-24 max-h-[calc(100vh-7rem)] overflow-y-auto pb-10 pr-2">
            <Sidebar nav={nav} current={doc.slug} />
          </div>
        </aside>
        <article className="min-w-0">
          <nav aria-label="Breadcrumb" className="mb-6 flex items-center gap-2 font-mono text-[12px] text-mute">
            <a href="/docs/" className="hover:text-white">
              Docs
            </a>
            <span>/</span>
            <span className="text-fg-2">{doc.group}</span>
          </nav>
          <h1 className="mb-8 font-display text-4xl font-bold leading-tight tracking-tight text-white sm:text-[2.6rem]">{doc.title}</h1>
          {/* server-rendered markdown; on the client the existing HTML is kept as is */}
          <div id="doc-body" className="prose-talos" dangerouslySetInnerHTML={{ __html: doc.html }} suppressHydrationWarning />
          <div className="mt-16 flex flex-wrap items-center justify-between gap-4 border-t border-line pt-8">
            <a href={`${SITE.repo}/blob/main/${doc.file}`} className="inline-flex items-center gap-2 text-[13px] text-mute hover:text-white" target="_blank" rel="noopener noreferrer">
              <Pencil className="size-3.5" /> Edit this page on GitHub
            </a>
          </div>
          <div className="mt-6 grid gap-3 sm:grid-cols-2">
            {prev ? (
              <a href={`/docs/${prev.slug}/`} className="rounded-2xl border border-line p-4 transition hover:border-line-2">
                <div className="flex items-center gap-1.5 font-mono text-[11px] text-mute">
                  <ArrowLeft className="size-3" /> Previous
                </div>
                <div className="mt-1 font-medium text-white">{prev.title}</div>
              </a>
            ) : (
              <span />
            )}
            {next && (
              <a href={`/docs/${next.slug}/`} className="rounded-2xl border border-line p-4 text-right transition hover:border-line-2">
                <div className="flex items-center justify-end gap-1.5 font-mono text-[11px] text-mute">
                  Next <ArrowRight className="size-3" />
                </div>
                <div className="mt-1 font-medium text-white">{next.title}</div>
              </a>
            )}
          </div>
        </article>
        <aside className="hidden lg:block">
          {doc.toc.length > 1 && (
            <div className="sticky top-24">
              <div className="mb-3 font-mono text-[10.5px] uppercase tracking-[0.2em] text-mute">On this page</div>
              <ul className="space-y-1.5 text-[12.5px]">
                {doc.toc.map((t) => (
                  <li key={t.id} className={t.level === 3 ? 'pl-3' : ''}>
                    <a href={`#${t.id}`} className="text-mute transition hover:text-white">
                      {t.text}
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </aside>
      </div>
    </Page>
  );
}
