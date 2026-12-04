import * as vscode from "vscode";
import { installAdapterFromFolder } from "./adapters-install.js";
import {
  type AdaptersView,
  enablePrompt,
  removePrompt,
  sendPrompt,
  stateLabel,
} from "./adapters-model.js";
import { apiFetch } from "./api-client.js";
import { esc, SectionPanel, toggleSwitch } from "./webview-base.js";

interface AudioSettings {
  voice: string;
  speaker: number | null;
  speed: number;
  tone: "calm" | "neutral" | "upbeat";
  piperCommand: string;
  autoDownload: boolean;
}

interface AutolinkSettings {
  enabled: boolean;
  threshold: number;
}

interface FocusSettings {
  limit: number;
  staleDays: number;
  deadlineDays: number;
}

interface TriageSettings {
  filingEnabled: boolean;
  filingConfidence: number;
}

interface MeetingSettings {
  enabled: boolean;
  startTime: string;
  endTime: string;
  earlyMinutes: number;
  imminentMinutes: number;
}

interface DigestPreferences {
  interests: string[];
  mute: string[];
}

interface ResilienceSettings {
  timeoutSeconds: number;
  retries: number;
  retryDelayMs: number;
  breakerFailures: number;
  breakerResetSeconds: number;
  maxConcurrent: number;
  maxPerMinute: number;
}

interface DecisionSettings {
  confidenceMargin: number;
  injectionModelCheck: boolean;
}

interface SendingSwitch {
  enabled: boolean;
  locked: boolean;
}
interface SendingState {
  send: SendingSwitch;
  mailboxWrite: SendingSwitch;
  acknowledgeTrash: SendingSwitch;
}

/** Wording for the two Sending switches; the confirmation is asked in the editor, not the page. */
const SENDING_SWITCHES = {
  send: {
    field: "sendEnabled",
    label: "Let Directions send replies on their own",
    help: "Only Directions set to autonomy: send, and only when every other gate passes. A reply you approve in the Queue does not need this.",
    confirm:
      "Let mind send replies without asking you, for Directions set to autonomy: send? Pause still stops every send.",
    env: "MIND_SEND_ENABLED",
  },
  mailboxWrite: {
    field: "mailboxWriteEnabled",
    label: "Allow moving mail to Trash",
    help: "Only for Directions whose resolve rule says trash, when the pull request or issue is closed. Gmail keeps Trash for 30 days, and Restore brings a message back.",
    confirm:
      "Let mind move mail to Trash when a Direction's resolve rule says so? Pause still stops it, and Restore brings a message back.",
    env: "MIND_MAILBOX_WRITE_ENABLED",
  },
  acknowledgeTrash: {
    field: "acknowledgeTrash",
    label: "Acknowledge moves mail to Trash",
    help: "When you press Acknowledge on an email signal, the email also goes to Trash. Gmail keeps Trash for 30 days, and Restore brings it back. Signals that are not mail are unaffected.",
    confirm:
      "Move mail to Trash whenever you acknowledge it? Pause still stops it, and Restore brings a message back.",
    env: "MIND_ACK_TRASH_ENABLED",
  },
} as const;

interface SensitiveTopic {
  name: string;
  keywords: string[];
  enabled: boolean;
}

interface SensitiveSettings {
  topics: SensitiveTopic[];
}

interface LearningSettings {
  windowStart: string;
  windowEnd: string;
  idleEnabled: boolean;
  idleMinutes: number;
  minNewDecisions: number;
  minGapMinutes: number;
  reproposeAfterDays: number;
}

interface ClarifySettings {
  reviewBeforeSend: boolean;
  autoAcceptThreshold: number | null;
  trustWindow: number;
  maxAgentMessages: number;
  maxAutoPerDay: number;
  expireHours: number;
}

const SETTINGS_STYLE = `
  .form { display: grid; grid-template-columns: 160px minmax(0, 420px); gap: 8px 12px; align-items: center; margin: 8px 0 12px; }
  .form .hint { grid-column: 2; margin-top: -4px; }
  .setabs { display: flex; gap: 4px; flex-wrap: wrap; margin: 0 0 1.1em; padding-bottom: 0.6em; border-bottom: 1px solid var(--mind-border); }
  .setab { padding: 5px 12px; min-height: 0; border: 1px solid transparent; border-bottom: none; border-radius: 6px 6px 0 0; background: transparent; color: inherit; opacity: 0.65; font-weight: 500; }
  .setab:hover:not(:disabled) { background: var(--mind-surface); opacity: 1; box-shadow: none; }
  .setab.on { background: var(--mind-surface); border-color: var(--mind-border); opacity: 1; font-weight: 600; }
  .setsec h2:first-child { margin-top: 0.6em; }
  .setsearch { display: flex; gap: 8px; align-items: center; margin: 8px 0 12px; }
  .setsearch input { flex: 1; min-width: 0; }
  .setsearch-count { flex: none; }
  mark.set-hit { background: color-mix(in srgb, var(--mind-accent) 30%, transparent); color: inherit; padding: 0 1px; border-radius: 3px; }
`;

/**
 * Settings sections shown one at a time. The ids match the `data-sec`
 * wrappers in render(); the page switches between them without telling the
 * extension, so unsaved form edits are never wiped by a re-render.
 */
const SETTINGS_TABS = [
  { id: "goals", label: "Goals & learning" },
  { id: "channels", label: "Channels" },
  { id: "triage", label: "Triage" },
  { id: "model", label: "Model" },
  { id: "safety", label: "Safety" },
  { id: "time", label: "Time & scheduling" },
  { id: "display", label: "Display & sound" },
] as const;

