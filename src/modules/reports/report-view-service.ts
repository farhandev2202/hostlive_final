import type { PoolConnection } from 'mysql2/promise';
import { dbQuery, getPool } from '@/lib/db';
import { computeDurations } from '@/modules/live/duration-engine';
import { monthRange } from '@/modules/reports/report-service';
import { DAY_MS, splitByWibDay, wibToEpoch } from '@/lib/time';

type AnyRow = Record<string, any>;
type Conn = PoolConnection | ReturnType<typeof getPool>;

const HOUR_MS = 3_600_000;
const WIB_SHIFT_MS = 7 * HOUR_MS;

export type ReportHostRow = {
  hostId: string;
  hostName: string;
  initials: string;
  role: string;
  sessionsDone: number;
  perSessionSessions: number;
  fulltimeSessions: number;
  mainMs: number;
  backupMs: number;
  totalMs: number;
  viewers: number;
  closing: number;
  gmv: number;
  gmvPerHour: number | null;
  grossGmv: number;
  cancellations: number;
  tmsGmv: number;
  targetGmv: number | null;
  achievementPct: number | null;
};

export type ReportStudioRow = {
  studioId: string;
  studioName: string;
  sessions: number;
  sessionsDone: number;
  durMs: number;
  viewers: number;
  closing: number;
  gmv: number;
  gmvPerHour: number | null;
  peakHour: number | null;
  bestHostId: string | null;
  bestHostName: string | null;
};

export type DayHostRow = {
  hostId: string;
  hostName: string;
  mainMs: number;
  backupMs: number;
  totalMs: number;
  sessions: number;
  viewers: number;
  closing: number;
  gmv: number;
};

export type ReportDailyRow = {
  date: string;
  activeHosts: number;
  sessions: number;
  durationMs: number;
  viewers: number;
  closing: number;
  gmv: number;
  hosts: DayHostRow[];
};

export type ReportStudioDailyRow = { date: string; studioId: string; studioName: string; gmv: number; closing: number };
export type ReportHeatCell = { studioId: string; studioName: string; weekday: number; hour: number; gmv: number; closing: number };
export type ReportProductRow = { productId: string; productName: string; shopName: string; closing: number; unitsSold: number; refund: number; gmv: number };
export type ReportShopRow = { shopName: string; products: number; closing: number; refund: number; gmv: number };
export type ReportHostProductRow = {
  hostId: string;
  hostName: string;
  productId: string;
  productName: string;
  shopName: string;
  closing: number;
  unitsSold: number;
  refund: number;
  gmv: number;
};

export type ReportView = {
  month: string;
  studioId: string | null;
  hostId: string | null;
  generatedAt: number;
  indicators: { totalGmv: number; totalClosing: number; durationMs: number; gmvPerHour: number | null };
  final: { status: 'draft' | 'final'; finalizedAt: number | null; finalizedBy: string | null; reopenedAt: number | null; reopenReason: string | null };
  completeness: {
    unlinkedOrders: number;
    unlinkedGmv: number;
    unverifiedSessions: number;
    openSessions: number;
    runningSessions: number;
    awaitingViewers: number;
  };
  finalBlockers: string[];
  canFinalize: boolean;
  hosts: ReportHostRow[];
  studios: ReportStudioRow[];
  daily: ReportDailyRow[];
  studioDaily: ReportStudioDailyRow[];
  heatmap: ReportHeatCell[];
  products: ReportProductRow[];
  shops: ReportShopRow[];
  hostProducts: ReportHostProductRow[];
};

function dateList(startDate: string, endDateExclusive: string): string[] {
  const out: string[] = [];
  const [y, m, d] = startDate.split('-').map(Number);
  let cur = Date.UTC(y, m - 1, d);
  const [ey, em, ed] = endDateExclusive.split('-').map(Number);
  const end = Date.UTC(ey, em - 1, ed);
  while (cur < end) {
    out.push(new Date(cur).toISOString().slice(0, 10));
    cur += DAY_MS;
  }
  return out;
}

function pctChange(value: number, target: number | null): number | null {
  if (target === null || target <= 0) return null;
  return Math.round((value / target) * 1000) / 10;
}

