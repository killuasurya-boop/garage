"use client";

import { Toaster } from "sonner";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { DashboardProvider } from "../store/dashboardStore";
import { Sidebar } from "./Sidebar";
import { Topbar } from "./Topbar";
import { NotificationCenter } from "../panels/NotificationCenter";

export function CeoLayout({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const reducedMotion = useReducedMotion();
  return (
    <DashboardProvider>
      <div
        className="gos-owner min-h-screen bg-[var(--gos-bg-app)] text-zinc-100"
      >
        <div className="flex">
          <Sidebar />
          <div className="flex min-w-0 flex-1 flex-col">
            <Topbar />
            <main className="flex-1">
              <AnimatePresence mode="wait">
                <motion.div
                  key={pathname}
                  initial={false}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: reducedMotion ? 0 : 0.14 }}
                  className="mx-auto w-full max-w-[1680px] p-4 md:p-6 xl:p-8"
                >
                  {children}
                </motion.div>
              </AnimatePresence>
            </main>
          </div>
        </div>
        <NotificationCenter />
        <Toaster theme="dark" position="bottom-right" richColors />
      </div>
    </DashboardProvider>
  );
}
