import type { ReactNode } from "react";

export function Panel({
  title,
  subtitle,
  actions,
  children,
  className = "",
}: {
  title?: string;
  subtitle?: string;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section
      className={`min-w-0 rounded-xl border border-[var(--garage-line)] bg-[var(--gos-bg-surface)] p-4 sm:p-5 ${className}`}
    >
      {(title || actions) && (
        <header className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            {title ? (
              <h3 className="text-balance text-base font-bold tracking-tight text-zinc-50 sm:text-lg">
                {title}
              </h3>
            ) : null}
            {subtitle ? <p className="mt-1 max-w-[65ch] text-sm text-zinc-300">{subtitle}</p> : null}
          </div>
          {actions ? <div className="flex max-w-full flex-wrap items-center gap-2">{actions}</div> : null}
        </header>
      )}
      {children}
    </section>
  );
}