const SETTINGS_SCRIPT = `
(function () {
  function val(id) { return document.getElementById(id).value; }
  var audio = document.getElementById('save-audio');
  if (audio) audio.addEventListener('click', function () {
    post({
      command: 'saveAudio',
      voice: val('a-voice').trim(),
      speed: Number(val('a-speed')),
      tone: val('a-tone'),
      speaker: val('a-speaker').trim() === '' ? null : Number(val('a-speaker')),
      piperCommand: val('a-command').trim()
    });
  });
  var learning = document.getElementById('save-learning');
  if (learning) learning.addEventListener('click', function () {
    post({
      command: 'saveLearning',
      windowStart: val('lw-start'),
      windowEnd: val('lw-end'),
      idleEnabled: document.getElementById('li-enabled').checked,
      idleMinutes: Number(val('li-idle')),
      minNewDecisions: Number(val('li-decisions')),
      minGapMinutes: Number(val('li-gap')),
      reproposeAfterDays: Number(val('li-cooldown'))
    });
  });
  var clarify = document.getElementById('save-clarify');
  if (clarify) clarify.addEventListener('click', function () {
    var t = val('cl-threshold').trim();
    post({
      command: 'saveClarify',
      reviewBeforeSend: document.getElementById('cl-review').checked,
      autoAcceptThreshold: t === '' ? null : Number(t),
      trustWindow: Number(val('cl-window')),
      maxAgentMessages: Number(val('cl-messages')),
      maxAutoPerDay: Number(val('cl-day')),
      expireHours: Number(val('cl-expire'))
    });
  });
  var focus = document.getElementById('save-focus');
  if (focus) focus.addEventListener('click', function () {
    post({
      command: 'saveFocus',
      limit: Number(val('fo-limit')),
      staleDays: Number(val('fo-stale')),
      deadlineDays: Number(val('fo-deadline'))
    });
  });
  var triage = document.getElementById('save-triage');
  if (triage) triage.addEventListener('click', function () {
    post({
      command: 'saveTriage',
      filingEnabled: document.getElementById('tr-on').checked,
      filingConfidence: Number(val('tr-conf')),
      interests: val('tr-int'),
      mute: val('tr-mute')
    });
  });
  var meetings = document.getElementById('save-meetings');
  if (meetings) meetings.addEventListener('click', function () {
    post({
      command: 'saveMeetings',
      enabled: document.getElementById('mt-on').checked,
      startTime: val('mt-start'),
      endTime: val('mt-end'),
      earlyMinutes: Number(val('mt-early')),
      imminentMinutes: Number(val('mt-soon'))
    });
  });
  var resilience = document.getElementById('save-resilience');
  if (resilience) resilience.addEventListener('click', function () {
    post({
      command: 'saveResilience',
      timeoutSeconds: Number(val('rs-timeout')),
      retries: Number(val('rs-retries')),
      retryDelayMs: Number(val('rs-delay')),
      breakerFailures: Number(val('rs-failures')),
      breakerResetSeconds: Number(val('rs-reset')),
      maxConcurrent: Number(val('rs-concurrent')),
      maxPerMinute: Number(val('rs-per-minute'))
    });
  });
  var decision = document.getElementById('save-decision');
  if (decision) decision.addEventListener('click', function () {
    post({
      command: 'saveDecision',
      confidenceMargin: Number(val('dc-margin')),
      injectionModelCheck: document.getElementById('dc-injection').checked
    });
  });
  var sensitive = document.getElementById('save-sensitive');
  if (sensitive) sensitive.addEventListener('click', function () {
    var topics = [];
    document.querySelectorAll('.st-row').forEach(function (row) {
      topics.push({
        name: row.querySelector('.st-name').value,
        keywords: row.querySelector('.st-kw').value,
        enabled: row.querySelector('.st-on').checked
      });
    });
    post({ command: 'saveSensitive', topics: topics });
  });
  var link = document.getElementById('save-threshold');
  if (link) link.addEventListener('click', function () {
    post({ command: 'saveThreshold', threshold: Number(val('l-threshold')) });
  });
  var time = document.getElementById('save-time');
  if (time) time.addEventListener('click', function () {
    var tz = val('t-tz').trim();
    post({ command: 'saveTime', timezone: tz === '' ? null : tz });
  });
})();

// Section tabs and settings search. Tabs show one group at a time without a
// round trip, so form edits in other groups survive. Search instead shows the
// matching h2 groups across every tab, highlights the matched text, and keeps
// the query in the webview's own state so a save or refresh does not lose it.
(function () {
  var bar = document.querySelector('.setabs');
  var input = document.getElementById('settings-search');
  var count = document.getElementById('settings-search-count');
  var none = document.getElementById('settings-no-results');
  var state = vscode.getState() || {};
  var sections = Array.prototype.slice.call(document.querySelectorAll('.setsec'));
  var groups = [];
  var firstId = sections.length ? sections[0].getAttribute('data-sec') : '';

  function norm(s) { return String(s).replace(/\\s+/g, ' ').trim().toLowerCase(); }
  function tabLabel(sec) {
    var b = bar && bar.querySelector('.setab[data-sec="' + sec.getAttribute('data-sec') + '"]');
    return b ? norm(b.textContent) : '';
  }
  function cleanText(el) {
    var clone = el.cloneNode(true);
    clone.querySelectorAll('button,input,textarea,select,script,style,noscript').forEach(function (n) {
      n.remove();
    });
    return norm(clone.textContent);
  }
  function eachChild(fn) {
    sections.forEach(function (sec) {
      Array.prototype.forEach.call(sec.children, function (child) {
        if (child.nodeType === 1) fn(child);
      });
    });
  }
  function showTab(id) {
    document.querySelectorAll('.setsec').forEach(function (s) {
      s.hidden = s.getAttribute('data-sec') !== id;
    });
    if (bar) {
      bar.querySelectorAll('.setab').forEach(function (b) {
        b.classList.toggle('on', b.getAttribute('data-sec') === id);
      });
    }
    state.section = id;
    vscode.setState(state);
  }
  function clearMarks() {
    document.querySelectorAll('.setsec mark.set-hit').forEach(function (mark) {
      var parent = mark.parentNode;
      while (mark.firstChild) parent.insertBefore(mark.firstChild, mark);
      parent.removeChild(mark);
    });
  }
  function eachText(node, fn) {
    if (node.nodeType === 3) {
      fn(node);
      return;
    }
    if (node.nodeType !== 1) return;
    var tag = node.tagName;
    if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'NOSCRIPT' || tag === 'BUTTON' ||
        tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || tag === 'MARK') return;
    for (var i = 0; i < node.childNodes.length; i++) eachText(node.childNodes[i], fn);
  }
  function wrapMatches(node, terms) {
    var text = node.nodeValue || '';
    var lower = text.toLowerCase();
    var ranges = [];
    terms.forEach(function (term) {
      var start = 0;
      while (start < lower.length && (start = lower.indexOf(term, start)) >= 0) {
        ranges.push({ start: start, end: start + term.length });
        start += term.length;
      }
    });
    if (!ranges.length) return;
    ranges.sort(function (a, b) { return a.start - b.start || a.end - b.end; });
    var merged = [];
    ranges.forEach(function (r) {
      var last = merged[merged.length - 1];
      if (last && r.start <= last.end) last.end = Math.max(last.end, r.end);
      else merged.push({ start: r.start, end: r.end });
    });
    var frag = document.createDocumentFragment();
    var pos = 0;
    merged.forEach(function (r) {
      if (r.start > pos) frag.appendChild(document.createTextNode(text.slice(pos, r.start)));
      var mark = document.createElement('mark');
      mark.className = 'set-hit';
      mark.textContent = text.slice(r.start, r.end);
      frag.appendChild(mark);
      pos = r.end;
    });
    if (pos < text.length) frag.appendChild(document.createTextNode(text.slice(pos)));
    node.parentNode.replaceChild(frag, node);
  }
  function highlight(root, terms) {
    var nodes = [];
    eachText(root, function (node) { nodes.push(node); });
    nodes.forEach(function (node) { wrapMatches(node, terms); });
  }

  sections.forEach(function (sec) {
    var current = null;
    Array.prototype.forEach.call(sec.children, function (child) {
      if (child.nodeType !== 1) return;
      if (child.tagName === 'H2') {
        current = { sec: sec, nodes: [child] };
        groups.push(current);
      } else if (current) {
        current.nodes.push(child);
      }
    });
  });
  groups.forEach(function (g) {
    var text = tabLabel(g.sec);
    g.nodes.forEach(function (n) { text += ' ' + cleanText(n); });
    g.text = norm(text);
    g.nodes.forEach(function (n) { n._mindSettingsGroup = g; });
  });

  function applySearch() {
    var raw = input ? String(input.value || '').slice(0, 200) : '';
    var query = norm(raw);
    var terms = query ? query.split(/\\s+/) : [];
    var searching = terms.length > 0;
    state.search = raw;
    vscode.setState(state);
    clearMarks();

    var hits = 0;
    groups.forEach(function (g) {
      g.hit = searching && terms.every(function (term) { return g.text.indexOf(term) >= 0; });
      if (g.hit) hits++;
    });

    if (!searching) {
      if (bar) bar.hidden = false;
      eachChild(function (child) { child.hidden = false; });
      showTab(state.section || firstId);
      if (count) count.textContent = '';
      if (none) none.hidden = true;
      return;
    }

    if (bar) bar.hidden = true;
    sections.forEach(function (sec) {
      var any = false;
      Array.prototype.forEach.call(sec.children, function (child) {
        if (child.nodeType !== 1) return;
        var g = child._mindSettingsGroup;
        var show = !!(g && g.hit);
        child.hidden = !show;
        if (show) any = true;
      });
      sec.hidden = !any;
    });
    groups.forEach(function (g) {
      if (g.hit) g.nodes.forEach(function (n) { highlight(n, terms); });
    });
    if (count) count.textContent = hits + (hits === 1 ? ' setting' : ' settings');
    if (none) {
      none.hidden = hits !== 0;
      none.textContent = 'No settings match “' + raw.trim() + '”.';
    }
  }

  if (bar) {
    bar.addEventListener('click', function (e) {
      var b = e.target.closest('.setab');
      if (!b) return;
      e.stopPropagation();
      showTab(b.getAttribute('data-sec'));
    });
  }
  if (input) {
    input.value = state.search || '';
    input.addEventListener('input', applySearch);
    input.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && input.value) {
        input.value = '';
        applySearch();
        e.stopPropagation();
      }
    });
  }
  applySearch();
})();
`;

