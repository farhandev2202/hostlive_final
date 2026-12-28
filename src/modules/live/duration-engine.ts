export type Interval = { startMs: number; endMs: number };
export type BackupSpan = Interval & { id?: number; hostId: string; hostName?: string };

export type DurationBreakdown = {
  grossMs: number;
  effectiveMainMs: number;
  backupCoveredMs: number;
  backups: Array<{ id?: number; hostId: string; hostName?: string; grossMs: number; overlapMs: number }>;
  byHost: Array<{ hostId: string; hostName?: string; mainMs: number; backupMs: number; totalMs: number }>;
};

export function intervalsOverlap(a: Interval, b: Interval): boolean {
  return a.startMs < b.endMs && b.startMs < a.endMs;
}

/** Merge overlapping intervals so backup coverage is never subtracted twice. */
export function mergeIntervals(intervals: Interval[]): Interval[] {
  const sorted = intervals.filter((i) => i.endMs > i.startMs).sort((a, b) => a.startMs - b.startMs);
  const merged: Interval[] = [];
  for (const cur of sorted) {
    const last = merged[merged.length - 1];
    if (last && cur.startMs <= last.endMs) {
      last.endMs = Math.max(last.endMs, cur.endMs);
    } else {
      merged.push({ ...cur });
    }
  }
  return merged;
}

export function intersectionMs(a: Interval, b: Interval): number {
  return Math.max(0, Math.min(a.endMs, b.endMs) - Math.max(a.startMs, b.startMs));
}

/**
 * Effective main duration = gross main duration minus completed backup intersection (union), min 0.
 * Backup hosts are credited only the part of their backup that lies inside the main session.
 */
export function computeDurations(
  main: Interval & { hostId: string; hostName?: string },
  backups: BackupSpan[],
): DurationBreakdown {
  const grossMs = Math.max(0, main.endMs - main.startMs);
  const clipped = backups
    .map((b) => ({ ...b, grossMs: Math.max(0, b.endMs - b.startMs), overlapMs: intersectionMs(main, b) }))
    .filter((b) => b.grossMs > 0 || b.overlapMs > 0);

  const covered = mergeIntervals(
    clipped.filter((b) => b.overlapMs > 0).map((b) => ({ startMs: Math.max(b.startMs, main.startMs), endMs: Math.min(b.endMs, main.endMs) })),
  );
  const backupCoveredMs = covered.reduce((sum, i) => sum + (i.endMs - i.startMs), 0);
  const effectiveMainMs = Math.max(0, grossMs - backupCoveredMs);

  const byHost = new Map<string, { hostId: string; hostName?: string; mainMs: number; backupMs: number }>();
  byHost.set(main.hostId, { hostId: main.hostId, mainMs: effectiveMainMs, backupMs: 0, hostName: main.hostName });
  for (const b of clipped) {
    if (b.overlapMs <= 0) continue;
    const entry = byHost.get(b.hostId) ?? { hostId: b.hostId, hostName: b.hostName, mainMs: 0, backupMs: 0 };
    entry.backupMs += b.overlapMs;
    if (b.hostName) entry.hostName = b.hostName;
    byHost.set(b.hostId, entry);
  }

  return {
    grossMs,
    effectiveMainMs,
    backupCoveredMs,
    backups: clipped.map((b) => ({ id: b.id, hostId: b.hostId, hostName: b.hostName, grossMs: b.grossMs, overlapMs: b.overlapMs })),
    byHost: [...byHost.values()].map((h) => ({ ...h, totalMs: h.mainMs + h.backupMs })),
  };
}

/** Which host actually performed at a moment: a running/completed backup covering the moment, else the main host. */
export function pickPerformerAt(
  ts: number,
  main: { hostId: string },
  backups: Array<{ hostId: string; startMs: number; endMs: number | null; status?: string }>,
): string | null {
  const covering = backups.filter(
    (b) => b.startMs <= ts && (b.endMs === null ? b.status === 'running' : ts < b.endMs) && (b.status === undefined || b.status === 'running' || b.status === 'done'),
  );
  if (covering.length > 1) return null;
  if (covering.length === 1) return covering[0].hostId;
  return main.hostId;
}
