import { useEffect, useId, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react';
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
    'inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-[var(--radius-control)] font-medium transition-[background-color,border-color,color,transform] duration-150 ease-[var(--ease-out)] active:translate-y-px',
    size === 'sm' && 'h-9 px-3.5 text-[13px]',
    size === 'md' && 'h-11 px-5 text-sm',
    size === 'lg' && 'h-12 px-6 text-[15px]',
    variant === 'primary' && 'bg-engaged text-[#04211f] hover:bg-[#5ff0e3]',
    variant === 'secondary' && 'border border-line-2 bg-ink-2 text-fg hover:border-mute hover:bg-ink-3',
    variant === 'ghost' && 'text-fg-2 hover:bg-ink-3 hover:text-fg',
    className,
  );
  if (href)
    return (
      <a href={href} className={cls} {...(external ? { target: '_blank', rel: 'noopener noreferrer' } : {})}>
        {children}
      </a>
    );
  return (
    <button type="button" className={cls} onClick={onClick}>
      {children}
    </button>
  );
}

/* ------------------------------------------------------------------ Badge: a status lamp with a label */
export function Badge({ children, tone = 'default', className, dot }: { children: ReactNode; tone?: 'default' | 'engaged' | 'signal' | 'go' | 'stop'; className?: string; dot?: boolean }) {
  const tones = {
    default: 'border-line-2 text-fg-2',
    engaged: 'border-engaged/35 text-engaged',
    signal: 'border-signal/35 text-signal',
    go: 'border-go/35 text-go',
    stop: 'border-stop/35 text-stop',
  } as const;
  return (
    <span className={cn('inline-flex items-center gap-1.5 rounded-[4px] border bg-ink-2 px-2 py-0.5 font-mono text-[11px] font-medium uppercase tracking-wider', tones[tone], className)}>
      {dot && <span aria-hidden className="size-1.5 rounded-full bg-current" />}
      {children}
    </span>
  );
}

/* ------------------------------------------------------------------ Panel: the instrument-cluster box everything sits in */
export function Panel({ children, className, as: Tag = 'div' }: { children: ReactNode; className?: string; as?: 'div' | 'article' | 'section' | 'li' }) {
  return <Tag className={cn('rounded-[var(--radius-panel)] border border-line bg-ink-2', className)}>{children}</Tag>;
}

