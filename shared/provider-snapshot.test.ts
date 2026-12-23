import { describe, expect, it } from "vitest";
import { providerSnapshotEntries } from "./provider-snapshot";

describe("providerSnapshotEntries", () => {
  it("prefers populated full entries", () => {
    const entries = [{ provider: "codex" }];
    expect(providerSnapshotEntries({ entries, compactSnapshot: { entries: [{ provider: "other" }] } })).toEqual(entries);
  });

  it("falls back to compactSnapshot.entries when wire mode leaves entries empty", () => {
    const compactEntries = [{ provider: "opencode", status: "ready", enabled: true }];
    expect(providerSnapshotEntries({ entries: [], compactSnapshot: { entries: compactEntries } })).toEqual(compactEntries);
  });

  it("falls back to compactSnapshot.entries when entries are absent", () => {
    const compactEntries = [{ provider: "antigravity" }];
    expect(providerSnapshotEntries({ compactSnapshot: { entries: compactEntries } })).toEqual(compactEntries);
  });

  it("returns an empty list for missing snapshots", () => {
    expect(providerSnapshotEntries(undefined)).toEqual([]);
    expect(providerSnapshotEntries(null)).toEqual([]);
    expect(providerSnapshotEntries({})).toEqual([]);
  });
});
