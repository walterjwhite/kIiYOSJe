import { NAV_ITEMS } from "./nav-items.js";

/**
 * The bridge between SectionPanel and the sidebar: when a section webview
 * becomes the active editor, the sidebar highlights its row. Kept free of the
 * vscode import so the mapping is testable; NavProvider registers the sink.
 */

type Sink = (navId: string | null) => void;

let sink: Sink | undefined;

/** NavProvider calls this once its webview exists; the returned fn unregisters. */
export function registerNavActiveSink(fn: Sink): () => void {
  sink = fn;
  return () => {
    if (sink === fn) sink = undefined;
  };
}

/**
 * Called by SectionPanel when its webview becomes active. `viewType` is the
 * panel's view type, which equals the nav item's command for every section
 * screen; detail panels (a goal, a signal) match nothing and clear the row.
 */
export function reportActivePanel(viewType: string): void {
  if (!sink) return;
  const item = NAV_ITEMS.find((i) => i.command === viewType);
  sink(item ? item.id : null);
}
