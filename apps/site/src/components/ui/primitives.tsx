import { useEffect, useRef, useState, type ReactNode, type MouseEvent } from 'react';
import { motion, useInView, useMotionValue, useSpring } from 'motion/react';
import { Check, Copy, ChevronDown } from 'lucide-react';
import { cn } from '../../lib/cn';

/* ------------------------------------------------------------------ Button */
type ButtonProps = {
  href?: string;
  variant?: 'primary' | 'secondary' | 'ghost';
  size?: 'sm' | 'md' | 'lg';
  className?: string;
  children: ReactNode;
  onClick?: () => void;
  external?: boolean;
};
export function Button({ href, variant = 'primary', size = 'md', className, children, onClick, external }: ButtonProps) {
  const cls = cn(
    'group relative inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-xl font-medium transition-all duration-200 active:scale-[0.98]',
    size === 'sm' && 'h-9 px-3.5 text-[13px]',
    size === 'md' && 'h-11 px-5 text-sm',
    size === 'lg' && 'h-12 px-6 text-[15px]',
    variant === 'primary' &&
      'overflow-hidden bg-accent text-[#032321] shadow-[0_0_0_1px_rgba(46,230,214,0.4),0_8px_30px_-6px_rgba(46,230,214,0.45)] hover:shadow-[0_0_0_1px_rgba(46,230,214,0.7),0_10px_40px_-6px_rgba(46,230,214,0.65)]',
    variant === 'secondary' && 'border border-line-2 bg-white/[0.03] text-fg hover:border-white/25 hover:bg-white/[0.06]',
    variant === 'ghost' && 'text-fg-2 hover:bg-white/[0.05] hover:text-fg',
    className,
  );
  const inner = (
    <>
      {variant === 'primary' && (
        <span aria-hidden className="pointer-events-none absolute inset-0 animate-shimmer bg-[linear-gradient(110deg,transparent_35%,rgba(255,255,255,0.45)_50%,transparent_65%)] bg-[length:200%_100%] opacity-0 transition-opacity group-hover:opacity-100" />
      )}
      <span className="relative inline-flex items-center gap-2">{children}</span>
    </>
  );
  if (href)
    return (
      <a href={href} className={cls} {...(external ? { target: '_blank', rel: 'noopener noreferrer' } : {})}>
        {inner}
      </a>
    );
  return (
    <button type="button" className={cls} onClick={onClick}>
      {inner}
    </button>
  );
}

/* ------------------------------------------------------------------ Badge */
export function Badge({ children, tone = 'default', className, dot }: { children: ReactNode; tone?: 'default' | 'accent' | 'signal' | 'go' | 'stop'; className?: string; dot?: boolean }) {
  const tones = {
    default: 'border-line-2 bg-white/[0.03] text-fg-2',
    accent: 'border-accent/30 bg-accent/10 text-accent',
    signal: 'border-signal/30 bg-signal/10 text-signal',
    go: 'border-go/30 bg-go/10 text-go',
    stop: 'border-stop/30 bg-stop/10 text-stop',
  } as const;
  return (
    <span className={cn('inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 font-mono text-[11px] font-medium tracking-wide', tones[tone], className)}>
      {dot && <span className="size-1.5 animate-pulse-dot rounded-full bg-current" />}
      {children}
    </span>
  );
}

/* ------------------------------------------------------------------ SpotlightCard: border + glow that follow the pointer */
export function SpotlightCard({ children, className, glow = 'rgba(46,230,214,0.12)' }: { children: ReactNode; className?: string; glow?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ x: -999, y: -999 });
  const onMove = (e: MouseEvent) => {
    const r = ref.current?.getBoundingClientRect();
    if (r) setPos({ x: e.clientX - r.left, y: e.clientY - r.top });
  };
  return (
    <div
      ref={ref}
      onMouseMove={onMove}
      onMouseLeave={() => setPos({ x: -999, y: -999 })}
      className={cn('group relative overflow-hidden rounded-2xl border border-line bg-ink-2/80 transition-colors hover:border-line-2', className)}
    >
      <div aria-hidden className="pointer-events-none absolute inset-0 opacity-0 transition-opacity duration-300 group-hover:opacity-100" style={{ background: `radial-gradient(420px circle at ${pos.x}px ${pos.y}px, ${glow}, transparent 65%)` }} />
      <div className="relative h-full">{children}</div>
    </div>
  );
}

