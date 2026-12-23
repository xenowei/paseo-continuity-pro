/**
 * Paseo 0.22.3's plugin runtime requests provider snapshots in "wire" mode, where the
 * decoded `entries` array can be empty and the real data lives in `compactSnapshot`.
 * Older hosts return full entries directly. Accept both shapes.
 */
interface SnapshotWithEntries {
  entries?: readonly unknown[] | null;
  compactSnapshot?: { entries?: readonly unknown[] } | null;
}

export function providerSnapshotEntries<T>(snapshot: SnapshotWithEntries | null | undefined): readonly T[] {
  if (!snapshot) return [];
  if (Array.isArray(snapshot.entries) && snapshot.entries.length > 0) return snapshot.entries as readonly T[];
  const compactEntries = snapshot.compactSnapshot?.entries;
  if (Array.isArray(compactEntries) && compactEntries.length > 0) return compactEntries as readonly T[];
  return Array.isArray(snapshot.entries) ? (snapshot.entries as readonly T[]) : [];
}
