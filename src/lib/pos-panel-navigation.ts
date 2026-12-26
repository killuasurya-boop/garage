// The kiosk guard still owns the URL. Only step back inside an explicitly
// supported visible dialog. Never dismiss a nested confirmation or shift form.
export function stepBackInKiosk() {
  const dialogs = document.querySelectorAll<HTMLElement>(
    '[role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"], dialog[open]',
  );
  if (dialogs.length !== 1) return;
  const dialog = dialogs[0];
  if (dialog.closest('[aria-hidden="true"], [inert]') || dialog.matches("dialog, [role=alertdialog]")) return;
  const button = dialog.querySelector<HTMLButtonElement>("button[data-pos-back]");
  if (button && !button.disabled && button.getClientRects().length) button.click();
}

export function restoreReportPosition(panel: HTMLElement | null, top: number, left: number) {
  const root = panel ?? document.body;
  let finished = false;
  function restore() {
    if (finished) return;
    if (panel) panel.scrollTop = top;
    else window.scrollTo(0, top);
    const table = root.querySelector<HTMLElement>("[data-sales-scroll]");
    if (table) table.scrollLeft = left;
    if (Math.abs((panel?.scrollTop ?? window.scrollY) - top) < 1 &&
        (!left || (table && Math.abs(table.scrollLeft - left) < 1))) stop();
  }
  const observer = new MutationObserver(restore);
  const frame = requestAnimationFrame(restore);
  const timer = window.setTimeout(stop, 2000);
  function stop() {
    finished = true;
    observer.disconnect();
    cancelAnimationFrame(frame);
    window.clearTimeout(timer);
    root.removeEventListener("wheel", stop);
    root.removeEventListener("touchstart", stop);
  }
  root.addEventListener("wheel", stop, { passive: true });
  root.addEventListener("touchstart", stop, { passive: true });
  observer.observe(root, { childList: true, subtree: true });
  return stop;
}
