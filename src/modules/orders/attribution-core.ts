export type AttributionSession = {
  id: number;
  studioId: string;
  hostId: string;
  status: 'running' | 'awaiting_viewers' | 'done';
  startMs: number;
  endMs: number | null;
  backups: Array<{
    id: number;
    hostId: string;
    status: 'running' | 'awaiting_viewers' | 'done';
    startMs: number;
    endMs: number | null;
  }>;
};

export type AttributionResult =
  | { kind: 'attributed'; sessionId: number; hostId: string }
  | { kind: 'pending'; reason: 'SESSION_NOT_DONE' }
  | { kind: 'unattributed'; reason: 'CONTENT_NOT_LIVE' | 'NO_SESSION' | 'AMBIGUOUS' };

/** Interval rule: [start, end). A backup covering the order time takes the performer role. */
export function resolveAttribution(orderTimeMs: number, isLiveContent: boolean, sessions: AttributionSession[]): AttributionResult {
  if (!isLiveContent) return { kind: 'unattributed', reason: 'CONTENT_NOT_LIVE' };
  const candidates = sessions.filter(
    (s) => s.startMs <= orderTimeMs && (s.endMs === null ? s.status !== 'done' : orderTimeMs < s.endMs),
  );
  if (candidates.length === 0) return { kind: 'unattributed', reason: 'NO_SESSION' };
  if (candidates.length > 1) return { kind: 'unattributed', reason: 'AMBIGUOUS' };
  const main = candidates[0];
  if (main.status !== 'done') return { kind: 'pending', reason: 'SESSION_NOT_DONE' };

  const coveringBackups = main.backups.filter(
    (b) => b.startMs <= orderTimeMs && (b.endMs === null ? b.status === 'running' : orderTimeMs < b.endMs),
  );
  if (coveringBackups.length > 1) return { kind: 'unattributed', reason: 'AMBIGUOUS' };
  const performer = coveringBackups.length === 1 ? coveringBackups[0].hostId : main.hostId;
  return { kind: 'attributed', sessionId: main.id, hostId: performer };
}
