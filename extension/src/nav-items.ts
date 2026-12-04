/**
 * The sidebar's structure, without the vscode import so it can be tested.
 *
 * Two kinds of row: a section link, and a collapsed group for the screens that
 * answer "what did the machine do" rather than "what needs me". Model Trace
 * and System Events live behind Developer so the default path stays
 * Queue → Map → Digest → Signals → Directions → Learnings → Analytics → Journal.
 * The Digest group stays open: its sections are the end-of-day workflow, not
 * diagnostics.
 */

export interface NavItem {
  readonly id: string;
  readonly label: string;
  readonly description?: string;
  readonly icon: string;
  readonly command: string;
  /** Present when the item is nested under a group. */
  readonly group?: string;
}

export interface NavGroup {
  readonly id: string;
  readonly label: string;
  readonly description?: string;
  readonly icon: string;
  /** Rendered expanded rather than collapsed. */
  readonly open?: boolean;
}

export type NavTopLevel =
  | { readonly kind: "item"; readonly item: NavItem }
  | { readonly kind: "group"; readonly group: NavGroup };

export const NAV_GROUPS: readonly NavGroup[] = [
  {
    id: "digest",
    label: "Digest",
    icon: "mail",
    open: true,
  },
  {
    id: "developer",
    label: "Developer",
    icon: "beaker",
  },
];

export const NAV_ITEMS: readonly NavItem[] = [
  {
    id: "queue",
    label: "Queue",
    icon: "inbox",
    command: "mind.queue",
  },
  {
    id: "search",
    label: "Search",
    icon: "search",
    command: "mind.search",
  },
  {
    id: "map",
    label: "Map",
    icon: "link",
    command: "mind.map",
  },
  {
    id: "calendar",
    label: "Calendar",
    icon: "calendar",
    command: "mind.calendar",
  },
  {
    id: "digestOverview",
    label: "Overview",
    icon: "layers",
    command: "mind.digest",
    group: "digest",
  },
  {
    id: "digestTimeSensitive",
    label: "Time-sensitive",
    icon: "clock",
    command: "mind.digest.timeSensitive",
    group: "digest",
  },
  {
    id: "digestNewSignals",
    label: "New signals",
    icon: "bell",
    command: "mind.digest.newSignals",
    group: "digest",
  },
  {
    id: "digestFiled",
    label: "Filed",
    icon: "inbox",
    command: "mind.digest.filed",
    group: "digest",
  },
  {
    id: "digestMoved",
    label: "Removed",
    icon: "trash",
    command: "mind.digest.moved",
    group: "digest",
  },
  {
    id: "signals",
    label: "Signals",
    icon: "rss",
    command: "mind.signals",
  },
  {
    id: "directions",
    label: "Directions",
    icon: "compass",
    command: "mind.directions",
  },
  {
    id: "learnings",
    label: "Learnings",
    icon: "lightbulb",
    command: "mind.learnings",
  },
  {
    id: "policies",
    label: "Policies",
    icon: "layers",
    command: "mind.policies",
  },
  {
    id: "effectors",
    label: "Effectors",
    icon: "beaker",
    command: "mind.effectors",
  },
  {
    id: "activity",
    label: "Activity",
    icon: "pulse",
    command: "mind.activity",
  },
  {
    id: "analytics",
    label: "Analytics",
    icon: "graph",
    command: "mind.analytics",
  },
  {
    id: "journal",
    label: "Journal",
    icon: "book",
    command: "mind.journal",
  },
  {
    id: "systemEvents",
    label: "System Events",
    icon: "list-unordered",
    command: "mind.systemEvents",
    group: "developer",
  },
  {
    id: "modelTrace",
    label: "Model Trace",
    icon: "type-hierarchy",
    command: "mind.modelTrace",
    group: "developer",
  },
  {
    id: "devices",
    label: "Devices",
    icon: "device-desktop",
    command: "mind.devices",
  },
  {
    id: "settings",
    label: "Settings",
    icon: "gear",
    command: "mind.settings",
  },
];

const ORDER: readonly string[] = [
  "queue",
  "search",
  "map",
  "calendar",
  "digest",
  "signals",
  "directions",
  "learnings",
  "policies",
  "effectors",
  "activity",
  "analytics",
  "journal",
  "developer",
  "devices",
  "settings",
];

const byId = new Map(NAV_ITEMS.map((item) => [item.id, item]));

export function navChildren(groupId: string): NavItem[] {
  return NAV_ITEMS.filter((item) => item.group === groupId);
}

/** Rows in the order the sidebar shows them: section links and one group. */
export function navTopLevel(): NavTopLevel[] {
  const rows: NavTopLevel[] = [];
  for (const id of ORDER) {
    const group = NAV_GROUPS.find((g) => g.id === id);
    if (group) {
      rows.push({ kind: "group", group });
      continue;
    }
    const item = byId.get(id);
    if (item) rows.push({ kind: "item", item });
  }
  return rows;
}