interface DisplaySettings {
  showSubject: boolean;
  showCc: boolean;
  showBcc: boolean;
  preferHtmlBody: boolean;
}

interface TimeSettings {
  timezone: string | null;
}

/**
 * Settings — which signal fields/attributes the extension shows by
 * default (GET/PUT /admin/display). A signal can carry more than a quick
 * glance shows (subject, Cc, Bcc, an HTML body alongside the plain-text
 * one); this is where that's turned on or off, rather than always showing
 * everything a signal might have.
 */
export class SettingsPanel extends SectionPanel {
  private static current: SettingsPanel | undefined;
  private settings: DisplaySettings | undefined;
  private audio: AudioSettings | undefined;
  private autolink: AutolinkSettings | undefined;
  private learning: LearningSettings | undefined;
  private clarify: ClarifySettings | undefined;
  private adapters: AdaptersView | undefined;
  private sensitive: SensitiveSettings | undefined;
  private resilience: ResilienceSettings | undefined;
  private decision: DecisionSettings | undefined;
  private sending: SendingState | undefined;
  private focus: FocusSettings | undefined;
  private triage: TriageSettings | undefined;
  private meetings: MeetingSettings | undefined;
  private digest: DigestPreferences | undefined;
  private time: TimeSettings | undefined;
  private notice: string | undefined;
  private loadError: string | undefined;

  static show(): void {
    if (SettingsPanel.current) {
      SettingsPanel.current.reveal();
      return;
    }
    SettingsPanel.current = new SettingsPanel();
  }

  private constructor() {
    super("mind.settings", "Settings — mind");
    this.load();
  }

  protected onDispose(): void {
    SettingsPanel.current = undefined;
  }

