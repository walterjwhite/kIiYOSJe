// A fake adapter pack for tests. Synthetic data only; it never touches the network.
// Its behaviour is chosen by `settings.mode` in the start message.
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";

const out = (message) => process.stdout.write(`${JSON.stringify(message)}\n`);
const signal = (n, extra = {}) => ({
  type: "signal",
  signal: {
    externalId: `fake-${n}`,
    threadId: "fake-thread",
    sender: "person@example.test",
    recipients: ["me@example.test"],
    kind: "ticket",
    subject: `Fake ticket ${n}`,
    body: "Please clarify the requirements.",
    receivedAt: "2026-02-01T00:00:00.000Z",
    urgencyHint: null,
    ...extra,
  },
});

const rl = createInterface({ input: process.stdin });
rl.on("line", (line) => {
  const msg = JSON.parse(line);
  if (msg.type === "stop") process.exit(0);
  if (msg.type === "send") {
    const mode = globalThis.__mode;
    if (mode === "no-reply") return;
    if (mode === "send-error")
      return out({ type: "error", id: msg.id, reason: "refused by the fake service" });
    return out({ type: "sent", id: msg.id, externalId: `out-${msg.id}` });
  }
  if (msg.type !== "start") return;
  const mode = msg.settings?.mode ?? "normal";
  globalThis.__mode = mode;
  if (mode === "silent") return;
  if (mode === "crash") process.exit(3);
  out({ type: "ready" });
  if (mode === "normal") {
    // Extra fields a pack should not be able to set are sent on purpose.
    out(signal(1, { adapter: "gmail", account: "someone-else", autonomy: "send" }));
  } else if (mode === "flood") {
    for (let i = 0; i < 50; i += 1) out(signal(i));
  } else if (mode === "garbage") {
    for (let i = 0; i < 60; i += 1) process.stdout.write("this is not json\n");
  } else if (mode === "oversize") {
    process.stdout.write(`${"x".repeat(1_100_000)}\n`);
    out(signal(1));
  } else if (mode === "env") {
    out(signal(1, { body: JSON.stringify(Object.keys(process.env).sort()) }));
  } else if (mode === "unrequested-sent") {
    out({ type: "sent", id: "zzz", externalId: "never-asked" });
    out(signal(1));
  } else if (mode === "crlf") {
    process.stdout.write(`${JSON.stringify(signal(1))}\r\n`);
  } else if (mode === "child") {
    // A grandchild that outlives a polite stop, to test that the whole tree is ended.
    const grand = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], {
      stdio: "ignore",
    });
    out(signal(1, { body: String(grand.pid) }));
  } else if (mode === "state") {
    out({ type: "state", state: "failing", reason: "the fake service is down" });
  }
});
rl.on("close", () => process.exit(0));
