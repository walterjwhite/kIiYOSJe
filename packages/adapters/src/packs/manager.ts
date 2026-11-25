/**
 * Installing, enabling, and removing adapter packs (spec: .kiro/specs/adapter-packs).
 *
 * Three separate steps, each its own call: install copies a folder and runs nothing;
 * enable lists the pack in `adapters.json`, registers it, and starts it with sends off;
 * the send switch lets the pack's `send` be called (behind every other send gate).
 * Nothing here downloads anything, runs a build, or touches the operator's credentials.
 */

import type { AdapterStatus, NewSignal, PackManifest } from "@mind/core";
import {
  adaptersFile,
  BUILT_IN_ADAPTER_IDS,
  loadCredentials,
  logger,
  PACK_ID,
  packDir,
  packsDir,
  writeAdaptersFile,
} from "@mind/core";
import type { AdapterRegistry } from "@mind/pipeline";
import { mkdir, readdir, realpath, rm } from "node:fs/promises";
import { PackAdapter } from "./adapter.js";
import { copyFolder, PackError, readManifest, scanFolder } from "./files.js";
import { platformProblem, type Platform } from "./platform.js";

export interface PackManagerDeps {
  readonly registry: AdapterRegistry;
  /** Where signals go: the ingest pipeline. */
  readonly sink: (signal: NewSignal) => void;
  /** Writes an `events` row with ids and counts only. */
  readonly record: (kind: string, payload: Record<string, unknown>) => void;
  readonly platform?: Platform;
  readonly execPath?: string;
  readonly sourceEnv?: NodeJS.ProcessEnv;
  /** Test hooks, passed to each pack. */
  readonly packOptions?: Partial<ConstructorParameters<typeof PackAdapter>[2]>;
}

/** What the operator sees about a pack before installing it. */
export interface PackSummary {
  readonly id: string;
  readonly name: string;
  readonly version: string;
  readonly publisher: string;
  readonly license: string;
  readonly reads: string;
  readonly canSend: boolean;
  readonly hosts: readonly string[];
  readonly credentialsSection: string | null;
  readonly credentialKeys: readonly string[];
}

export interface Inspection {
  readonly summary: PackSummary;
  /** Reasons it cannot be installed here. Empty when it can. */
  readonly problems: string[];
  readonly files: number;
  readonly bytes: number;
}

export interface PackInfo {
  readonly id: string;
  /** Null when the folder has no usable manifest. */
  readonly summary: PackSummary | null;
  readonly problem?: string;
  readonly enabled: boolean;
  readonly sendEnabled: boolean;
  readonly status: AdapterStatus;
}

const summarize = (m: PackManifest): PackSummary => ({
  id: m.id,
  name: m.name,
  version: m.version,
  publisher: m.publisher,
  license: m.license,
  reads: m.reads,
  canSend: m.canSend,
  hosts: m.hosts,
  credentialsSection: m.credentials?.section ?? null,
  credentialKeys: m.credentials?.keys ?? [],
});

export class PackManager {
  private readonly running = new Map<string, PackAdapter>();
  private readonly platform: Platform;

  constructor(private readonly d: PackManagerDeps) {
    this.platform = d.platform ?? process.platform;
  }

  /** Checks a folder without copying it: the manifest, the files, and whether it can run here. */
  async inspect(src: string): Promise<Inspection> {
    const manifest = await readManifest(src);
    const problems: string[] = [];
    if (BUILT_IN_ADAPTER_IDS.includes(manifest.id) || this.d.registry.get(manifest.id)) {
      if (!this.running.has(manifest.id)) problems.push(`the id ${manifest.id} is already taken`);
    }
    if ((await this.installedIds()).includes(manifest.id)) {
      problems.push(`${manifest.id} is already installed`);
    }
    const platformIssue = platformProblem(manifest, this.platform);
    if (platformIssue) problems.push(platformIssue);
    let files = 0;
    let bytes = 0;
    try {
      const scan = await scanFolder(src);
      files = scan.files.length;
      bytes = scan.bytes;
    } catch (err) {
      problems.push(err instanceof Error ? err.message : String(err));
    }
    return { summary: summarize(manifest), problems, files, bytes };
  }

  /** Copies a pack into the config directory. It stays off until enabled. */
  async install(src: string): Promise<PackSummary> {
    const found = await this.inspect(src);
    if (found.problems.length > 0) throw new PackError(found.problems.join("; "));
    const manifest = await readManifest(src);
    const scan = await scanFolder(src);
    const dest = packDir(manifest.id);
    await mkdir(packsDir(), { recursive: true, mode: 0o700 });
    // The destination is built from the validated id, so it cannot leave the packs folder.
    if (!PACK_ID.test(manifest.id)) throw new PackError("bad id");
    await copyFolder(await realpath(src), dest, scan);
    this.d.record("adapter.pack_installed", {
      adapter: manifest.id,
      version: manifest.version,
      files: scan.files.length,
    });
    return summarize(manifest);
  }

  async remove(id: string): Promise<void> {
    this.requireId(id);
    await this.disable(id);
    await rm(packDir(id), { recursive: true, force: true });
    const file = adaptersFile();
    const { [id]: _gone, ...settings } = file.settings;
    writeAdaptersFile({
      enabled: file.enabled.filter((x) => x !== id),
      sendEnabled: file.sendEnabled.filter((x) => x !== id),
      settings,
    });
    this.d.record("adapter.pack_removed", { adapter: id });
  }