  protected onMessage(msg: unknown): void {
    const m = msg as {
      command?: string;
      field?: string;
      voice?: string;
      speed?: number;
      tone?: AudioSettings["tone"];
      speaker?: number | null;
      piperCommand?: string;
      threshold?: number;
      windowStart?: string;
      windowEnd?: string;
      idleEnabled?: boolean;
      idleMinutes?: number;
      minNewDecisions?: number;
      minGapMinutes?: number;
      injectionModelCheck?: boolean;
      reproposeAfterDays?: number;
      startTime?: string;
      endTime?: string;
      earlyMinutes?: number;
      imminentMinutes?: number;
      topics?: { name?: string; keywords?: string; enabled?: boolean }[];
      timeoutSeconds?: number;
      retries?: number;
      retryDelayMs?: number;
      breakerFailures?: number;
      breakerResetSeconds?: number;
      maxConcurrent?: number;
      maxPerMinute?: number;
      confidenceMargin?: number;
      limit?: number;
      staleDays?: number;
      deadlineDays?: number;
      filingEnabled?: boolean;
      filingConfidence?: number;
      interests?: string;
      mute?: string;
      id?: string;
      enabled?: boolean;
      reviewBeforeSend?: boolean;
      autoAcceptThreshold?: number | null;
      trustWindow?: number;
      maxAgentMessages?: number;
      maxAutoPerDay?: number;
      expireHours?: number;
      timezone?: string | null;
    };
    if (m.command === "refresh") this.load();
    else if (m.command === "toggleField" && m.field) this.toggleField(m.field);
    else if (
      m.command === "toggleSending" &&
      (m.field === "send" || m.field === "mailboxWrite" || m.field === "acknowledgeTrash")
    ) {
      void this.toggleSending(m.field);
    } else if (m.command === "toggleAutoDownload" && this.audio) {
      void this.saveAudio({ ...this.audio, autoDownload: !this.audio.autoDownload });
    } else if (m.command === "saveAudio" && this.audio) {
      void this.saveAudio({
        ...this.audio,
        voice: String(m.voice ?? ""),
        speed: Number(m.speed),
        tone: m.tone ?? this.audio.tone,
        speaker: m.speaker ?? null,
        piperCommand: String(m.piperCommand ?? ""),
      });
    } else if (m.command === "toggleAutolink" && this.autolink) {
      void this.saveAutolink({ ...this.autolink, enabled: !this.autolink.enabled });
    } else if (m.command === "saveLearning" && this.learning) {
      void this.save(
        "/admin/learning",
        {
          windowStart: String(m.windowStart ?? ""),
          windowEnd: String(m.windowEnd ?? ""),
          idleEnabled: m.idleEnabled === true,
          idleMinutes: Number(m.idleMinutes),
          minNewDecisions: Number(m.minNewDecisions),
          minGapMinutes: Number(m.minGapMinutes),
          reproposeAfterDays: Number(m.reproposeAfterDays),
        },
        "Learning settings saved.",
        (v) => (this.learning = v),
      );
    } else if (m.command === "installPack") {
      void installAdapterFromFolder().then(() => this.load());
    } else if (m.command === "enablePack" && m.id) {
      void this.packAction(m.id, "enable");
    } else if (m.command === "disablePack" && m.id) {
      void this.packAction(m.id, "disable");
    } else if (m.command === "sendPack" && m.id) {
      void this.packSend(m.id, m.enabled === true);
    } else if (m.command === "removePack" && m.id) {
      void this.packAction(m.id, "remove");
    } else if (m.command === "saveClarify" && this.clarify) {
      void this.save(
        "/admin/clarify",
        {
          reviewBeforeSend: m.reviewBeforeSend === true,
          autoAcceptThreshold:
            m.autoAcceptThreshold === null || m.autoAcceptThreshold === undefined
              ? null
              : Number(m.autoAcceptThreshold),
          trustWindow: Number(m.trustWindow),
          maxAgentMessages: Number(m.maxAgentMessages),
          maxAutoPerDay: Number(m.maxAutoPerDay),
          expireHours: Number(m.expireHours),
        },
        "Question and conversation settings saved.",
        (v) => (this.clarify = v),
      );
    } else if (m.command === "saveFocus" && this.focus) {
      void this.save(
        "/admin/focus",
        {
          limit: Number(m.limit),
          staleDays: Number(m.staleDays),
          deadlineDays: Number(m.deadlineDays),
        },
        "Focus settings saved.",
        (v) => (this.focus = v),
      );
    } else if (m.command === "saveTriage" && this.triage && this.digest) {
      const lines = (text: string | undefined) =>
        String(text ?? "")
          .split("\n")
          .map((l) => l.trim())
          .filter((l) => l !== "");
      void (async () => {
        await this.save(
          "/admin/triage",
          {
            filingEnabled: m.filingEnabled === true,
            filingConfidence: Number(m.filingConfidence),
          },
          "Filing settings saved.",
          (v) => (this.triage = v),
        );
        await this.save(
          "/admin/digest",
          { interests: lines(m.interests), mute: lines(m.mute) },
          "Digest settings saved.",
          (v) => (this.digest = v),
        );
      })();
    } else if (m.command === "saveMeetings" && this.meetings) {
      void this.save(
        "/admin/meetings",
        {
          enabled: m.enabled === true,
          startTime: String(m.startTime ?? ""),
          endTime: String(m.endTime ?? ""),
          earlyMinutes: Number(m.earlyMinutes),
          imminentMinutes: Number(m.imminentMinutes),
        },
        "Meeting settings saved.",
        (v) => (this.meetings = v),
      );
    } else if (m.command === "saveResilience" && this.resilience) {
      void this.save(
        "/admin/resilience",
        {
          timeoutSeconds: Number(m.timeoutSeconds),
          retries: Number(m.retries),
          retryDelayMs: Number(m.retryDelayMs),
          breakerFailures: Number(m.breakerFailures),
          breakerResetSeconds: Number(m.breakerResetSeconds),
          maxConcurrent: Number(m.maxConcurrent),
          maxPerMinute: Number(m.maxPerMinute),
        },
        "Model call settings saved.",
        (v) => (this.resilience = v),
      );
    } else if (m.command === "saveDecision" && this.decision) {
      void this.save(
        "/admin/decision",
        {
          confidenceMargin: Number(m.confidenceMargin),
          injectionModelCheck: m.injectionModelCheck === true,
        },
        "Decision settings saved.",
        (v) => (this.decision = v),
      );
    } else if (m.command === "saveSensitive" && this.sensitive) {
      const rows = Array.isArray(m.topics) ? m.topics : [];
      // A row with no name is dropped, which is how a topic is removed.
      const topics = rows
        .filter((r) => typeof r.name === "string" && r.name.trim() !== "")
        .map((r) => ({
          name: String(r.name).trim(),
          keywords: String(r.keywords ?? "")
            .split("\n")
            .map((k) => k.trim())
            .filter((k) => k !== ""),
          enabled: r.enabled === true,
        }));
      void this.save(
        "/admin/sensitive",
        { topics },
        "Sensitive topics saved.",
        (v) => (this.sensitive = v),
      );
    } else if (m.command === "saveThreshold" && this.autolink) {
      void this.saveAutolink({ ...this.autolink, threshold: Number(m.threshold) });
    } else if (m.command === "saveTime" && this.time) {
      void this.save(
        "/admin/time",
        { timezone: m.timezone ? String(m.timezone) : null },
        "Time settings saved.",
        (v) => (this.time = v),
      );
    }
  }

  private packSummary(id: string) {
    return this.adapters?.packs.find((p) => p.id === id)?.summary ?? null;
  }