export async function buildReportView(
  conn: Conn,
  month: string,
  studioId: string | null,
  hostId: string | null,
  now: number,
): Promise<ReportView> {
  const range = monthRange(month);
  const studioFilterSql = studioId ? ' AND o.studio_id = ?' : '';
  const orderParams: unknown[] = studioId ? [range.startMs, range.endMs, studioId] : [range.startMs, range.endMs];

  const studios = await dbQuery<AnyRow>(conn, 'SELECT id, name FROM studios ORDER BY sort_order, name');
  const studioName = (id: string | null) => studios.find((s) => s.id === id)?.name ?? '—';
  const users = await dbQuery<AnyRow>(conn, 'SELECT id, name, initials, role FROM users');
  const userName = (id: string) => users.find((u) => u.id === id)?.name ?? id;

  // ---- completeness & finalization status (whole month, independent of tab filters) ----
  const [unlinkedRows, openRows, unverifiedRows, unfinishedBackupRows, conflictRows, reportRows, targets] = await Promise.all([
    dbQuery<AnyRow>(
      conn,
      `SELECT COUNT(DISTINCT order_id) AS cnt, COALESCE(SUM(gmv), 0) AS gmv FROM orders
        WHERE content_type = 'LIVE' AND status_class <> 'tms' AND session_id IS NULL AND order_time_ms >= ? AND order_time_ms < ?`,
      [range.startMs, range.endMs],
    ),
    dbQuery<AnyRow>(
      conn,
      `SELECT status, COUNT(*) AS cnt FROM live_sessions
        WHERE type <> 'backup' AND status IN ('running','awaiting_viewers')
          AND actual_start_ms < ? AND (actual_end_ms IS NULL OR actual_end_ms > ?)
        GROUP BY status`,
      [range.endMs, range.startMs],
    ),
    dbQuery<AnyRow>(
      conn,
      `SELECT COUNT(*) AS cnt FROM live_sessions
        WHERE type <> 'backup' AND status = 'done' AND verified = 0
          AND actual_start_ms < ? AND (actual_end_ms IS NULL OR actual_end_ms > ?)`,
      [range.endMs, range.startMs],
    ),
    dbQuery<AnyRow>(
      conn,
      `SELECT COUNT(*) AS cnt FROM live_sessions
        WHERE type = 'backup' AND status IN ('running','awaiting_viewers')
          AND actual_start_ms < ? AND (actual_end_ms IS NULL OR actual_end_ms > ?)`,
      [range.endMs, range.startMs],
    ),
    dbQuery<AnyRow>(
      conn,
      `SELECT COUNT(*) AS cnt FROM orders o JOIN live_sessions s ON s.id = o.session_id
        WHERE o.attribution_method = 'manual'
          AND (o.order_time_ms < s.actual_start_ms OR (s.actual_end_ms IS NOT NULL AND o.order_time_ms >= s.actual_end_ms) OR NOT (o.studio_id <=> s.studio_id))
          AND o.order_time_ms >= ? AND o.order_time_ms < ?`,
      [range.startMs, range.endMs],
    ),
    dbQuery<AnyRow>(conn, 'SELECT * FROM monthly_reports WHERE month = ? LIMIT 1', [month]),
    dbQuery<AnyRow>(conn, 'SELECT host_id AS hostId, target_gmv AS targetGmv FROM host_targets WHERE month = ?', [month]),
  ]);
  const unlinkedOrders = Number(unlinkedRows[0]?.cnt ?? 0);
  const unlinkedGmv = Number(unlinkedRows[0]?.gmv ?? 0);
  const runningSessions = Number(openRows.find((r) => r.status === 'running')?.cnt ?? 0);
  const awaitingViewers = Number(openRows.find((r) => r.status === 'awaiting_viewers')?.cnt ?? 0);
  const openSessions = runningSessions + awaitingViewers;
  const unverifiedSessions = Number(unverifiedRows[0]?.cnt ?? 0);
  const unfinishedBackups = Number(unfinishedBackupRows[0]?.cnt ?? 0);
  const manualConflicts = Number(conflictRows[0]?.cnt ?? 0);
  const finalBlockers: string[] = [];
  if (openSessions > 0) finalBlockers.push(`${openSessions} sesi belum selesai.`);
  if (unfinishedBackups > 0) finalBlockers.push(`${unfinishedBackups} sesi backup belum selesai.`);
  if (unverifiedSessions > 0) finalBlockers.push(`${unverifiedSessions} sesi selesai belum diverifikasi.`);
  if (unlinkedOrders > 0) finalBlockers.push(`${unlinkedOrders} pesanan LIVE belum terhubung (${unlinkedGmv}).`);
  if (manualConflicts > 0) finalBlockers.push(`${manualConflicts} penetapan manual di luar rentang sesi.`);
  const finalStatus = reportRows[0]?.status === 'final' ? 'final' : 'draft';
  const targetMap = new Map<string, number>(targets.map((t) => [t.hostId as string, Number(t.targetGmv)]));

  // ---- sessions, backups, durations ----
  const sessionRows = await dbQuery<AnyRow>(
    conn,
    `SELECT s.id, s.studio_id AS studioId, s.host_id AS hostId, s.type, s.status, s.viewers, s.business_date AS businessDate,
            s.actual_start_ms AS startMs, s.actual_end_ms AS endMs
       FROM live_sessions s
      WHERE s.type <> 'backup' AND s.actual_start_ms < ? AND (s.actual_end_ms IS NULL OR s.actual_end_ms > ?)${studioId ? ' AND s.studio_id = ?' : ''}
      ORDER BY s.actual_start_ms ASC`,
    studioId ? [range.endMs, range.startMs, studioId] : [range.endMs, range.startMs],
  );
  const sessionIds = sessionRows.map((s) => Number(s.id));
  const backupRows = sessionIds.length
    ? await dbQuery<AnyRow>(
        conn,
        `SELECT b.id, b.parent_session_id AS parentId, b.host_id AS hostId, b.status, b.actual_start_ms AS startMs, b.actual_end_ms AS endMs
           FROM live_sessions b WHERE b.type = 'backup' AND b.parent_session_id IN (?)`,
        [sessionIds],
      )
    : [];

  type HostAgg = {
    mainMs: number;
    backupMs: number;
    sessions: number;
    sessionsDone: number;
    perSessionSessions: number;
    fulltimeSessions: number;
    viewers: number;
  };
  type StudioSessionAgg = { sessions: number; sessionsDone: number; durMs: number; backupMs: number; viewers: number };
  type DayHostAgg = { mainMs: number; backupMs: number; sessions: number; viewers: number };
  const hostAgg = new Map<string, HostAgg>();
  const studioSessionAgg = new Map<string, StudioSessionAgg>();
  const studioHostAgg = new Map<string, HostAgg>();
  const daySessionAgg = new Map<string, { sessions: number; durationMs: number; viewers: number }>();
  const dayHostAgg = new Map<string, Map<string, DayHostAgg>>();

  const ensureHost = (map: Map<string, HostAgg>, id: string): HostAgg => {
    let a = map.get(id);
    if (!a) {
      a = { mainMs: 0, backupMs: 0, sessions: 0, sessionsDone: 0, perSessionSessions: 0, fulltimeSessions: 0, viewers: 0 };
      map.set(id, a);
    }
    return a;
  };
  const ensureDay = (date: string) => {
    let m = dayHostAgg.get(date);
    if (!m) {
      m = new Map();
      dayHostAgg.set(date, m);
    }
    return m;
  };
  const ensureDayHost = (date: string, host: string): DayHostAgg => {
    const m = ensureDay(date);
    let a = m.get(host);
    if (!a) {
      a = { mainMs: 0, backupMs: 0, sessions: 0, viewers: 0 };
      m.set(host, a);
    }
    return a;
  };
  const ensureStudio = (id: string): StudioSessionAgg => {
    let a = studioSessionAgg.get(id);
    if (!a) {
      a = { sessions: 0, sessionsDone: 0, durMs: 0, backupMs: 0, viewers: 0 };
      studioSessionAgg.set(id, a);
    }
    return a;
  };
  const addSessionDay = (date: string, durationMs: number, viewers: number, done: boolean) => {
    let d = daySessionAgg.get(date);
    if (!d) {
      d = { sessions: 0, durationMs: 0, viewers: 0 };
      daySessionAgg.set(date, d);
    }
    d.durationMs += durationMs;
    if (done) d.sessions += 1;
    if (viewers > 0) d.viewers += viewers;
  };

  for (const s of sessionRows) {
    const id = Number(s.id);
    const studio: string = s.studioId;
    const host: string = s.hostId;
    const date: string = s.businessDate;
    const done = s.status === 'done';
    const viewers = s.viewers === null ? 0 : Number(s.viewers);
    const inMonth = date >= range.startDate && date < range.endDateExclusive;
    const sBackups = backupRows.filter((b) => Number(b.parentId) === id);
    const completed = sBackups.filter((b) => b.status === 'done' && b.endMs !== null);
    const endMs = s.endMs === null ? now : Number(s.endMs);
    const rawBackups = completed.map((b) => ({ id: Number(b.id), hostId: b.hostId as string, startMs: Number(b.startMs), endMs: Number(b.endMs) }));

    const h = ensureHost(hostAgg, host);
    const st = ensureStudio(studio);
    const studioHostKey = `${studio}|${host}`;
    const sh = ensureHost(studioHostAgg, studioHostKey);
    if (inMonth) {
      h.sessions += 1;
      if (done) {
        h.sessionsDone += 1;
        if (s.type === 'per_session') h.perSessionSessions += 1;
        else if (s.type === 'fulltime') h.fulltimeSessions += 1;
      }
      if (s.viewers !== null) h.viewers += viewers;

      st.sessions += 1;
      if (done) st.sessionsDone += 1;
      if (s.viewers !== null) st.viewers += viewers;

      addSessionDay(date, 0, viewers, done);
      const dhMain = ensureDayHost(date, host);
      if (done) dhMain.sessions += 1;
      if (s.viewers !== null) dhMain.viewers += viewers;

      sh.sessions += 1;
      if (done) sh.sessionsDone += 1;
      if (s.viewers !== null) sh.viewers += viewers;
    }

    const sliceStart = Math.max(Number(s.startMs), range.startMs);
    const sliceEnd = Math.min(endMs, range.endMs);
    for (const slice of sliceStart < sliceEnd ? splitByWibDay(sliceStart, sliceEnd) : []) {
      const breakdown = computeDurations({ startMs: slice.startMs, endMs: slice.endMs, hostId: host }, rawBackups);
      h.mainMs += breakdown.effectiveMainMs;
      st.durMs += breakdown.effectiveMainMs;
      sh.mainMs += breakdown.effectiveMainMs;
      addSessionDay(slice.dateStr, breakdown.effectiveMainMs, 0, false);
      const dhMain = ensureDayHost(slice.dateStr, host);
      dhMain.mainMs += breakdown.effectiveMainMs;

      for (const b of completed) {
        const overlap = breakdown.backups.find((x) => x.id === Number(b.id))?.overlapMs ?? 0;
        ensureHost(hostAgg, b.hostId).backupMs += overlap;
        ensureHost(studioHostAgg, `${studio}|${b.hostId}`).backupMs += overlap;
        ensureDayHost(slice.dateStr, b.hostId).backupMs += overlap;
        st.backupMs += overlap;
        addSessionDay(slice.dateStr, overlap, 0, false);
      }
    }
  }

  // ---- orders aggregated by WIB hour so one query drives daily, heatmap, host and studio figures ----
  const hourRows = await dbQuery<AnyRow>(
    conn,
    `SELECT FLOOR((o.order_time_ms + ${WIB_SHIFT_MS}) / ${HOUR_MS}) AS wibHour, o.studio_id AS studioId,
            COALESCE(o.actual_host_id, '') AS hostId, COUNT(DISTINCT o.order_id) AS closing, COALESCE(SUM(o.gmv), 0) AS gmv
       FROM orders o
      WHERE o.content_type = 'LIVE' AND o.status_class <> 'tms' AND o.order_time_ms >= ? AND o.order_time_ms < ?${studioFilterSql}
      GROUP BY wibHour, o.studio_id, COALESCE(o.actual_host_id, '')`,
    orderParams,
  );
  const orderRows = (hostId ? hourRows.filter((r) => r.hostId === hostId) : hourRows).map((r) => ({
    wibHour: Number(r.wibHour),
    studioId: r.studioId as string,
    hostId: r.hostId as string,
    closing: Number(r.closing),
    gmv: Number(r.gmv),
  }));
  const wibOf = (h: number) => {
    const d = new Date(h * HOUR_MS);
    return { date: d.toISOString().slice(0, 10), hour: d.getUTCHours(), weekday: d.getUTCDay() };
  };

  const tmsHostRows = await dbQuery<AnyRow>(
    conn,
    `SELECT o.actual_host_id AS hostId, COUNT(DISTINCT o.order_id) AS cnt, COALESCE(SUM(o.gmv), 0) AS gmv
       FROM orders o WHERE o.content_type = 'LIVE' AND o.status_class = 'tms' AND o.session_id IS NOT NULL AND o.actual_host_id IS NOT NULL
        AND o.order_time_ms >= ? AND o.order_time_ms < ?${studioFilterSql}
      GROUP BY o.actual_host_id`,
    orderParams,
  );

  // host totals from orders (attributed only, hostId non-empty)
  const hostOrder = new Map<string, { closing: number; gmv: number }>();
  const studioOrder = new Map<string, { closing: number; gmv: number }>();
  const dayOrder = new Map<string, { closing: number; gmv: number }>();
  const studioHour = new Map<string, Map<number, number>>();
  const studioHostOrder = new Map<string, Map<string, number>>();
  const studioDayOrder = new Map<string, Map<string, { closing: number; gmv: number }>>();
  const seq = new Map<string, { studioId: string; weekday: number; hour: number; gmv: number; closing: number }>();

  for (const o of orderRows) {
    const { date, hour, weekday } = wibOf(o.wibHour);
    if (o.hostId) {
      const h = hostOrder.get(o.hostId) ?? { closing: 0, gmv: 0 };
      h.closing += o.closing;
      h.gmv += o.gmv;
      hostOrder.set(o.hostId, h);
    }
    const st = studioOrder.get(o.studioId) ?? { closing: 0, gmv: 0 };
    st.closing += o.closing;
    st.gmv += o.gmv;
    studioOrder.set(o.studioId, st);

    const d = dayOrder.get(date) ?? { closing: 0, gmv: 0 };
    d.closing += o.closing;
    d.gmv += o.gmv;
    dayOrder.set(date, d);

    const shMap = studioHour.get(o.studioId) ?? new Map<number, number>();
    shMap.set(hour, (shMap.get(hour) ?? 0) + o.gmv);
    studioHour.set(o.studioId, shMap);

    if (o.hostId) {
      const sh = studioHostOrder.get(o.studioId) ?? new Map<string, number>();
      sh.set(o.hostId, (sh.get(o.hostId) ?? 0) + o.gmv);
      studioHostOrder.set(o.studioId, sh);
    }
    const sd = studioDayOrder.get(o.studioId) ?? new Map<string, { closing: number; gmv: number }>();
    const sdEntry = sd.get(date) ?? { closing: 0, gmv: 0 };
    sdEntry.closing += o.closing;
    sdEntry.gmv += o.gmv;
    sd.set(date, sdEntry);
    studioDayOrder.set(o.studioId, sd);

    const key = `${o.studioId}|${weekday}|${hour}`;
    const cell = seq.get(key) ?? { studioId: o.studioId, weekday, hour, gmv: 0, closing: 0 };
    cell.gmv += o.gmv;
    cell.closing += o.closing;
    seq.set(key, cell);
  }

  const totalGmv = orderRows.reduce((s, o) => s + o.gmv, 0);
  const totalClosing = orderRows.reduce((s, o) => s + o.closing, 0);

  // ---- hosts ----
  const hostRows: ReportHostRow[] = [];
  const allHostIds = new Set<string>([...hostAgg.keys(), ...hostOrder.keys(), ...targetMap.keys(), ...(hostId ? [hostId] : [])]);
  for (const id of allHostIds) {
    if (hostId && id !== hostId) continue;
    const u = users.find((x) => x.id === id);
    if (!u) continue;
    const a = hostAgg.get(id);
    const ord = hostOrder.get(id) ?? { closing: 0, gmv: 0 };
    const tms = tmsHostRows.find((r) => r.hostId === id);
    const tmsOrders = Number(tms?.cnt ?? 0);
    const tmsGmv = Number(tms?.gmv ?? 0);
    const mainMs = a?.mainMs ?? 0;
    const backupMs = a?.backupMs ?? 0;
    const totalMs = mainMs + backupMs;
    const targetGmv = targetMap.has(id) ? (targetMap.get(id) as number) : null;
    const include =
      Boolean(hostId) ||
      totalMs > 0 ||
      ord.gmv > 0 ||
      ord.closing > 0 ||
      tmsOrders > 0 ||
      (a?.sessionsDone ?? 0) > 0 ||
      targetGmv !== null;
    if (!include) continue;
    hostRows.push({
      hostId: id,
      hostName: u.name,
      initials: u.initials,
      role: u.role,
      sessionsDone: a?.sessionsDone ?? 0,
      perSessionSessions: a?.perSessionSessions ?? 0,
      fulltimeSessions: a?.fulltimeSessions ?? 0,
      mainMs,
      backupMs,
      totalMs,
      viewers: a?.viewers ?? 0,
      closing: ord.closing,
      gmv: ord.gmv,
      gmvPerHour: totalMs > 0 ? Math.round((ord.gmv / (totalMs / HOUR_MS)) * 100) / 100 : null,
      grossGmv: ord.gmv + tmsGmv,
      cancellations: tmsOrders,
      tmsGmv,
      targetGmv,
      achievementPct: pctChange(ord.gmv, targetGmv),
    });
  }
  hostRows.sort((a, b) => b.gmv - a.gmv || b.totalMs - a.totalMs || a.hostName.localeCompare(b.hostName));

  // ---- studios ----
  const selectedStudios = studioId ? studios.filter((s) => s.id === studioId) : studios;
  const studioRows: ReportStudioRow[] = selectedStudios.map((st) => {
    const sa = studioSessionAgg.get(st.id);
    const ord = studioOrder.get(st.id) ?? { closing: 0, gmv: 0 };
    let durMs = (sa?.durMs ?? 0) + (sa?.backupMs ?? 0);
    let sessions = sa?.sessions ?? 0;
    let viewers = sa?.viewers ?? 0;
    if (hostId) {
      const sh = studioHostAgg.get(`${st.id}|${hostId}`);
      durMs = (sh?.mainMs ?? 0) + (sh?.backupMs ?? 0);
      sessions = sh?.sessions ?? 0;
      viewers = sh?.viewers ?? 0;
    }
    const hours = new Map(studioHour.get(st.id) ?? []);
    let peakHour: number | null = null;
    let peakGmv = 0;
    for (const [hour, gmv] of hours) {
      if (gmv > peakGmv) {
        peakGmv = gmv;
        peakHour = hour;
      }
    }
    let bestHostId: string | null = null;
    let bestHostName: string | null = null;
    if (hostId) {
      if ((studioHostOrder.get(st.id)?.get(hostId) ?? 0) > 0) {
        bestHostId = hostId;
        bestHostName = userName(hostId);
      }
    } else {
      let bestGmv = 0;
      for (const [hid, gmv] of studioHostOrder.get(st.id) ?? []) {
        if (gmv > bestGmv) {
          bestGmv = gmv;
          bestHostId = hid;
        }
      }
      if (bestHostId) bestHostName = userName(bestHostId);
    }
    return {
      studioId: st.id,
      studioName: st.name,
      sessions,
      sessionsDone: hostId ? (studioHostAgg.get(`${st.id}|${hostId}`)?.sessionsDone ?? 0) : (sa?.sessionsDone ?? 0),
      durMs,
      viewers,
      closing: ord.closing,
      gmv: ord.gmv,
      gmvPerHour: durMs > 0 ? Math.round((ord.gmv / (durMs / HOUR_MS)) * 100) / 100 : null,
      peakHour,
      bestHostId,
      bestHostName,
    };
  });

  // ---- daily & studio daily ----
  const dates = dateList(range.startDate, range.endDateExclusive);
  const studioDaily: ReportStudioDailyRow[] = [];
  for (const st of selectedStudios) {
    const map = studioDayOrder.get(st.id) ?? new Map();
    for (const date of dates) {
      const e = map.get(date) ?? { closing: 0, gmv: 0 };
      studioDaily.push({ date, studioId: st.id, studioName: st.name, gmv: e.gmv, closing: e.closing });
    }
  }

  const daily: ReportDailyRow[] = dates.map((date) => {
    const daySession = daySessionAgg.get(date) ?? { sessions: 0, durationMs: 0, viewers: 0 };
    const dayOrd = dayOrder.get(date) ?? { closing: 0, gmv: 0 };
    const hostMap = dayHostAgg.get(date) ?? new Map<string, DayHostAgg>();
    const hosts: DayHostRow[] = [];
    const hostOrderDay = new Map<string, { closing: number; gmv: number }>();
    for (const o of orderRows) {
      const info = wibOf(o.wibHour);
      if (info.date !== date || !o.hostId) continue;
      const e = hostOrderDay.get(o.hostId) ?? { closing: 0, gmv: 0 };
      e.closing += o.closing;
      e.gmv += o.gmv;
      hostOrderDay.set(o.hostId, e);
    }
    const ids = new Set<string>([...hostMap.keys(), ...hostOrderDay.keys()]);
    for (const hid of ids) {
      if (hostId && hid !== hostId) continue;
      const hs = hostMap.get(hid);
      const ho = hostOrderDay.get(hid);
      const totalMs = (hs?.mainMs ?? 0) + (hs?.backupMs ?? 0);
      if (!hs && !ho) continue;
      hosts.push({
        hostId: hid,
        hostName: userName(hid),
        mainMs: hs?.mainMs ?? 0,
        backupMs: hs?.backupMs ?? 0,
        totalMs,
        sessions: hs?.sessions ?? 0,
        viewers: hs?.viewers ?? 0,
        closing: ho?.closing ?? 0,
        gmv: ho?.gmv ?? 0,
      });
    }
    hosts.sort((a, b) => b.gmv - a.gmv || b.totalMs - a.totalMs);
    let sessions = daySession.sessions;
    let durationMs = daySession.durationMs;
    let viewers = daySession.viewers;
    let closing = dayOrd.closing;
    let gmv = dayOrd.gmv;
    if (hostId) {
      const hs = hostMap.get(hostId);
      sessions = hs?.sessions ?? 0;
      durationMs = (hs?.mainMs ?? 0) + (hs?.backupMs ?? 0);
      viewers = hs?.viewers ?? 0;
      const ho = hostOrderDay.get(hostId);
      closing = ho?.closing ?? 0;
      gmv = ho?.gmv ?? 0;
    }
    return {
      date,
      activeHosts: hosts.length,
      sessions,
      durationMs,
      viewers,
      closing,
      gmv,
      hosts,
    };
  });

  const totalDurationMs = studioRows.reduce((s, r) => s + r.durMs, 0);

  const heatmap: ReportHeatCell[] = [...seq.values()]
    .filter((c) => selectedStudios.some((s) => s.id === c.studioId))
    .map((c) => ({ ...c, studioName: studioName(c.studioId) }));

  // ---- products & shops ----
  const hostSql = hostId ? ' AND o.actual_host_id = ?' : '';
  const detailParams: unknown[] = studioId ? [range.startMs, range.endMs, studioId, ...(hostId ? [hostId] : [])] : [range.startMs, range.endMs, ...(hostId ? [hostId] : [])];
  const productRows = await dbQuery<AnyRow>(
    conn,
    `SELECT COALESCE(o.product_id, o.sku_id) AS productId, COALESCE(MAX(o.product_name), '(tanpa nama)') AS productName,
            COALESCE(NULLIF(MAX(o.shop_name), ''), '(tanpa toko)') AS shopName,
            COUNT(DISTINCT o.order_id) AS closing, COALESCE(SUM(o.units), 0) AS unitsSold, COALESCE(SUM(o.returned), 0) AS refund,
            COALESCE(SUM(o.gmv), 0) AS gmv
       FROM orders o
      WHERE o.content_type = 'LIVE' AND o.status_class <> 'tms' AND o.order_time_ms >= ? AND o.order_time_ms < ?${studioFilterSql}${hostSql}
      GROUP BY COALESCE(o.product_id, o.sku_id), COALESCE(NULLIF(o.shop_name, ''), '(tanpa toko)')
      ORDER BY gmv DESC`,
    detailParams,
  );
  const shopRows = await dbQuery<AnyRow>(
    conn,
    `SELECT COALESCE(NULLIF(o.shop_name, ''), '(tanpa toko)') AS shopName, COUNT(DISTINCT COALESCE(o.product_id, o.sku_id)) AS products,
            COUNT(DISTINCT o.order_id) AS closing, COALESCE(SUM(o.returned), 0) AS refund, COALESCE(SUM(o.gmv), 0) AS gmv
       FROM orders o
      WHERE o.content_type = 'LIVE' AND o.status_class <> 'tms' AND o.order_time_ms >= ? AND o.order_time_ms < ?${studioFilterSql}${hostSql}
      GROUP BY COALESCE(NULLIF(o.shop_name, ''), '(tanpa toko)')
      ORDER BY gmv DESC`,
    detailParams,
  );
  const hostProductRows = await dbQuery<AnyRow>(
    conn,
    `SELECT o.actual_host_id AS hostId, COALESCE(o.product_id, o.sku_id) AS productId,
            COALESCE(MAX(o.product_name), '(tanpa nama)') AS productName,
            COALESCE(NULLIF(MAX(o.shop_name), ''), '(tanpa toko)') AS shopName,
            COUNT(DISTINCT o.order_id) AS closing, COALESCE(SUM(o.units), 0) AS unitsSold,
            COALESCE(SUM(o.returned), 0) AS refund, COALESCE(SUM(o.gmv), 0) AS gmv
       FROM orders o
      WHERE o.content_type = 'LIVE' AND o.status_class <> 'tms' AND o.session_id IS NOT NULL AND o.actual_host_id IS NOT NULL
        AND o.order_time_ms >= ? AND o.order_time_ms < ?${studioFilterSql}${hostSql}
      GROUP BY o.actual_host_id, COALESCE(o.product_id, o.sku_id), COALESCE(NULLIF(o.shop_name, ''), '(tanpa toko)')
      ORDER BY o.actual_host_id ASC, gmv DESC`,
    detailParams,
  );

  return {
    month,
    studioId,
    hostId,
    generatedAt: now,
    indicators: {
      totalGmv,
      totalClosing,
      durationMs: totalDurationMs,
      gmvPerHour: totalDurationMs > 0 ? Math.round((totalGmv / (totalDurationMs / HOUR_MS)) * 100) / 100 : null,
    },
    final: {
      status: finalStatus,
      finalizedAt: reportRows[0]?.finalized_at ? Number(reportRows[0].finalized_at) : null,
      finalizedBy: reportRows[0]?.finalized_by ?? null,
      reopenedAt: reportRows[0]?.reopened_at ? Number(reportRows[0].reopened_at) : null,
      reopenReason: reportRows[0]?.reopen_reason ?? null,
    },
    completeness: { unlinkedOrders, unlinkedGmv, unverifiedSessions, openSessions, runningSessions, awaitingViewers },
    finalBlockers,
    canFinalize: finalStatus !== 'final' && finalBlockers.length === 0,
    hosts: hostRows,
    studios: studioRows,
    daily,
    studioDaily,
    heatmap,
    products: productRows.map((r) => ({
      productId: r.productId as string,
      productName: r.productName as string,
      shopName: r.shopName as string,
      closing: Number(r.closing),
      unitsSold: Number(r.unitsSold),
      refund: Number(r.refund),
      gmv: Number(r.gmv),
    })),
    shops: shopRows.map((r) => ({
      shopName: r.shopName as string,
      products: Number(r.products),
      closing: Number(r.closing),
      refund: Number(r.refund),
      gmv: Number(r.gmv),
    })),
    hostProducts: hostProductRows.map((r) => ({
      hostId: r.hostId as string,
      hostName: userName(r.hostId),
      productId: r.productId as string,
      productName: r.productName as string,
      shopName: r.shopName as string,
      closing: Number(r.closing),
      unitsSold: Number(r.unitsSold),
      refund: Number(r.refund),
      gmv: Number(r.gmv),
    })),
  };
}