/* ------------------------------------------------------------------ Readout: a labelled number with its unit, like a gauge */
export function Readout({ value, unit, label, className }: { value: ReactNode; unit?: string; label: ReactNode; className?: string }) {
  return (
    <div className={className}>
      <div className="font-mono text-[11px] uppercase tracking-wider text-mute">{label}</div>
      <div className="mt-1.5 flex items-baseline gap-1.5">
        <span className="font-mono text-[26px] font-medium tabular-nums leading-none text-white sm:text-[30px]">{value}</span>
        {unit && <span className="font-mono text-[12px] text-fg-2">{unit}</span>}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ Section heading */
export function SectionHeading({ eyebrow, title, children, className, id }: { eyebrow?: string; title: ReactNode; children?: ReactNode; className?: string; id?: string }) {
  return (
    <div className={cn('max-w-2xl', className)}>
      {eyebrow && <div className="mb-3 font-mono text-[11.5px] font-medium uppercase tracking-[0.18em] text-mute">{eyebrow}</div>}
      <h2 id={id} className="text-balance text-[1.75rem] font-semibold leading-[1.12] text-white sm:text-[2.5rem]">
        {title}
      </h2>
      {children && <p className="mt-4 text-pretty text-[16px] leading-relaxed text-fg-2">{children}</p>}
    </div>
  );
}

/* ------------------------------------------------------------------ CodeBlock with copy */
export function CodeBlock({ code, title, className, lang = 'bash' }: { code: string; title?: string; className?: string; lang?: string }) {
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle');
  const copy = () =>
    navigator.clipboard
      ?.writeText(code)
      .then(() => setState('copied'), () => setState('failed'))
      .finally(() => setTimeout(() => setState('idle'), 1600));
  return (
    <div className={cn('min-w-0 overflow-hidden rounded-[var(--radius-panel)] border border-line bg-ink-2', className)}>
      <div className="flex items-center justify-between border-b border-line px-4 py-2">
        <span className="font-mono text-[11.5px] text-mute">{title ?? lang}</span>
        <button type="button" onClick={copy} className="inline-flex h-7 items-center gap-1.5 rounded-[4px] px-2 font-mono text-[11px] text-mute transition-colors hover:bg-ink-3 hover:text-fg">
          {state === 'copied' ? <Check className="size-3.5 text-go" /> : <Copy className="size-3.5" />}
          <span aria-live="polite">{state === 'copied' ? 'Copied' : state === 'failed' ? 'Copy failed' : 'Copy'}</span>
        </button>
      </div>
      <pre className="overflow-x-auto px-4 py-4 font-mono text-[13px] leading-relaxed text-[#d8e1e8]">
        <code>
          {code.split('\n').map((line, i) => (
            <span key={i} className="block">
              {line.startsWith('#') ? (
                <span className="text-mute">{line}</span>
              ) : line.startsWith('$ ') ? (
                <>
                  <span className="select-none text-mute">$ </span>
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

/* ------------------------------------------------------------------ Accordion */
export function Accordion({ items, className }: { items: { q: string; a: ReactNode }[]; className?: string }) {
  const [open, setOpen] = useState<number | null>(0);
  const base = useId();
  return (
    <div className={cn('divide-y divide-line border-y border-line', className)}>
      {items.map((it, i) => {
        const isOpen = open === i;
        return (
          <div key={it.q}>
            <h3>
              <button
                type="button"
                id={`${base}-q${i}`}
                aria-expanded={isOpen}
                aria-controls={`${base}-a${i}`}
                onClick={() => setOpen(isOpen ? null : i)}
                className="flex w-full items-center justify-between gap-6 py-4 text-left text-[15px] font-medium text-white transition-colors hover:text-engaged"
              >
                {it.q}
                <ChevronDown className={cn('size-4 shrink-0 text-mute transition-transform duration-200', isOpen && 'rotate-180')} />
              </button>
            </h3>
            <div className="disclosure" data-open={isOpen} id={`${base}-a${i}`} role="region" aria-labelledby={`${base}-q${i}`}>
              <div>
                <div className="pb-5 pr-8 text-[14.5px] leading-relaxed text-fg-2">{it.a}</div>
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}

/* ------------------------------------------------------------------ Video (lazy, muted loop; a still under reduced motion) */
export function Clip({ name, alt, className, aspect = '16 / 9' }: { name: string; alt: string; className?: string; aspect?: string }) {
  const ref = useRef<HTMLVideoElement>(null);
  const [still, setStill] = useState(false);
  useEffect(() => {
    const v = ref.current;
    if (!v) return;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)');
    setStill(reduce.matches);
    if (reduce.matches) return;
    const io = new IntersectionObserver(
      ([e]) => {
        if (e.isIntersecting) {
          if (!v.src) v.src = `/media/${name}.mp4`;
          v.play().catch(() => {});
        } else v.pause();
      },
      { rootMargin: '200px' },
    );
    io.observe(v);
    return () => io.disconnect();
  }, [name]);
  return (
    <video
      ref={ref}
      className={cn('block w-full bg-ink-2 object-cover', className)}
      style={{ aspectRatio: aspect }}
      poster={`/media/${name}.jpg`}
      muted
      loop
      playsInline
      preload="none"
      controls={still}
      src={still ? `/media/${name}.mp4` : undefined}
      aria-label={alt}
      title={alt}
    />
  );
}

/* ------------------------------------------------------------------ Frame: a screen with its address, for captures of the apps */
export function Frame({ children, url, className }: { children: ReactNode; url?: string; className?: string }) {
  return (
    <figure className={cn('overflow-hidden rounded-[var(--radius-media)] border border-line-2 bg-ink-2', className)}>
      {url && (
        <figcaption className="flex items-center gap-2 border-b border-line px-3.5 py-2 font-mono text-[11px] text-mute">
          <span aria-hidden className="size-1.5 rounded-full bg-engaged" />
          <span className="truncate">{url}</span>
        </figcaption>
      )}
      {children}
    </figure>
  );
}

/* ------------------------------------------------------------------ Tabs (arrow keys move between tabs, as the ARIA pattern expects) */
export function Tabs({ tabs, className }: { tabs: { id: string; label: ReactNode; content: ReactNode }[]; className?: string }) {
  const [active, setActive] = useState(tabs[0].id);
  const base = useId();
  const onKey = (e: ReactKeyboardEvent, i: number) => {
    const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const next = tabs[(i + step + tabs.length) % tabs.length];
    setActive(next.id);
    document.getElementById(`${base}-tab-${next.id}`)?.focus();
  };
  return (
    <div className={className}>
      <div role="tablist" className="inline-flex flex-wrap gap-1 border-b border-line">
        {tabs.map((t, i) => {
          const on = active === t.id;
          return (
            <button
              key={t.id}
              id={`${base}-tab-${t.id}`}
              role="tab"
              type="button"
              aria-selected={on}
              aria-controls={`${base}-panel-${t.id}`}
              tabIndex={on ? 0 : -1}
              onClick={() => setActive(t.id)}
              onKeyDown={(e) => onKey(e, i)}
              className={cn('-mb-px border-b-2 px-3.5 py-2 text-[13.5px] font-medium transition-colors duration-150', on ? 'border-engaged text-white' : 'border-transparent text-fg-2 hover:text-white')}
            >
              {t.label}
            </button>
          );
        })}
      </div>
      <div className="mt-5">
        {tabs.map((t) => (
          <div key={t.id} id={`${base}-panel-${t.id}`} role="tabpanel" aria-labelledby={`${base}-tab-${t.id}`} hidden={active !== t.id}>
            {t.content}
          </div>
        ))}
      </div>
    </div>
  );
}