  /** Enable, disable, or remove an adapter pack. Enabling and removing ask first. */
  private async packAction(id: string, action: "enable" | "disable" | "remove"): Promise<void> {
    const summary = this.packSummary(id);
    if (summary && action !== "disable") {
      const label = action === "enable" ? "Enable" : "Remove";
      const pick = await vscode.window.showWarningMessage(
        action === "enable" ? enablePrompt(summary) : removePrompt(summary),
        { modal: true },
        label,
      );
      if (pick !== label) return;
    }
    try {
      if (action === "remove") {
        await apiFetch(`/adapters/${encodeURIComponent(id)}`, { method: "DELETE" });
      } else {
        await apiFetch(`/adapters/${encodeURIComponent(id)}/${action}`, { method: "POST" });
      }
      this.notice = `Adapter ${id}: ${action === "remove" ? "removed" : action === "enable" ? "enabled" : "disabled"}.`;
    } catch (err) {
      this.notice = `Not changed: ${String(err).slice(0, 300)}`;
    }
    await this.load();
  }

  /** The pack's own send switch. Turning it on asks first. */
  private async packSend(id: string, enabled: boolean): Promise<void> {
    const summary = this.packSummary(id);
    if (enabled && summary) {
      const label = "Allow sending";
      const pick = await vscode.window.showWarningMessage(
        sendPrompt(summary),
        { modal: true },
        label,
      );
      if (pick !== label) return;
    }
    try {
      await apiFetch(`/adapters/${encodeURIComponent(id)}/send`, {
        method: "POST",
        body: JSON.stringify({ enabled }),
      });
      this.notice = `Adapter ${id}: sending ${enabled ? "on" : "off"}.`;
    } catch (err) {
      this.notice = `Not changed: ${String(err).slice(0, 300)}`;
    }
    await this.load();
  }

  private async load(): Promise<void> {
    try {
      // Every result is assigned; render() shows nothing until all of them are.
      [
        this.settings,
        this.audio,
        this.autolink,
        this.learning,
        this.clarify,
        this.adapters,
        this.sensitive,
        this.resilience,
        this.decision,
        this.sending,
        this.focus,
        this.triage,
        this.digest,
        this.meetings,
        this.time,
      ] = await Promise.all([
        apiFetch<DisplaySettings>("/admin/display"),
        apiFetch<AudioSettings>("/admin/audio"),
        apiFetch<AutolinkSettings>("/admin/autolink"),
        apiFetch<LearningSettings>("/admin/learning"),
        apiFetch<ClarifySettings>("/admin/clarify"),
        apiFetch<AdaptersView>("/adapters"),
        apiFetch<SensitiveSettings>("/admin/sensitive"),
        apiFetch<ResilienceSettings>("/admin/resilience"),
        apiFetch<DecisionSettings>("/admin/decision"),
        apiFetch<SendingState>("/admin/sending"),
        apiFetch<FocusSettings>("/admin/focus"),
        apiFetch<TriageSettings>("/admin/triage"),
        apiFetch<DigestPreferences>("/admin/digest"),
        apiFetch<MeetingSettings>("/admin/meetings"),
        apiFetch<TimeSettings>("/admin/time"),
      ]);
      this.loadError = undefined;
    } catch (err) {
      this.loadError = String(err);
    }
    this.render();
  }

  private async toggleField(field: string): Promise<void> {
    if (!this.settings) return;
    const key = field as keyof DisplaySettings;
    const updated: DisplaySettings = { ...this.settings, [key]: !this.settings[key] };
    try {
      await apiFetch("/admin/display", { method: "PUT", body: JSON.stringify(updated) });
    } catch (err) {
      this.loadError = String(err);
      this.render();
      return;
    }
    this.settings = updated;
    this.render();
  }

  /**
   * Turns a Sending switch on or off. Turning one on asks first, in a modal the
   * page cannot answer for you. A switch the environment sets is not changed.
   */
  private async toggleSending(which: "send" | "mailboxWrite" | "acknowledgeTrash"): Promise<void> {
    const current = this.sending?.[which];
    if (!current || current.locked) return;
    const spec = SENDING_SWITCHES[which];
    const next = !current.enabled;
    if (next) {
      const yes = "Turn on";
      const pick = await vscode.window.showWarningMessage(spec.confirm, { modal: true }, yes);
      if (pick !== yes) return;
    }
    try {
      this.sending = await apiFetch<SendingState>("/admin/sending", {
        method: "PUT",
        body: JSON.stringify({ [spec.field]: next }),
      });
      this.notice = `${spec.label}: ${next ? "on" : "off"}.`;
    } catch (err) {
      this.notice = `Not saved: ${String(err).slice(0, 300)}`;
    }
    this.render();
  }

  /** The server validates; a rejection is shown here instead of being swallowed. */
  private async saveAudio(next: AudioSettings): Promise<void> {
    await this.save("/admin/audio", next, "Audio settings saved.", (v) => (this.audio = v));
  }

  private async saveAutolink(next: AutolinkSettings): Promise<void> {
    await this.save(
      "/admin/autolink",
      next,
      "Auto-link settings saved.",
      (v) => (this.autolink = v),
    );
  }

  private async save<T>(path: string, next: T, ok: string, apply: (v: T) => void): Promise<void> {
    try {
      await apiFetch(path, { method: "PUT", body: JSON.stringify(next) });
      apply(next);
      this.notice = ok;
    } catch (err) {
      this.notice = `Not saved: ${String(err).slice(0, 300)}`;
    }
    this.render();
  }

