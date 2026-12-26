import { ArrowLeft, ArrowRight, Pencil } from 'lucide-react';
import { Page } from '../components/layout';
import { SITE } from '../lib/site';
import { cn } from '../lib/cn';
import type { DocNavItem, DocPage } from '../types';

const GROUP_ORDER = ['Start here', 'Tutorials', 'The system', 'Simulator', 'Data', 'AI / ML', 'Apps & hardware', 'Project'];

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
          <div className="mb-2 font-mono text-[11px] uppercase tracking-[0.16em] text-mute">{group}</div>
          <ul className="space-y-0.5 border-l border-line">
            {items.map((n) => (
              <li key={n.slug}>
                <a href={`/docs/${n.slug}/`} className={cn('-ml-px block border-l py-1.5 pl-3.5 text-[13.5px] transition-colors', current === n.slug ? 'border-engaged text-white' : 'border-transparent text-fg-2 hover:border-line-2 hover:text-white')}>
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

const slugOf = (group: string) => group.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

export function DocsIndex({ nav }: { nav: DocNavItem[] }) {
  const groups = grouped(nav);
  const start = groups.find(([g]) => g === 'Start here')?.[1] ?? [];
  const allTutorials = groups.find(([g]) => g === 'Tutorials')?.[1] ?? [];
  const tutorials = allTutorials.filter((t) => /^tutorial-\d+/.test(t.slug));
  const tutorialIndex = allTutorials.find((t) => !/^tutorial-\d+/.test(t.slug));
  const rest = groups.filter(([g]) => g !== 'Start here' && g !== 'Tutorials');
  return (
    <Page path="/docs/">
      <section className="mx-auto max-w-7xl px-5 pb-28 pt-28 sm:px-8 sm:pt-32">
        <div className="max-w-2xl">
          <div className="font-mono text-[11.5px] uppercase tracking-[0.18em] text-mute">Documentation</div>
          <h1 className="mt-4 font-display text-[2.4rem] font-bold leading-tight tracking-tight text-white sm:text-5xl">Build, drive, contribute.</h1>
          <p className="mt-5 text-[17px] leading-relaxed text-fg-2">How TALOS works, from camera geometry to the safety state machine, and how to run the simulator, record drives, train models and connect a real vehicle.</p>
        </div>

        {start.length > 0 && (
          <div className="mt-12 grid grid-cols-1 gap-3 sm:grid-cols-2">
            {start.map((n) => (
              <a key={n.slug} href={`/docs/${n.slug}/`} className="group flex items-center justify-between gap-4 rounded-[var(--radius-panel)] border border-line bg-ink-2 px-5 py-4 transition-colors hover:border-mute">
                <span>
                  <span className="block font-mono text-[11px] uppercase tracking-[0.16em] text-mute">Start here</span>
                  <span className="mt-1 block text-[16px] font-semibold text-white">{n.title}</span>
                </span>
                <ArrowRight className="size-4 shrink-0 text-mute transition-transform duration-150 group-hover:translate-x-0.5 group-hover:text-white" />
              </a>
            ))}
          </div>
        )}

        {tutorials.length > 0 && (
          <div className="mt-14">
            <h2 id="tutorials" className="scroll-mt-24 font-mono text-[12px] uppercase tracking-[0.16em] text-mute">
              Tutorials · {tutorials.length}
            </h2>
            {tutorialIndex && (
              <p className="mt-2 text-[14px] text-fg-2">
                Each one ends with something working.{' '}
                <a href={`/docs/${tutorialIndex.slug}/`} className="text-engaged underline-offset-4 hover:underline">
                  Which tutorial to start with
                </a>
              </p>
            )}
            <ol className="mt-4 grid grid-cols-1 border-t border-line sm:grid-cols-2 sm:gap-x-10">
              {tutorials.map((n) => (
                <li key={n.slug} className="border-b border-line">
                  <a href={`/docs/${n.slug}/`} className="group flex items-baseline gap-3 py-3 text-[14.5px] text-fg-2 transition-colors hover:text-white">
                    <span className="w-6 shrink-0 font-mono text-[12px] text-mute">{/^tutorial-(\d+)/.exec(n.slug)?.[1]}</span>
                    <span className="min-w-0">{n.title.replace(/^Tutorial \d+:\s*/, '')}</span>
                  </a>
                </li>
              ))}
            </ol>
          </div>
        )}

        <div className="mt-14 grid grid-cols-1 gap-x-10 gap-y-10 sm:grid-cols-2 lg:grid-cols-3">
          {rest.map(([group, items]) => (
            <div key={group}>
              <h2 id={slugOf(group)} className="scroll-mt-24 font-mono text-[12px] uppercase tracking-[0.16em] text-mute">
                {group}
              </h2>
              <ul className="mt-3 border-t border-line">
                {items.map((n) => (
                  <li key={n.slug} className="border-b border-line">
                    <a href={`/docs/${n.slug}/`} className="block py-2.5 text-[14.5px] text-fg-2 transition-colors hover:text-white">
                      {n.title}
                    </a>
                  </li>
                ))}
              </ul>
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
      <div className="mx-auto grid grid-cols-1 max-w-7xl gap-10 px-5 pb-24 pt-28 sm:px-8 lg:grid-cols-[230px_minmax(0,1fr)_200px]">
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
          <div className="mt-6 grid grid-cols-1 gap-3 sm:grid-cols-2">
            {prev ? (
              <a href={`/docs/${prev.slug}/`} className="rounded-[var(--radius-panel)] border border-line p-4 transition-colors hover:border-mute">
                <div className="flex items-center gap-1.5 font-mono text-[11px] text-mute">
                  <ArrowLeft className="size-3" /> Previous
                </div>
                <div className="mt-1 font-medium text-white">{prev.title}</div>
              </a>
            ) : (
              <span />
            )}
            {next && (
              <a href={`/docs/${next.slug}/`} className="rounded-[var(--radius-panel)] border border-line p-4 text-right transition-colors hover:border-mute">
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
              <div className="mb-3 font-mono text-[11px] uppercase tracking-[0.16em] text-mute">On this page</div>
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