/* ------------------------------------------------------------------ Marquee */
export function Marquee({ children, className, duration = 40, reverse }: { children: ReactNode; className?: string; duration?: number; reverse?: boolean }) {
  return (
    <div className={cn('group flex overflow-hidden [--gap:1rem] mask-fade-x', className)} style={{ ['--duration' as string]: `${duration}s` }}>
      {[0, 1].map((k) => (
        <div key={k} aria-hidden={k === 1} className={cn('flex shrink-0 animate-marquee items-center gap-[var(--gap)] pr-[var(--gap)] group-hover:[animation-play-state:paused]', reverse && '[animation-direction:reverse]')}>
          {children}
        </div>
      ))}
    </div>
  );
}

/* ------------------------------------------------------------------ NumberTicker */
export function NumberTicker({ value, decimals = 0, className, suffix = '', prefix = '' }: { value: number; decimals?: number; className?: string; suffix?: string; prefix?: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const inView = useInView(ref, { once: true, margin: '-40px' });
  const mv = useMotionValue(0);
  const spring = useSpring(mv, { damping: 40, stiffness: 90 });
  useEffect(() => {
    if (inView) mv.set(value);
  }, [inView, value, mv]);
  useEffect(
    () =>
      spring.on('change', (v) => {
        if (ref.current) ref.current.textContent = prefix + Intl.NumberFormat('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals }).format(v) + suffix;
      }),
    [spring, decimals, suffix, prefix],
  );
  return (
    <span ref={ref} className={cn('tabular-nums', className)}>
      {prefix}
      {Intl.NumberFormat('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals }).format(value)}
      {suffix}
    </span>
  );
}

/* ------------------------------------------------------------------ Reveal on scroll */
export function Reveal({ children, className, delay = 0, y = 18 }: { children: ReactNode; className?: string; delay?: number; y?: number }) {
  return (
    <motion.div className={className} initial={{ opacity: 0, y }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true, margin: '-60px' }} transition={{ duration: 0.6, delay, ease: [0.21, 0.6, 0.35, 1] }}>
      {children}
    </motion.div>
  );
}

/* ------------------------------------------------------------------ Section heading */
export function SectionHeading({ eyebrow, title, children, align = 'left', className }: { eyebrow?: string; title: ReactNode; children?: ReactNode; align?: 'left' | 'center'; className?: string }) {
  return (
    <div className={cn('max-w-3xl', align === 'center' && 'mx-auto text-center', className)}>
      {eyebrow && <div className="mb-4 font-mono text-[11.5px] font-medium uppercase tracking-[0.22em] text-accent">{eyebrow}</div>}
      <h2 className="text-balance text-3xl font-semibold leading-[1.08] text-white sm:text-[2.75rem]">{title}</h2>
      {children && <p className="mt-5 text-pretty text-[16.5px] leading-relaxed text-fg-2">{children}</p>}
    </div>
  );
}

/* ------------------------------------------------------------------ CodeBlock with copy */
export function CodeBlock({ code, title, className, lang = 'bash' }: { code: string; title?: string; className?: string; lang?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className={cn('overflow-hidden rounded-2xl border border-line bg-ink-2', className)}>
      <div className="flex items-center justify-between border-b border-line px-4 py-2.5">
        <div className="flex items-center gap-2">
          <span className="flex gap-1.5">
            <i className="size-2.5 rounded-full bg-white/10" />
            <i className="size-2.5 rounded-full bg-white/10" />
            <i className="size-2.5 rounded-full bg-white/10" />
          </span>
          <span className="ml-2 font-mono text-[11.5px] text-mute">{title ?? lang}</span>
        </div>
        <button
          type="button"
          aria-label="Copy to clipboard"
          className="rounded-md p-1.5 text-mute transition hover:bg-white/5 hover:text-fg"
          onClick={() => {
            navigator.clipboard?.writeText(code).then(() => {
              setCopied(true);
              setTimeout(() => setCopied(false), 1400);
            });
          }}
        >
          {copied ? <Check className="size-3.5 text-go" /> : <Copy className="size-3.5" />}
        </button>
      </div>
      <pre className="overflow-x-auto px-4 py-4 font-mono text-[13px] leading-relaxed text-[#d8e1e8]">
        <code>
          {code.split('\n').map((line, i) => (
            <span key={i} className="block">
              {line.startsWith('#') ? <span className="text-mute">{line}</span> : line.startsWith('$ ') ? (
                <>
                  <span className="select-none text-accent">$ </span>
                  {line.slice(2)}
                </>
              ) : (
                line || ' '
              )}
            </span>
          ))}
        </code>
      </pre>
    </div>
  );
}

/* ------------------------------------------------------------------ Tabs */
export function Tabs({ tabs, className }: { tabs: { id: string; label: ReactNode; content: ReactNode }[]; className?: string }) {
  const [active, setActive] = useState(tabs[0].id);
  return (
    <div className={className}>
      <div role="tablist" className="relative inline-flex flex-wrap gap-1 rounded-xl border border-line bg-white/[0.02] p-1">
        {tabs.map((t) => (
          <button
            key={t.id}
            role="tab"
            type="button"
            aria-selected={active === t.id}
            onClick={() => setActive(t.id)}
            className={cn('relative rounded-lg px-3.5 py-1.5 text-[13px] font-medium transition-colors', active === t.id ? 'text-white' : 'text-mute hover:text-fg-2')}
          >
            {active === t.id && <motion.span layoutId={`tab-${tabs[0].id}`} className="absolute inset-0 rounded-lg border border-line-2 bg-white/[0.07]" transition={{ type: 'spring', bounce: 0.18, duration: 0.45 }} />}
            <span className="relative">{t.label}</span>
          </button>
        ))}
      </div>
      <div className="mt-5">
        {tabs.map((t) => (
          <div key={t.id} role="tabpanel" hidden={active !== t.id}>
            {t.content}
          </div>
        ))}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ Accordion */
export function Accordion({ items, className }: { items: { q: string; a: ReactNode }[]; className?: string }) {
  const [open, setOpen] = useState<number | null>(0);
  return (
    <div className={cn('divide-y divide-line rounded-2xl border border-line bg-ink-2/60', className)}>
      {items.map((it, i) => (
        <div key={it.q}>
          <button type="button" aria-expanded={open === i} onClick={() => setOpen(open === i ? null : i)} className="flex w-full items-center justify-between gap-6 px-5 py-4 text-left text-[15px] font-medium text-white transition hover:bg-white/[0.02]">
            {it.q}
            <ChevronDown className={cn('size-4 shrink-0 text-mute transition-transform duration-300', open === i && 'rotate-180 text-accent')} />
          </button>
          <motion.div initial={false} animate={{ height: open === i ? 'auto' : 0, opacity: open === i ? 1 : 0 }} transition={{ duration: 0.3, ease: [0.4, 0, 0.2, 1] }} className="overflow-hidden">
            <div className="px-5 pb-5 text-[14.5px] leading-relaxed text-fg-2">{it.a}</div>
          </motion.div>
        </div>
      ))}
    </div>
  );
}

/* ------------------------------------------------------------------ Video (lazy, muted loop) */
export function Clip({ name, alt, className, aspect = '16 / 9' }: { name: string; alt: string; className?: string; aspect?: string }) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const v = ref.current;
    if (!v) return;
    const io = new IntersectionObserver(([e]) => {
      if (e.isIntersecting) {
        if (!v.src) v.src = `/media/${name}.mp4`;
        v.play().catch(() => {});
      } else v.pause();
    }, { rootMargin: '200px' });
    io.observe(v);
    return () => io.disconnect();
  }, [name]);
  return <video ref={ref} className={cn('block w-full bg-ink-2 object-cover', className)} style={{ aspectRatio: aspect }} poster={`/media/${name}.jpg`} muted loop playsInline preload="none" aria-label={alt} title={alt} />;
}

/* ------------------------------------------------------------------ Window frame for screenshots / clips */
export function Frame({ children, url, className }: { children: ReactNode; url?: string; className?: string }) {
  return (
    <div className={cn('overflow-hidden rounded-2xl border border-line-2 bg-ink-2 shadow-[0_30px_120px_-30px_rgba(0,0,0,0.9)]', className)}>
      <div className="flex items-center gap-2 border-b border-line bg-white/[0.02] px-3.5 py-2.5">
        <span className="flex gap-1.5">
          <i className="size-2.5 rounded-full bg-[#ff5f57]/80" />
          <i className="size-2.5 rounded-full bg-[#febc2e]/80" />
          <i className="size-2.5 rounded-full bg-[#28c840]/80" />
        </span>
        {url && <span className="mx-auto truncate rounded-md bg-white/[0.04] px-3 py-0.5 font-mono text-[11px] text-mute">{url}</span>}
      </div>
      {children}
    </div>
  );
}