export async function getReportView(month: string, studioId: string | null, hostId: string | null, now = Date.now()): Promise<ReportView> {
  return buildReportView(getPool(), month, studioId, hostId, now);
}

export type HostReportDetail = {
  month: string;
  host: { id: string; name: string; initials: string; role: string };
  target: { targetGmv: number | null; achievedGmv: number; achievementPct: number | null };
  metrics: {
    mainMs: number;
    backupMs: number;
    totalMs: number;
    viewers: number;
    closing: number;
    gmvValid: number;
    gmvGross: number;
    cancellations: number;
    gmvPerHour: number | null;
    closingPerHour: number | null;
    perSessionSessions: number;
    fulltimeSessions: number;
  };
  daily: Array<{ date: string; gmv: number; closing: number }>;
  sessions: Array<{
    id: number;
    studioName: string;
    type: 'per_session' | 'fulltime' | 'backup';
    businessDate: string;
    startMs: number;
    endMs: number | null;
    status: string;
    viewers: number | null;
    effectiveMs: number;
    backupMs: number;
    ownGmv: number;
    ownClosing: number;
  }>;
  orders: Array<{
    orderId: string;
    skuId: string;
    productName: string;
    shopName: string;
    orderTimeMs: number;
    gmv: number;
    statusRaw: string;
    sessionId: number | null;
  }>;
};

