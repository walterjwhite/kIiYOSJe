# Demo learnings

This folder is the demo's learnings directory (`MIND_LEARNINGS_DIR` when
`npm run demo:serve` or `mind demo` runs). It is intentionally empty: the
demo must not read the operator's real `learnings/`, or those notes would be
injected into demo prompts. `seedDemo` points `MIND_LEARNINGS_DIR` here unless
it is already set. Like `../README.md`, this file is not loaded as a learning.
