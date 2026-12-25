import type { ReactNode } from 'react';
import { cn } from '../lib/cn';

export type BarRow = { label: ReactNode; value: number; display: string; detail?: string };

/**
 * A horizontal bar chart that is also a table: one series, one neutral colour, each bar labelled with its value.
 * Rows show `detail` on hover or focus. Screen readers get the table as is.
 */
export function BarTable({ rows, caption, unit, source, empty = 'No data yet.', className }: { rows: BarRow[]; caption: ReactNode; unit: string; source: ReactNode; empty?: ReactNode; className?: string }) {
  const max = Math.max(0, ...rows.map((r) => r.value));
  return (
    <figure className={cn('min-w-0', className)}>
      <table className="w-full border-collapse text-left">
        <caption className="mb-4 text-left text-[14px] font-medium text-white">
          {caption} <span className="font-mono text-[11.5px] font-normal text-mute">({unit})</span>
        </caption>
        <thead className="sr-only">
          <tr>
            <th scope="col">Item</th>
            <th scope="col">Value ({unit})</th>
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 || max === 0 ? (
            <tr>
              <td colSpan={2} className="rounded-[var(--radius-control)] border border-dashed border-line-2 px-4 py-6 text-center text-[13.5px] text-mute">
                {empty}
              </td>
            </tr>
          ) : (
            rows.map((r, i) => (
              <tr key={i} tabIndex={r.detail ? 0 : undefined} className="group relative outline-none">
                <th scope="row" className="w-[34%] py-1.5 pr-3 align-middle text-[13px] font-normal text-fg-2 sm:w-[28%]">
                  {r.label}
                </th>
                <td className="py-1.5 align-middle">
                  <div className="flex items-center gap-2.5">
                    <div className="h-3.5 flex-1">
                      <div
                        className="h-full min-w-[3px] rounded-r-[4px] bg-fg-2 transition-colors duration-150 group-hover:bg-white group-focus-visible:bg-white"
                        style={{ width: `${(r.value / max) * 100}%` }}
                      />
                    </div>
                    <span className="w-[4.5rem] shrink-0 text-right font-mono text-[12.5px] tabular-nums text-white">{r.display}</span>
                  </div>
                  {r.detail && (
                    <div
                      role="tooltip"
                      className="pointer-events-none absolute right-0 top-full z-10 mt-1 translate-y-1 rounded-[var(--radius-control)] border border-line-2 bg-ink-3 px-2.5 py-1.5 font-mono text-[11.5px] text-fg opacity-0 shadow-lg transition-[opacity,transform] duration-150 group-hover:translate-y-0 group-hover:opacity-100 group-focus-visible:translate-y-0 group-focus-visible:opacity-100"
                    >
                      {r.detail}
                    </div>
                  )}
                </td>
              </tr>
            ))
          )}
        </tbody>
      </table>
      <figcaption className="mt-4 border-t border-line pt-3 text-[12px] leading-relaxed text-mute">{source}</figcaption>
    </figure>
  );
}
