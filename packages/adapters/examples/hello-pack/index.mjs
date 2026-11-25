// An example adapter pack. It uses made-up data and never touches the network.
// It shows the whole protocol: read a `start` line, say `ready`, send a `signal`,
// and exit on `stop`. See PACKS.md for the rules.
import { createInterface } from "node:readline";

const send = (message) => process.stdout.write(`${JSON.stringify(message)}\n`);

const lines = createInterface({ input: process.stdin });
lines.on("line", (line) => {
  const message = JSON.parse(line);
  if (message.type === "stop") process.exit(0);
  if (message.type !== "start") return;

  send({ type: "ready" });
  send({
    type: "signal",
    signal: {
      externalId: "hello-1",
      threadId: "hello-thread",
      sender: "Pat Example",
      recipients: [],
      kind: "ticket",
      subject: "HELLO-1: Make the export better",
      body: "Reason: assigned to you\n\nThe requirements are vague. Please clarify.",
      receivedAt: new Date().toISOString(),
      urgencyHint: null,
    },
  });
});
lines.on("close", () => process.exit(0));
