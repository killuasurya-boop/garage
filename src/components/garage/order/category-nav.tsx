"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { Check, LayoutGrid, Search, X } from "lucide-react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";

export type CategoryTab = { id: string; label: string; count: number };

// Jarak dari atas viewport tempat judul seksi dianggap "aktif" (tinggi bar sticky + napas).
const SPY_OFFSET = 136;

function scrollBehavior(): ScrollBehavior {
  if (typeof window === "undefined") return "auto";
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth";
}

// Bar sticky: pencarian + tab kategori. Tab = anchor ke seksi di halaman yang sama;
// tab aktif mengikuti posisi scroll (scroll-spy). Saat mencari, tab disembunyikan.
export function CategoryNav({
  query,
  onQueryChange,
  tabs,
  resultCount,
  showCurrentCategory = true,
  onTabSelect,
  filters,
}: {
  /** Ambil alih klik tab (true = sudah ditangani), mis. Menu V5 saat filter chip aktif & seksi kategori tersembunyi. */
  filters?: ReactNode;
  onTabSelect?: (id: string) => boolean;
  query: string;
  onQueryChange: (value: string) => void;
  tabs: CategoryTab[];
  resultCount: number;
  showCurrentCategory?: boolean;
}) {
  const [activeId, setActiveId] = useState<string | null>(tabs[0]?.id ?? null);
  const inputRef = useRef<HTMLInputElement>(null);
  const stripRef = useRef<HTMLDivElement | null>(null);
  const navRef = useRef<HTMLDivElement | null>(null);
  const lockRef = useRef(false);
  const refreshSection = useRef<(() => void) | null>(null);
  const unlockTimerRef = useRef<number | null>(null);
  const searching = query.trim().length > 0;

  useEffect(() => () => { if (unlockTimerRef.current) window.clearTimeout(unlockTimerRef.current); }, []);

  useEffect(() => {
    if (searching || !showCurrentCategory || !tabs.length) return;
    let frame = 0;
    const update = () => {
      frame = 0;
      if (lockRef.current) return;
      let current = tabs[0].id;
      for (const tab of tabs) {
        const el = document.getElementById(tab.id);
        if (el && el.getBoundingClientRect().top - (navRef.current?.offsetHeight ?? SPY_OFFSET) - 16 <= 1) current = tab.id;
      }
      // Sudah mentok bawah halaman → kategori terakhir aktif.
      if (window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 4) {
        current = tabs[tabs.length - 1].id;
      }
      setActiveId(current);
    };
    const onScroll = () => {
      if (!frame) frame = window.requestAnimationFrame(update);
    };
    refreshSection.current = onScroll;
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    return () => {
      refreshSection.current = null;
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
      if (frame) window.cancelAnimationFrame(frame);
    };
  }, [searching, tabs, showCurrentCategory]);

  // Tab aktif selalu terlihat di strip horizontal.
  useEffect(() => {
    const strip = stripRef.current;
    if (!strip || !activeId) return;
    const button = strip.querySelector<HTMLElement>(`[data-tab="${activeId}"]`);
    if (!button) return;
    const left = button.offsetLeft;
    const right = left + button.offsetWidth;
    if (left < strip.scrollLeft || right > strip.scrollLeft + strip.clientWidth) {
      strip.scrollTo({ left: left < strip.scrollLeft ? left : right - strip.clientWidth, behavior: scrollBehavior() });
    }
  }, [activeId, searching, showCurrentCategory]);

  function jumpTo(id: string) {
    if (onTabSelect?.(id)) {
      setActiveId(id);
      return;
    }
    const el = document.getElementById(id);
    if (!el) return;
    setActiveId(id);
    // Kunci scroll-spy selama smooth scroll agar tab yang diklik tidak "melompat".
    const behavior = scrollBehavior();
    lockRef.current = behavior === "smooth";
    if (unlockTimerRef.current) window.clearTimeout(unlockTimerRef.current);
    if (lockRef.current) {
      unlockTimerRef.current = window.setTimeout(() => {
        lockRef.current = false;
        refreshSection.current?.();
      }, 800);
    }
    window.scrollTo({ top: Math.max(0, window.scrollY + el.getBoundingClientRect().top - (navRef.current?.offsetHeight ?? SPY_OFFSET)), behavior });
  }

  return (
    <div ref={navRef} className="-mx-4 border-b border-[var(--gm5-line)] bg-[var(--menu-charcoal)] px-4 py-2 shadow-[0_8px_16px_rgba(0,0,0,0.12)] sm:-mx-6 sm:px-6 lg:mx-0 lg:rounded-2xl lg:border lg:px-3">
      <div className="flex gap-2">
        <div className="relative min-w-0 flex-1">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 size-5 -translate-y-1/2 text-zinc-600"
            aria-hidden
          />
          <input
            ref={inputRef}
            type="search"
            value={query}
            onChange={(event) => onQueryChange(event.target.value)}
            maxLength={80}
            enterKeyHint="search"
            className="h-11 w-full rounded-xl border border-transparent bg-zinc-100 pl-10 pr-3 text-base text-zinc-950 outline-none transition-colors placeholder:text-zinc-600 [&:not(:placeholder-shown)]:pr-11 focus:border-[var(--menu-red-bright)] [&::-webkit-search-cancel-button]:hidden"
            placeholder="Cari menu"
            aria-label="Cari menu"
          />
          {query ? (
            <button
              type="button"
              className="absolute right-0 top-1/2 flex size-11 -translate-y-1/2 cursor-pointer items-center justify-center text-zinc-600 hover:text-zinc-950"
              aria-label="Hapus pencarian"
              onClick={() => {
                onQueryChange("");
                inputRef.current?.focus({ preventScroll: true });
              }}
            >
              <X className="size-4" />
            </button>
          ) : null}
        </div>
        {!searching && filters}
        {!searching && tabs.length > 1 && (
          <DropdownMenu>
            <DropdownMenuTrigger className="gm5-icon-btn shrink-0 border border-[var(--gm5-line)] bg-[var(--gm5-surface-flat)]" aria-label="Semua kategori">
              <LayoutGrid className="size-5" aria-hidden />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" collisionPadding={12} className="gm5 z-[85] w-72 max-w-[calc(100vw-24px)] rounded-2xl border border-white/15 bg-[var(--menu-charcoal)] p-2 text-white">
              <p className="px-3 py-2 text-sm font-bold">Semua kategori</p>
              {tabs.map((tab) => (
                <DropdownMenuItem
                  key={tab.id}
                  onSelect={() => jumpTo(tab.id)}
                  className="min-h-11 cursor-pointer gap-3 rounded-xl px-3 focus:bg-white/10 focus:text-white"
                >
                  <span className="min-w-0 flex-1 break-words font-semibold">{tab.label}</span>
                  {showCurrentCategory && activeId === tab.id && <Check className="size-4" aria-label="Aktif" />}
                  <span className="text-[var(--gm5-mute)] tabular-nums">{tab.count}</span>
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>

      {searching ? (
        <p className="mt-2 flex h-9 items-center text-sm text-garage-dim" aria-live="polite">
          <span className="font-mono font-bold tabular-nums text-white">{resultCount}</span>
          <span className="ml-1 truncate">hasil untuk &ldquo;{query.trim()}&rdquo;</span>
        </p>
      ) : (
        <nav
          ref={stripRef}
          aria-label="Kategori menu"
          className="garage-scroll-x gm5-chip-row relative mt-2 flex min-w-0 gap-1"
        >
          {tabs.map((tab) => (
            <button
              key={tab.id}
              type="button"
              data-tab={tab.id}
              aria-current={showCurrentCategory && activeId === tab.id ? "true" : undefined}
              onClick={() => jumpTo(tab.id)}
              className="relative min-h-11 shrink-0 cursor-pointer rounded-xl px-3 text-sm font-semibold text-[var(--gm5-mute)] hover:bg-white/5 hover:text-white focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-white aria-[current=true]:bg-garage-red/15 aria-[current=true]:text-white aria-[current=true]:after:absolute aria-[current=true]:after:inset-x-3 aria-[current=true]:after:bottom-0 aria-[current=true]:after:h-[3px] aria-[current=true]:after:rounded-full aria-[current=true]:after:bg-[var(--menu-red-bright)]"
            >
              {tab.label}
            </button>
          ))}
        </nav>
      )}
    </div>
  );
}