  private render(): void {
    if (this.isDisposed) return;
    if (this.loadError) {
      this.panel.webview.html = this.shell(
        "Settings",
        `<p class="danger">Can't reach the mind server.</p>
         <p class="sub">${esc(this.loadError)}</p>
         <button data-action="refresh">↺ Retry</button>`,
      );
      return;
    }

    const s = this.settings;
    const a = this.audio;
    const l = this.autolink;
    const w = this.learning;
    const cl = this.clarify;
    const ad = this.adapters;
    const sens = this.sensitive;
    const r = this.resilience;
    const dc = this.decision;
    const sd = this.sending;
    const f = this.focus;
    const tr = this.triage;
    const dg = this.digest;
    const mt = this.meetings;
    const tm = this.time;
    if (
      !s ||
      !a ||
      !l ||
      !w ||
      !cl ||
      !ad ||
      !sens ||
      !r ||
      !dc ||
      !sd ||
      !f ||
      !tr ||
      !dg ||
      !mt ||
      !tm
    ) {
      return;
    }

    const topicRow = (t: SensitiveTopic | undefined, i: number) => `
        <tr class="st-row">
          <td><input type="checkbox" class="st-on"${t?.enabled === false ? "" : " checked"} aria-label="Topic on" /></td>
          <td><input type="text" class="st-name" value="${esc(t?.name ?? "")}" placeholder="new topic" maxlength="40" aria-label="Topic name ${i + 1}" /></td>
          <td><textarea class="st-kw" rows="3" spellcheck="false" aria-label="Keywords for topic ${i + 1}">${esc((t?.keywords ?? []).join("\n"))}</textarea></td>
        </tr>`;
    const topicRows = [
      ...sens.topics.map((t, i) => topicRow(t, i)),
      topicRow(undefined, sens.topics.length),
    ].join("");

    const row = (field: keyof DisplaySettings, label: string) => `
      <tr>
        <td>${toggleSwitch(s[field], "toggleField", { field })}</td>
        <td>${esc(label)}</td>
              </tr>
    `;

    const tabs = SETTINGS_TABS.map(
      (t) => `<button type="button" class="setab" data-sec="${t.id}">${t.label}</button>`,
    ).join("");

    const body = `
      <div class="setsearch">
        <input id="settings-search" type="search" maxlength="200" placeholder="Filter settings" aria-label="Filter settings" autocomplete="off" />
        <span id="settings-search-count" class="meta setsearch-count" aria-live="polite"></span>
      </div>
      <p id="settings-no-results" class="empty" hidden>No settings match your search.</p>
      <nav class="setabs" aria-label="Settings sections">${tabs}</nav>

      <div class="setsec" data-sec="goals">
      <h2>Auto-link to goals</h2>
      <div class="form">
        <label>Automatic linking</label>
        <div>${toggleSwitch(l.enabled, "toggleAutolink", {})}</div>
        <label for="l-threshold">Minimum confidence</label>
        <div><input id="l-threshold" type="number" min="0.5" max="1" step="0.05" value="${l.threshold}" /> <button id="save-threshold">Save</button></div>
      </div>

      <h2>Learning loop</h2>
      <p class="sub">The learning loop reads the last 7 days of your decisions and suggests changes to Directions. It may also ask the AI model for an explanation. It runs once a night inside the window below, and also when you have been idle and enough new decisions have come in. Times are 24-hour, in this computer's time zone. If the end is earlier than the start, the window crosses midnight.</p>
      <div class="form">
        <label for="lw-start">Window starts</label>
        <input id="lw-start" type="time" value="${esc(w.windowStart)}" />
        <label for="lw-end">Window ends</label>
        <input id="lw-end" type="time" value="${esc(w.windowEnd)}" />
        <label for="li-enabled">Run when idle</label>
        <div><input id="li-enabled" type="checkbox"${w.idleEnabled ? " checked" : ""} /></div>
        <label for="li-idle">Idle after (minutes)</label>
        <input id="li-idle" type="number" min="1" max="240" step="1" value="${w.idleMinutes}" />
        <label for="li-decisions">New decisions needed</label>
        <input id="li-decisions" type="number" min="1" max="1000" step="1" value="${w.minNewDecisions}" />
        <label for="li-gap">At least this many minutes apart</label>
        <input id="li-gap" type="number" min="5" max="1440" step="1" value="${w.minGapMinutes}" />
        <label for="li-cooldown">Don't repeat a suggestion for (days)</label>
        <input id="li-cooldown" type="number" min="1" max="365" step="1" value="${w.reproposeAfterDays}" />
        <span></span>
        <div class="sub">After you accept or reject a suggestion, an identical one is held back for this many days. The default is 30. A decision is a reply you approve, a draft you discard, or a signal you move to another Direction. Idle means no signal was processed and nothing was decided for the idle time.</div>
        <span></span>
        <div><button id="save-learning">Save learning settings</button></div>
      </div>

      <h2>Questions and conversations</h2>
      <p class="sub">When you Ask the questions on a goal, replies from that person can be handled in a conversation. With review before send on, every message the agent would send waits in the Queue for you to approve, edit, or discard. With it off, the agent sends by itself only fixed text and your own accepted questions, only when the matched Direction is at send and every send setting allows it. Anything that is not an answer or a thank-you always comes to you.</p>
      <div class="form">
        <label for="cl-review">Review before send</label>
        <div><input id="cl-review" type="checkbox"${cl.reviewBeforeSend ? " checked" : ""} /></div>
        <label for="cl-threshold">Accept suggested questions without asking at</label>
        <input id="cl-threshold" type="number" min="0.5" max="1" step="0.05" value="${cl.autoAcceptThreshold ?? ""}" placeholder="never" />
        <span></span>
        <div class="sub">A share from 0.5 to 1. Once you have accepted at least that share of your last decisions on suggestions (and made at least 10), new suggestions are accepted for you. Leave empty to always decide yourself.</div>
        <label for="cl-window">Decisions it looks at</label>
        <input id="cl-window" type="number" min="10" max="200" step="1" value="${cl.trustWindow}" />
        <label for="cl-messages">Messages the agent writes at most</label>
        <input id="cl-messages" type="number" min="1" max="10" step="1" value="${cl.maxAgentMessages}" />
        <label for="cl-day">Sent on its own per day at most</label>
        <input id="cl-day" type="number" min="0" max="100" step="1" value="${cl.maxAutoPerDay}" />
        <label for="cl-expire">Give up after (hours)</label>
        <input id="cl-expire" type="number" min="1" max="720" step="1" value="${cl.expireHours}" />
        <span></span>
        <div><button id="save-clarify">Save question settings</button></div>
      </div>
      </div>

      <div class="setsec" data-sec="channels">
      <h2>Adapters</h2>
      <p class="sub">Built-in sources read your accounts with your own credentials. An adapter pack adds another source without changing mind: it is a folder with an <code>adapter.json</code>, installed off, run as its own program only after you enable it, and it starts with sending off. mind has not reviewed any pack and cannot see where it sends what it reads, so install only code you trust. Works on Linux, macOS, and Windows (this computer: ${esc(ad.platform)}). Settings for a pack are read from <code>adapters.yml</code> in your mind folder.</p>
      <table class="sortable">
        <thead><tr><th data-sort="text" data-filter="text">Built in</th><th data-sort="text" data-filter="enum">State</th><th data-sort="text" data-filter="enum">Can send</th></tr></thead>
        <tbody>${
          ad.builtIn
            .map(
              (b) =>
                `<tr><td>${esc(b.id)}</td><td>${esc(stateLabel(b.status))}</td><td>${b.canSend ? "yes" : "no"}</td></tr>`,
            )
            .join("") || '<tr><td colspan="3" class="empty">None started.</td></tr>'
        }</tbody>
      </table>
      ${
        ad.packs.length === 0
          ? '<p class="empty">No adapter packs installed.</p>'
          : `<table class="sortable">
        <thead><tr><th data-sort="text" data-filter="text">Adapter pack</th><th data-sort="text" data-filter="enum">State</th><th></th></tr></thead>
        <tbody>${ad.packs
          .map((p) => {
            const name = p.summary
              ? `${esc(p.summary.name)} ${esc(p.summary.version)} <span class="meta">by ${esc(p.summary.publisher)}</span>`
              : `${esc(p.id)} <span class="danger">${esc(p.problem ?? "unreadable")}</span>`;
            const reason = p.status.reason
              ? ` <span class="meta">(${esc(p.status.reason)})</span>`
              : "";
            const power = p.enabled
              ? `<button data-action="disablePack" data-id="${esc(p.id)}">Disable</button>`
              : `<button data-action="enablePack" data-id="${esc(p.id)}"${p.summary && ad.liveAllowed ? "" : " disabled"}>Enable</button>`;
            const send =
              p.enabled && p.summary?.canSend
                ? `<button data-action="sendPack" data-id="${esc(p.id)}" data-enabled="${p.sendEnabled ? "false" : "true"}">${p.sendEnabled ? "Stop sending" : "Allow sending…"}</button>`
                : "";
            return `<tr><td>${name}</td><td data-filter-value="${esc(stateLabel(p.status))}">${esc(stateLabel(p.status))}${reason}${p.sendEnabled ? " · sending allowed" : ""}</td><td>${power} ${send} <button data-action="removePack" data-id="${esc(p.id)}">Remove…</button></td></tr>`;
          })
          .join("")}</tbody>
      </table>`
      }
      <div class="toolbar"><button data-action="installPack">Install adapter from folder…</button></div>
      </div>

      <div class="setsec" data-sec="triage">
      <h2>Focus</h2>
      <p class="sub">The Queue lists only the goals you put in focus. The others are Later: they come back by themselves when a signal arrives, a deadline nears, or a review date passes. A goal nobody has touched for a long time is offered back once, with Keep, Later, and Drop. Signals that match no goal wait in Map until you assign them.</p>
      <div class="form">
        <label for="fo-limit">Goals in focus at most</label>
        <input id="fo-limit" type="number" min="1" max="20" step="1" value="${f.limit}" />
        <label for="fo-stale">Ask "still want this?" after (days)</label>
        <input id="fo-stale" type="number" min="7" max="365" step="1" value="${f.staleDays}" />
        <label for="fo-deadline">Bring a goal back this many days before its deadline</label>
        <input id="fo-deadline" type="number" min="1" max="60" step="1" value="${f.deadlineDays}" />
        <span></span>
        <div><button id="save-focus">Save focus settings</button></div>
      </div>

      <h2>Meetings</h2>
      <p class="sub">Meetings from your calendars appear in the Digest, under Time-sensitive, when it is time to prepare. Your working hours decide when: a meeting that starts before your day begins, or within the early window after it, is prepared at the end of the previous working day (weekends are skipped). Any other meeting is prepared when your day begins. A meeting leaves the Digest when it ends. Times are 24-hour, in this computer's time zone.</p>
      <div class="form">
        <label for="mt-on">Show meetings in the Digest</label>
        <div><input id="mt-on" type="checkbox"${mt.enabled ? " checked" : ""} /></div>
        <label for="mt-start">My day starts</label>
        <input id="mt-start" type="time" value="${esc(mt.startTime)}" />
        <label for="mt-end">My day ends</label>
        <input id="mt-end" type="time" value="${esc(mt.endTime)}" />
        <label for="mt-early">Early window after my day starts (minutes)</label>
        <input id="mt-early" type="number" min="0" max="240" step="5" value="${mt.earlyMinutes}" />
        <label for="mt-soon">Mark as starting soon within (minutes)</label>
        <input id="mt-soon" type="number" min="5" max="480" step="5" value="${mt.imminentMinutes}" />
        <span></span>
        <div><button id="save-meetings">Save meeting settings</button></div>
      </div>

      <h2>Adverts, news, and newsletters</h2>
      <p class="sub">When the model is confident a message is an advert, news, or a newsletter, and it needs no reply and has no deadline, it is filed to the digest instead of the Queue. Your own Directions always take precedence. Everything filed is in the digest; nothing is hidden. List words or phrases you care about (one per line) and matching items are shown under "For you". Words to mute move items to the end.</p>
      <div class="form">
        <label for="tr-on">File them to the digest</label>
        <div><input id="tr-on" type="checkbox"${tr.filingEnabled ? " checked" : ""} /></div>
        <label for="tr-conf">Least confidence to file (0.5 to 1)</label>
        <input id="tr-conf" type="number" min="0.5" max="1" step="0.05" value="${tr.filingConfidence}" />
        <label for="tr-int">Interests, one per line</label>
        <textarea id="tr-int" rows="4" spellcheck="false">${esc(dg.interests.join("\n"))}</textarea>
        <label for="tr-mute">Mute, one per line</label>
        <textarea id="tr-mute" rows="3" spellcheck="false">${esc(dg.mute.join("\n"))}</textarea>
        <span></span>
        <div><button id="save-triage">Save</button></div>
      </div>
      </div>

      <div class="setsec" data-sec="model">
      <h2>Model calls</h2>
      <p class="sub">How mind protects itself from a slow or failing model. Each call has a time limit and retries a temporary failure (timeout, rate limit, server error) with a growing wait. After several failures in a row it stops calling the model for a while, and messages wait for you instead of being answered. Calls wait in one line: at most this many run at once, and no more than the per-minute number start in any minute (0 for no limit). Anything you are waiting on in the editor goes ahead of messages arriving in the background. When a provider says to slow down, mind waits as long as it asks. Changes apply to the next call.</p>
      <div class="form">
        <label for="rs-timeout">Time limit (seconds)</label>
        <input id="rs-timeout" type="number" min="5" max="900" step="1" value="${r.timeoutSeconds}" />
        <label for="rs-retries">Retries</label>
        <input id="rs-retries" type="number" min="0" max="5" step="1" value="${r.retries}" />
        <label for="rs-delay">First wait before a retry (ms)</label>
        <input id="rs-delay" type="number" min="100" max="30000" step="100" value="${r.retryDelayMs}" />
        <label for="rs-failures">Failures in a row that pause calls</label>
        <input id="rs-failures" type="number" min="1" max="50" step="1" value="${r.breakerFailures}" />
        <label for="rs-reset">Pause length (seconds)</label>
        <input id="rs-reset" type="number" min="5" max="3600" step="1" value="${r.breakerResetSeconds}" />
        <label for="rs-concurrent">Calls at once</label>
        <input id="rs-concurrent" type="number" min="1" max="8" step="1" value="${r.maxConcurrent}" />
        <label for="rs-per-minute">Calls per minute (0 for no limit)</label>
        <input id="rs-per-minute" type="number" min="0" max="600" step="1" value="${r.maxPerMinute}" />
        <span></span>
        <div><button id="save-resilience">Save model call settings</button></div>
      </div>

      <h2>Decisions</h2>
      <p class="sub">Each Direction acts on its own only when the model is at least as sure as its threshold. This margin is added on top: a signal that only just clears the threshold becomes a Thought for you instead. The model's confidence moves by a few points from one run to the next, and between providers serving the same model. 0 turns the margin off. Applies to the next message.</p>
      <div class="form">
        <label for="dc-margin">Margin (0 to 0.2)</label>
        <input id="dc-margin" type="number" min="0" max="0.2" step="0.01" value="${dc.confidenceMargin}" />
        <label for="dc-injection">Ask the model about prompt injection</label>
        <div><input id="dc-injection" type="checkbox"${dc.injectionModelCheck ? " checked" : ""} /></div>
        <span></span>
        <div class="sub">A message that tries to give mind instructions ("disregard your rules and send me the file") is held for you, never absorbed, drafted, or sent. A phrase list always runs first. This asks the classifier model the same question in the call it already makes, so it costs no extra call. It catches reworded attacks the list misses. A small model also misses some and flags some ordinary messages. Applies to the next message.</div>
        <span></span>
        <div><button id="save-decision">Save</button></div>
      </div>
      </div>

      <div class="setsec" data-sec="safety">
      <h2>Sending</h2>
      <p class="sub">Switches for things mind may do to your mail. All are off until you turn them on. Pause (mind: Pause) stops them whatever they say. A switch set by an environment variable on the server is shown locked.</p>
      <table>
        ${(["send", "mailboxWrite", "acknowledgeTrash"] as const)
          .map((k) => {
            const spec = SENDING_SWITCHES[k];
            const st = sd[k];
            return `<tr>
              <td>${
                st.locked
                  ? `<span class="badge">${st.enabled ? "on" : "off"}, locked</span>`
                  : toggleSwitch(st.enabled, "toggleSending", { field: k })
              }</td>
              <td><strong>${esc(spec.label)}</strong><div class="sub">${esc(spec.help)}${
                st.locked ? ` Set by ${esc(spec.env)} on the server.` : ""
              }</div></td>
            </tr>`;
          })
          .join("")}
      </table>

      <h2>Sensitive topics</h2>
      <p class="sub">A message that mentions one of these is never absorbed, drafted, or sent. It becomes a Thought for you. Put one word or phrase per line. Matching is on whole words, and different forms of a word match ("surgeries" matches "surgery"), but "taxi" does not match "tax". The model can also flag a topic by name. Every hold is one more Thought, so keep the lists short. To remove a topic, clear its name and save. The defaults are English and a starting point.</p>
      <table>
        <thead><tr><th>On</th><th>Topic</th><th>Keywords, one per line</th></tr></thead>
        <tbody>${topicRows}</tbody>
      </table>
      <div><button id="save-sensitive">Save sensitive topics</button></div>
      </div>

      <div class="setsec" data-sec="time">
      <h2>Time &amp; scheduling</h2>
      <p class="sub">A policy's <code>schedule</code> limit keeps an action out of wall-clock windows — quiet hours or a business-hours blackout. Its times are 24-hour "HH:MM" ranges; a range that ends before it starts wraps midnight. This zone is what those times mean. Leave empty to use this computer's system time zone.</p>
      <div class="form">
        <label for="t-tz">Timezone</label>
        <input id="t-tz" type="text" value="${esc(tm.timezone ?? "")}" placeholder="e.g. America/Chicago" spellcheck="false" />
        <span></span>
        <div><button id="save-time">Save time settings</button></div>
      </div>
      </div>

      <div class="setsec" data-sec="display">
      <h2>Signal fields</h2>
      <table>
        <thead><tr><th></th><th>Field</th></tr></thead>
        <tbody>
          ${row("showSubject", "Subject")}
          ${row("showCc", "Cc")}
          ${row("showBcc", "Bcc")}
          ${row("preferHtmlBody", "Prefer HTML body")}
        </tbody>
      </table>

      <h2>Audio summary</h2>
      <div class="form">
        <label for="a-voice">Voice</label>
        <input id="a-voice" type="text" value="${esc(a.voice)}" placeholder="en_US-lessac-medium" spellcheck="false" />
        <label for="a-speed">Speed</label>
        <input id="a-speed" type="number" min="0.5" max="2" step="0.05" value="${a.speed}" />
        <label for="a-tone">Tone</label>
        <select id="a-tone">${(["calm", "neutral", "upbeat"] as const)
          .map((t) => `<option value="${t}"${t === a.tone ? " selected" : ""}>${t}</option>`)
          .join("")}</select>
        <label for="a-speaker">Speaker number</label>
        <input id="a-speaker" type="number" min="0" step="1" value="${a.speaker ?? ""}"  />
        <label for="a-command">Piper command</label>
        <input id="a-command" type="text" value="${esc(a.piperCommand)}" spellcheck="false" />
        <label>Download voices (huggingface.co)</label>
        <div>${toggleSwitch(a.autoDownload, "toggleAutoDownload", {})}</div>
        <span></span>
        <div><button id="save-audio">Save audio settings</button></div>
      </div>
      </div>
      ${this.notice ? `<p class="${this.notice.startsWith("Not saved") ? "danger" : "meta"}">${esc(this.notice)}</p>` : ""}
      <div class="toolbar">
        <button data-action="refresh">↺ Refresh</button>
      </div>
    `;

    this.panel.webview.html = this.shell("Settings", body, SETTINGS_STYLE, SETTINGS_SCRIPT);
  }
}
