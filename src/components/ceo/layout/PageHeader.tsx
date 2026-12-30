import type { ReactNode } from "react";

export function PageHeader({ kicker, title, subtitle, actions }: { kicker?: string; title: string; subtitle?: string; actions?: ReactNode }) {
  return (
    <div className="gos-page-heading mb-6 flex flex-wrap items-end justify-between gap-4 border-b border-white/10 pb-5">
      <div className="min-w-0">
        {kicker ? (
          <p className="mb-2 flex items-center gap-2 text-xs font-bold uppercase tracking-[0.12em] text-zinc-300">
            <span aria-hidden="true" className="h-0.5 w-5 rounded-full bg-[var(--gos-status-danger)]" /> {kicker}
          </p>
        ) : null}
        <h1 className="text-balance text-2xl font-bold leading-tight tracking-tight text-zinc-50 sm:text-3xl">
          {title}
        </h1>
        {subtitle ? <p className="mt-1.5 max-w-[65ch] text-pretty text-sm leading-relaxed text-zinc-300">{subtitle}</p> : null}
      </div>
      {actions ? <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">{actions}</div> : null}
    </div>
  );
}