export async function getHostReportDetail(month: string, hostId: string, studioId: string | null, now = Date.now()): Promise<HostReportDetail> {
  const pool = getPool();
  const range = monthRange(month);
  const view = await getReportView(month, studioId, hostId, now);
  const row = view.hosts.find((h) => h.hostId === hostId);
  const user = (await dbQuery<AnyRow>(pool, 'SELECT id, name, initials, role FROM users WHERE id = ? LIMIT 1', [hostId]))[0];
  if (!user) throw new Error('Pengguna tidak ditemukan.');

  const studioSql = studioId ? ' AND s.studio_id = ?' : '';
  const params: unknown[] = studioId ? [hostId, range.endMs, range.startMs, studioId] : [hostId, range.endMs, range.startMs];
  const mainRows = await dbQuery<AnyRow>(
    pool,
    `SELECT s.id, s.studio_id AS studioId, st.name AS studioName, s.type, s.status, s.business_date AS businessDate, s.viewers,
            s.actual_start_ms AS startMs, s.actual_end_ms AS endMs
       FROM live_sessions s JOIN studios st ON st.id = s.studio_id
      WHERE s.host_id = ? AND s.type <> 'backup' AND s.actual_start_ms < ? AND (s.actual_end_ms IS NULL OR s.actual_end_ms > ?)${studioSql}`,
    params,
  );
  const backupRows = await dbQuery<AnyRow>(
    pool,
    `SELECT b.id, b.parent_session_id AS parentId, b.host_id AS hostId, b.status, b.actual_start_ms AS startMs, b.actual_end_ms AS endMs
       FROM live_sessions b WHERE b.type = 'backup' AND b.host_id = ? AND b.actual_start_ms < ? AND (b.actual_end_ms IS NULL OR b.actual_end_ms > ?)${studioId ? ' AND b.studio_id = ?' : ''}`,
    params,
  );
  const parentIds = [...new Set(backupRows.map((b) => Number(b.parentId)))];
  const parents = parentIds.length
    ? await dbQuery<AnyRow>(
        pool,
        `SELECT s.id, s.studio_id AS studioId, st.name AS studioName, s.type, s.status, s.business_date AS businessDate, s.viewers,
                s.actual_start_ms AS startMs, s.actual_end_ms AS endMs, s.host_id AS hostId
           FROM live_sessions s JOIN studios st ON st.id = s.studio_id WHERE s.id IN (?)`,
        [parentIds],
      )
    : [];

  const orderRows = await dbQuery<AnyRow>(
    pool,
    `SELECT order_id AS orderId, sku_id AS skuId, product_name AS productName, shop_name AS shopName, order_time_ms AS orderTimeMs,
            gmv, status_raw AS statusRaw, session_id AS sessionId
       FROM orders
      WHERE content_type = 'LIVE' AND status_class <> 'tms' AND actual_host_id = ? AND session_id IS NOT NULL
        AND order_time_ms >= ? AND order_time_ms < ?${studioId ? ' AND studio_id = ?' : ''}
      ORDER BY order_time_ms DESC LIMIT 100`,
    studioId ? [hostId, range.startMs, range.endMs, studioId] : [hostId, range.startMs, range.endMs],
  );
  const ownBySession = new Map<number, { gmv: number; closing: number }>();
  const orderAgg = await dbQuery<AnyRow>(
    pool,
    `SELECT session_id AS sessionId, COUNT(DISTINCT order_id) AS closing, COALESCE(SUM(gmv), 0) AS gmv
       FROM orders WHERE content_type = 'LIVE' AND status_class <> 'tms' AND actual_host_id = ? AND session_id IS NOT NULL
        AND order_time_ms >= ? AND order_time_ms < ?${studioId ? ' AND studio_id = ?' : ''}
      GROUP BY session_id`,
    studioId ? [hostId, range.startMs, range.endMs, studioId] : [hostId, range.startMs, range.endMs],
  );
  for (const r of orderAgg) ownBySession.set(Number(r.sessionId), { gmv: Number(r.gmv), closing: Number(r.closing) });

  const mainIds = mainRows.map((m) => Number(m.id));
  const relatedBackupRows = mainIds.length
    ? await dbQuery<AnyRow>(
        pool,
        `SELECT parent_session_id AS parentId, host_id AS hostId, status, actual_start_ms AS startMs, actual_end_ms AS endMs
           FROM live_sessions WHERE parent_session_id IN (?) AND type = 'backup' AND status = 'done' AND actual_end_ms IS NOT NULL`,
        [mainIds],
      )
    : [];
  const backupOwnRows = parentIds.length
    ? await dbQuery<AnyRow>(
        pool,
        `SELECT order_id AS orderId, session_id AS sessionId, gmv, order_time_ms AS orderTimeMs
           FROM orders WHERE content_type = 'LIVE' AND status_class <> 'tms' AND actual_host_id = ? AND session_id IN (?)
            AND order_time_ms >= ? AND order_time_ms < ?`,
        [hostId, parentIds, range.startMs, range.endMs],
      )
    : [];
  const sessionsOut: HostReportDetail['sessions'] = [];
  for (const m of mainRows) {
    const id = Number(m.id);
    const relatedBackups = relatedBackupRows.filter((b) => Number(b.parentId) === id);
    const endMs = m.endMs === null ? now : Number(m.endMs);
    const bd = computeDurations(
      { startMs: Math.max(Number(m.startMs), range.startMs), endMs: Math.min(endMs, range.endMs), hostId },
      relatedBackups.map((b) => ({ hostId: b.hostId as string, startMs: Number(b.startMs), endMs: Number(b.endMs) })),
    );
    const own = ownBySession.get(id);
    sessionsOut.push({
      id,
      studioName: m.studioName,
      type: m.type,
      businessDate: m.businessDate,
      startMs: Number(m.startMs),
      endMs: m.endMs === null ? null : Number(m.endMs),
      status: m.status,
      viewers: m.viewers === null ? null : Number(m.viewers),
      effectiveMs: bd.effectiveMainMs,
      backupMs: bd.backupCoveredMs,
      ownGmv: own?.gmv ?? 0,
      ownClosing: own?.closing ?? 0,
    });
  }
  for (const b of backupRows) {
    const parent = parents.find((p) => Number(p.id) === Number(b.parentId));
    if (!parent) continue;
    const bEnd = b.endMs === null ? now : Number(b.endMs);
    const parentEnd = parent.endMs === null ? now : Number(parent.endMs);
    const overlap = Math.max(0, Math.min(parentEnd, bEnd, range.endMs) - Math.max(Number(parent.startMs), Number(b.startMs), range.startMs));
    const fromMs = Math.max(Number(b.startMs), range.startMs);
    const toMs = Math.min(bEnd, range.endMs);
    const own = backupOwnRows.filter((o) => Number(o.sessionId) === Number(parent.id) && Number(o.orderTimeMs) >= fromMs && Number(o.orderTimeMs) < toMs);
    sessionsOut.push({
      id: Number(b.id),
      studioName: parent.studioName,
      type: 'backup',
      businessDate: parent.businessDate,
      startMs: Number(b.startMs),
      endMs: b.endMs === null ? null : Number(b.endMs),
      status: b.status,
      viewers: null,
      effectiveMs: 0,
      backupMs: overlap,
      ownGmv: own.reduce((sum, o) => sum + Number(o.gmv), 0),
      ownClosing: new Set(own.map((o) => o.orderId)).size,
    });
  }
  sessionsOut.sort((a, b) => b.startMs - a.startMs);

  const gmvValid = row?.gmv ?? 0;
  const closing = row?.closing ?? 0;
  const totalMs = row?.totalMs ?? 0;
  return {
    month,
    host: { id: user.id, name: user.name, initials: user.initials, role: user.role },
    target: { targetGmv: row?.targetGmv ?? null, achievedGmv: gmvValid, achievementPct: row?.achievementPct ?? null },
    metrics: {
      mainMs: row?.mainMs ?? 0,
      backupMs: row?.backupMs ?? 0,
      totalMs,
      viewers: row?.viewers ?? 0,
      closing,
      gmvValid,
      gmvGross: row?.grossGmv ?? 0,
      cancellations: row?.cancellations ?? 0,
      gmvPerHour: row?.gmvPerHour ?? null,
      closingPerHour: totalMs > 0 ? Math.round((closing / (totalMs / HOUR_MS)) * 100) / 100 : null,
      perSessionSessions: row?.perSessionSessions ?? 0,
      fulltimeSessions: row?.fulltimeSessions ?? 0,
    },
    daily: view.daily.map((d) => ({ date: d.date, gmv: d.gmv, closing: d.closing })),
    sessions: sessionsOut,
    orders: orderRows.map((o) => ({
      orderId: o.orderId as string,
      skuId: o.skuId as string,
      productName: (o.productName ?? '') as string,
      shopName: (o.shopName ?? '') as string,
      orderTimeMs: Number(o.orderTimeMs),
      gmv: Number(o.gmv),
      statusRaw: o.statusRaw as string,
      sessionId: o.sessionId === null ? null : Number(o.sessionId),
    })),
  };
}