  /** Lists the enabled packs in `adapters.json` and starts them. Errors never stop the server. */
  async startEnabled(): Promise<void> {
    for (const id of adaptersFile().enabled) {
      try {
        await this.launch(id);
      } catch (err) {
        logger.warn(
          { adapter: id, err: String(err).slice(0, 200) },
          "adapter pack: could not start",
        );
        this.d.record("adapter.pack_failed_to_load", { adapter: id });
      }
    }
  }

  async enable(id: string): Promise<void> {
    this.requireId(id);
    const manifest = await readManifest(packDir(id));
    const problem = platformProblem(manifest, this.platform);
    if (problem) throw new PackError(problem);
    const file = adaptersFile();
    if (!file.enabled.includes(id)) writeAdaptersFile({ ...file, enabled: [...file.enabled, id] });
    await this.launch(id);
    this.d.record("adapter.pack_enabled", { adapter: id, version: manifest.version });
  }

  async disable(id: string): Promise<void> {
    this.requireId(id);
    const file = adaptersFile();
    writeAdaptersFile({
      ...file,
      enabled: file.enabled.filter((x) => x !== id),
      // Turning a pack off turns its send switch off too.
      sendEnabled: file.sendEnabled.filter((x) => x !== id),
    });
    const running = this.running.get(id);
    if (running) {
      await running.stop();
      this.d.registry.unregister(id);
      this.running.delete(id);
      this.d.record("adapter.pack_disabled", { adapter: id });
    }
  }

  /** Switches a pack's send on or off. On needs the manifest to say the pack can send. */
  async setSend(id: string, on: boolean): Promise<void> {
    this.requireId(id);
    const manifest = await readManifest(packDir(id));
    if (on && !manifest.canSend) throw new PackError("this pack does not declare that it can send");
    const file = adaptersFile();
    if (on && !file.enabled.includes(id)) throw new PackError("enable the pack first");
    const rest = file.sendEnabled.filter((x) => x !== id);
    writeAdaptersFile({ ...file, sendEnabled: on ? [...rest, id] : rest });
    this.running.get(id)?.setSendEnabled(on);
    this.d.record("adapter.pack_send_switch", { adapter: id, enabled: on });
  }

  /** Every installed pack, with what is known about it. */
  async list(): Promise<PackInfo[]> {
    const file = adaptersFile();
    const out: PackInfo[] = [];
    for (const id of await this.installedIds()) {
      const enabled = file.enabled.includes(id);
      const running = this.running.get(id);
      try {
        const manifest = await readManifest(packDir(id));
        out.push({
          id,
          summary: summarize(manifest),
          enabled,
          sendEnabled: file.sendEnabled.includes(id),
          status: running?.describe() ?? {
            state: "disabled",
            version: manifest.version,
            publisher: manifest.publisher,
          },
        });
      } catch (err) {
        out.push({
          id,
          summary: null,
          problem: err instanceof Error ? err.message : String(err),
          enabled,
          sendEnabled: false,
          status: { state: "failing", reason: "the manifest cannot be read" },
        });
      }
    }
    return out;
  }

  /** Stops every running pack, for a clean server shutdown. */
  async stopAll(): Promise<void> {
    await Promise.all([...this.running.values()].map((p) => p.stop()));
    for (const id of this.running.keys()) this.d.registry.unregister(id);
    this.running.clear();
  }

  private requireId(id: string): void {
    if (!PACK_ID.test(id)) throw new PackError("not a pack id");
  }

  private async installedIds(): Promise<string[]> {
    try {
      const names = await readdir(packsDir());
      return names.filter((n) => PACK_ID.test(n)).sort();
    } catch {
      return [];
    }
  }

  private async launch(id: string): Promise<void> {
    if (this.running.has(id)) return;
    const manifest = await readManifest(packDir(id));
    if (manifest.id !== id) throw new PackError("the manifest id does not match its folder");
    const file = adaptersFile();
    const adapter = new PackAdapter(manifest, packDir(id), {
      credentials: () => credentialsFor(manifest),
      settings: () => adaptersFile().settings[id] ?? {},
      record: this.d.record,
      ...(this.d.platform ? { platform: this.d.platform } : {}),
      ...(this.d.execPath ? { execPath: this.d.execPath } : {}),
      ...(this.d.sourceEnv ? { sourceEnv: this.d.sourceEnv } : {}),
      ...this.d.packOptions,
    });
    adapter.setSendEnabled(file.sendEnabled.includes(id));
    this.running.set(id, adapter);
    this.d.registry.register(adapter);
    await adapter.start(this.d.sink);
  }
}

/** The values for a manifest's credential keys, or null when one is missing. */
function credentialsFor(manifest: PackManifest): Record<string, string> | null {
  const wanted = manifest.credentials;
  if (!wanted) return {};
  const section = loadCredentials()[wanted.section];
  const out: Record<string, string> = {};
  for (const key of wanted.keys) {
    const value = section?.[key];
    if (typeof value !== "string" || value === "") return null;
    out[key] = value;
  }
  return out;
}
