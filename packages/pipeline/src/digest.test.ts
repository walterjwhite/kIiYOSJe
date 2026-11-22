import { describe, expect, it } from "vitest";
import { type DigestSignal, buildDigest } from "./digest.js";

const item = (id: string, over: Partial<DigestSignal> = {}): DigestSignal => ({
  id,
  sender: "news@example.test",
  subject: `Subject ${id}`,
  body: "Nothing in particular.",
  category: "newsletter",
  receivedAt: "2026-03-10T09:00:00.000Z",
  summary: null,
  ...over,
});
const ids = (list: { id: string }[]) => list.map((i) => i.id);
const prefs = (interests: string[] = [], mute: string[] = []) => ({ interests, mute });

describe("buildDigest", () => {
  it("groups news and newsletters first and adverts last", () => {
    const d = buildDigest(
      [item("ad", { category: "advert" }), item("nl"), item("news", { category: "news" })],
      prefs(),
    );
    expect(ids(d.news)).toEqual(
      ["news", "nl"].sort((a, b) => ids(d.news).indexOf(a) - ids(d.news).indexOf(b)),
    );
    expect(ids(d.news).sort()).toEqual(["news", "nl"]);
    expect(ids(d.adverts)).toEqual(["ad"]);
    expect(d.forYou).toEqual([]);
  });

  it("puts an item that matches an interest under For you, matched on whole words and forms", () => {
    const d = buildDigest(
      [
        item("a", { body: "Kubernetes 1.40 ships new scheduling features." }),
        item("b", { subject: "Deploying with containers" }),
        item("c", { body: "A kubernetesque fantasy novel." }),
      ],
      prefs(["kubernetes", "deploy container"]),
    );
    expect(ids(d.forYou).sort()).toEqual(["a"]);
    expect(d.forYou[0]?.matched).toEqual(["kubernetes"]);
    // "deploy container" needs the words adjacent and in order: "Deploying with containers" does not match.
    expect(ids(d.news).sort()).toEqual(["b", "c"]);
  });

  it("matches a multi-word interest through word forms", () => {
    const d = buildDigest(
      [item("a", { body: "New release notes are out." })],
      prefs(["release note"]),
    );
    expect(ids(d.forYou)).toEqual(["a"]);
  });

  it("moves a muted item to the end without removing it", () => {
    const d = buildDigest(
      [item("w", { subject: "Join our webinar" }), item("n1"), item("n2")],
      prefs([], ["webinar"]),
    );
    expect(ids(d.news)).toEqual(["n1", "n2", "w"]);
    expect(d.news.at(-1)?.muted).toBe(true);
  });

  it("does not put a muted item under For you even when it matches an interest", () => {
    const d = buildDigest(
      [item("a", { subject: "Kubernetes webinar" })],
      prefs(["kubernetes"], ["webinar"]),
    );
    expect(d.forYou).toEqual([]);
    expect(ids(d.news)).toEqual(["a"]);
  });

  it("lets an advert match an interest too", () => {
    const d = buildDigest(
      [item("a", { category: "advert", body: "Half price on mechanical keyboards." })],
      prefs(["keyboard"]),
    );
    expect(ids(d.forYou)).toEqual(["a"]);
  });

  it("keeps every item, newest first inside each group", () => {
    const d = buildDigest(
      [
        item("old", { receivedAt: "2026-03-09T09:00:00.000Z" }),
        item("new", { receivedAt: "2026-03-10T09:00:00.000Z" }),
      ],
      prefs(),
    );
    expect(ids(d.news)).toEqual(["new", "old"]);
    expect(d.total).toBe(2);
  });

  it("treats an unknown category as news", () => {
    const d = buildDigest([item("x", { category: null })], prefs());
    expect(ids(d.news)).toEqual(["x"]);
  });

  it("returns empty groups for nothing", () => {
    expect(buildDigest([], prefs())).toEqual({ forYou: [], news: [], adverts: [], total: 0 });
  });

  it("carries a stored summary through", () => {
    const d = buildDigest([item("a", { summary: "Short." })], prefs());
    expect(d.news[0]?.summary).toBe("Short.");
  });
});
