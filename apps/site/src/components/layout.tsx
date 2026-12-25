import { useEffect, useState, type ReactNode } from 'react';
import { Menu, X, ArrowUpRight } from 'lucide-react';
import { GithubIcon } from './icons';
import { cn } from '../lib/cn';
import { SITE, LINKS } from '../lib/site';
import { Button } from './ui/primitives';

const NAV = [
  { href: '/simulator/', label: 'Simulator' },
  { href: '/docs/', label: 'Docs' },
  { href: '/contribute/', label: 'Contribute' },
  { href: '/data/', label: 'Data' },
  { href: '/ai/', label: 'AI' },
  { href: '/mobile/', label: 'App' },
];

export function Logo({ className }: { className?: string }) {
  return (
    <a href="/" className={cn('flex items-center gap-2.5 font-display text-[15px] font-bold tracking-[0.2em] text-white', className)} aria-label="TALOS home">
      <svg aria-hidden viewBox="0 0 28 28" className="size-7">
        <rect x="0.75" y="0.75" width="26.5" height="26.5" rx="6" fill="none" stroke="var(--color-line-2)" strokeWidth="1.5" />
        <path d="M9 22 L12.5 6 M19 22 L15.5 6" stroke="var(--color-fg-2)" strokeWidth="2" strokeLinecap="round" />
        <path d="M14 20 v-2.5 M14 14 v-2.5" stroke="var(--color-engaged)" strokeWidth="2" strokeLinecap="round" />
      </svg>
      TALOS
    </a>
  );
}

export function Navbar({ path }: { path: string }) {
  const [scrolled, setScrolled] = useState(false);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const on = () => setScrolled(window.scrollY > 8);
    on();
    window.addEventListener('scroll', on, { passive: true });
    return () => window.removeEventListener('scroll', on);
  }, []);
  return (
    <header className={cn('fixed inset-x-0 top-0 z-50 border-b transition-colors duration-200', scrolled || open ? 'border-line bg-ink' : 'border-transparent bg-ink/0')}>
      <nav className="mx-auto flex h-16 max-w-7xl items-center gap-6 px-5 sm:px-8" aria-label="Main">
        <Logo />
        <div className="hidden items-center gap-1 md:flex">
          {NAV.map((n) => (
            <a key={n.href} href={n.href} aria-current={path.startsWith(n.href) ? 'page' : undefined} className={cn('relative rounded-[var(--radius-control)] px-3 py-1.5 text-[13.5px] transition-colors', path.startsWith(n.href) ? 'text-white after:absolute after:inset-x-3 after:-bottom-[17px] after:h-[2px] after:bg-engaged' : 'text-fg-2 hover:text-white')}>
              {n.label}
            </a>
          ))}
        </div>
        <div className="ml-auto hidden items-center gap-2 md:flex">
          <a href={SITE.repo} className="rounded-[var(--radius-control)] p-2 text-fg-2 transition-colors hover:text-white" aria-label="TALOS on GitHub" target="_blank" rel="noopener noreferrer">
            <GithubIcon className="size-[18px]" />
          </a>
          <Button href={LINKS.drive} size="sm">
            Drive Delhi <ArrowUpRight className="size-3.5" />
          </Button>
        </div>
        <button type="button" aria-expanded={open} className="ml-auto rounded-[var(--radius-control)] p-2 text-fg-2 md:hidden" aria-label={open ? 'Close menu' : 'Open menu'} onClick={() => setOpen(!open)}>
          {open ? <X className="size-5" /> : <Menu className="size-5" />}
        </button>
      </nav>
      {open && (
        <div className="border-t border-line bg-ink px-5 pb-5 md:hidden">
          {NAV.map((n) => (
            <a key={n.href} href={n.href} className="block border-b border-line py-3 text-[15px] text-fg-2">
              {n.label}
            </a>
          ))}
          <Button href={LINKS.drive} className="mt-4 w-full">
            Drive Delhi
          </Button>
        </div>
      )}
    </header>
  );
}

export function Footer() {
  const cols = [
    { title: 'Product', links: [['Simulator', '/simulator/'], ['Drive New Delhi', LINKS.drive], ['Driver app', '/mobile/'], ['Camera node', LINKS.cameraNode]] },
    { title: 'Build', links: [['Documentation', '/docs/'], ['Architecture', '/docs/architecture/'], ['Safety', '/docs/safety/'], ['AI & training', '/ai/']] },
    { title: 'Community', links: [['Contribute', '/contribute/'], ['Record a drive', '/contribute/#record'], ['Drive-log format', '/data/'], ['GitHub', SITE.repo]] },
  ];
  return (
    <footer className="relative border-t border-line">
      <div className="mx-auto grid grid-cols-1 max-w-7xl gap-12 px-5 py-16 sm:px-8 md:grid-cols-[1.4fr_repeat(3,1fr)]">
        <div>
          <Logo />
          <p className="mt-4 max-w-xs text-sm leading-relaxed text-mute">An open, camera-first autonomy stack. MIT licensed. Map data © OpenStreetMap contributors (ODbL).</p>
          <p className="mt-6 max-w-xs border-l-2 border-signal py-1 pl-3 text-[12.5px] leading-relaxed text-[#e8dcc4]">
            Research software. Not certified for public roads: test only in simulation or on a closed course.
          </p>
        </div>
        {cols.map((c) => (
          <div key={c.title}>
            <div className="font-mono text-[11px] uppercase tracking-[0.18em] text-mute">{c.title}</div>
            <ul className="mt-4 space-y-2.5">
              {c.links.map(([label, href]) => (
                <li key={label}>
                  <a href={href} className="text-sm text-fg-2 transition hover:text-white">
                    {label}
                  </a>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
      <div className="border-t border-line">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-5 py-6 text-[12.5px] text-mute sm:px-8">
          <span>© {new Date().getFullYear()} {SITE.author} · MIT License</span>
          <span className="font-mono">talos · v0.1</span>
        </div>
      </div>
    </footer>
  );
}

export function Page({ path, children }: { path: string; children: ReactNode }) {
  return (
    <>
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[60] focus:rounded-[var(--radius-control)] focus:bg-engaged focus:px-3 focus:py-2 focus:text-ink">
        Skip to content
      </a>
      <Navbar path={path} />
      <main id="main">{children}</main>
      <Footer />
    </>
  );
}
