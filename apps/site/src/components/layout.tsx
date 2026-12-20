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
    <a href="/" className={cn('flex items-center gap-2.5 font-display text-[15px] font-extrabold tracking-[0.22em] text-white', className)} aria-label="TALOS home">
      <span className="relative grid size-7 place-items-center rounded-[9px] bg-[conic-gradient(from_200deg,#2ee6d6,#4aa3ff,#2ee6d6)] shadow-[0_0_18px_rgba(46,230,214,0.45)]">
        <span className="size-2.5 rounded-[3px] bg-ink" />
      </span>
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
    <header className={cn('fixed inset-x-0 top-0 z-50 transition-all duration-300', scrolled ? 'border-b border-line bg-ink/75 backdrop-blur-xl' : 'border-b border-transparent')}>
      <nav className="mx-auto flex h-16 max-w-7xl items-center gap-6 px-5 sm:px-8" aria-label="Main">
        <Logo />
        <div className="hidden items-center gap-1 md:flex">
          {NAV.map((n) => (
            <a key={n.href} href={n.href} className={cn('rounded-lg px-3 py-1.5 text-[13.5px] transition-colors', path.startsWith(n.href) ? 'text-white' : 'text-mute hover:text-fg')}>
              {n.label}
            </a>
          ))}
        </div>
        <div className="ml-auto hidden items-center gap-2 md:flex">
          <a href={SITE.repo} className="rounded-lg p-2 text-mute transition hover:text-white" aria-label="TALOS on GitHub" target="_blank" rel="noopener noreferrer">
            <GithubIcon className="size-[18px]" />
          </a>
          <Button href={LINKS.drive} size="sm">
            Drive Delhi <ArrowUpRight className="size-3.5" />
          </Button>
        </div>
        <button type="button" className="ml-auto rounded-lg p-2 text-fg-2 md:hidden" aria-label={open ? 'Close menu' : 'Open menu'} onClick={() => setOpen(!open)}>
          {open ? <X className="size-5" /> : <Menu className="size-5" />}
        </button>
      </nav>
      {open && (
        <div className="border-t border-line bg-ink/95 px-5 pb-5 backdrop-blur-xl md:hidden">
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
      <div className="mx-auto grid max-w-7xl gap-12 px-5 py-16 sm:px-8 md:grid-cols-[1.4fr_repeat(3,1fr)]">
        <div>
          <Logo />
          <p className="mt-4 max-w-xs text-sm leading-relaxed text-mute">An open, camera-first autonomy stack. MIT licensed. Map data © OpenStreetMap contributors (ODbL).</p>
          <p className="mt-6 max-w-xs rounded-xl border border-signal/25 bg-signal/[0.06] p-3 text-[12.5px] leading-relaxed text-[#e8dcc4]">
            Research software. Not certified for public roads: test only in simulation or on a closed course.
          </p>
        </div>
        {cols.map((c) => (
          <div key={c.title}>
            <div className="font-mono text-[11px] uppercase tracking-[0.2em] text-mute">{c.title}</div>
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
          <span className="font-mono">talos · v0.2</span>
        </div>
      </div>
    </footer>
  );
}

export function Page({ path, children }: { path: string; children: ReactNode }) {
  return (
    <>
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[60] focus:rounded-lg focus:bg-accent focus:px-3 focus:py-2 focus:text-ink">
        Skip to content
      </a>
      <Navbar path={path} />
      <main id="main">{children}</main>
      <Footer />
    </>
  );
}
