import { dbQuery, getPool } from '@/lib/db';
import { computeDurations } from '@/modules/live/duration-engine';
import { wibParts, wibToEpoch } from '@/lib/time';
import type { SessionUser } from '@/lib/auth';

type AnyRow = Record<string, any>;
type OrderSums = { gmv: number; orders: number; tmsGmv: number; tmsOrders: number };

const PAGE_SIZE = 25;
const EMPTY_SUMS: OrderSums = { gmv: 0, orders: 0, tmsGmv: 0, tmsOrders: 0 };

export type HostHistoryEntry = {
  key: string;
  kind: 'main' | 'backup';
  id: number;
  studioId: string;
  studioName: string;
  type: 'per_session' | 'fulltime' | 'backup';
  businessDate: string;
  startMs: number;
  endMs: number | null;
  status: 'running' | 'awaiting_viewers' | 'done';
  viewers: number | null;
  verified: boolean;
  effectiveMs: number;
  backupMs: number;
  grossMs: number;
  ownGmv: number;
  ownOrders: number;
  /** TMS = "Tidak memenuhi syarat": excluded from actual numbers, kept for host evaluation. */
  ownTmsGmv: number;
  ownTmsOrders: number;
  targetEndMs: number | null;
  parentSessionId: number | null;
  parentHostName: string | null;
};

export type HostStudioSummary = {
  studioId: string;
  studioName: string;
  mainMs: number;
  backupMs: number;
  gmv: number;
  orders: number;
  tmsGmv: number;
  tmsOrders: number;
  sessions: number;
};

function addOrderSum(target: OrderSums, statusClass: unknown, cnt: unknown, gmv: unknown) {
  if (statusClass === 'tms') {
    target.tmsGmv += Number(gmv);
    target.tmsOrders += Number(cnt);
  } else {
    target.gmv += Number(gmv);
    target.orders += Number(cnt);
  }
}

export async function getHostSessions(user: SessionUser, now: number, page = 1) {
  const pool = getPool();
  const summaryMode = page === 0;
  const pageNo = summaryMode ? 0 : Math.max(1, Math.floor(Number(page) || 1));
  const offset = summaryMode ? 0 : (pageNo - 1) * PAGE_SIZE;

  const [
    ownMainsPerf,
    completedBackups,
    externalBackups,
    ownOrderAgg,
    externalOrderAgg,
    totalRows,
    hasImportsRows,
    pageRoots,
  ] = await Promise.all([
    dbQuery<AnyRow>(
      pool,
      `SELECT s.id, s.studio_id AS studioId, st.name AS studioName, s.actual_start_ms AS startMs,
              s.actual_end_ms AS endMs, s.status, s.viewers
         FROM live_sessions s JOIN studios st ON st.id = s.studio_id
        WHERE s.host_id = ? AND s.type <> 'backup'`,
      [user.id],
    ),
    dbQuery<AnyRow>(
      pool,
      `SELECT b.parent_session_id AS parentId, b.host_id AS hostId, b.actual_start_ms AS startMs, b.actual_end_ms AS endMs
         FROM live_sessions b JOIN live_sessions p ON p.id = b.parent_session_id
        WHERE b.type = 'backup' AND b.status = 'done' AND b.actual_end_ms IS NOT NULL
          AND p.host_id = ? AND p.type <> 'backup'`,
      [user.id],
    ),
    dbQuery<AnyRow>(
      pool,
      `SELECT b.id, b.parent_session_id AS parentId, b.studio_id AS studioId, st.name AS studioName,
              b.actual_start_ms AS startMs, b.actual_end_ms AS endMs,
              p.actual_start_ms AS parentStartMs, p.actual_end_ms AS parentEndMs
         FROM live_sessions b
         JOIN studios st ON st.id = b.studio_id
         JOIN live_sessions p ON p.id = b.parent_session_id
        WHERE b.type = 'backup' AND b.host_id = ? AND p.host_id <> ?`,
      [user.id, user.id],
    ),
    dbQuery<AnyRow>(
      pool,
      `SELECT s.id AS sessionId, s.studio_id AS studioId, MIN(st.name) AS studioName, o.status_class AS statusClass,
              COUNT(DISTINCT o.order_id) AS cnt, COALESCE(SUM(o.gmv), 0) AS gmv
         FROM live_sessions s
         JOIN studios st ON st.id = s.studio_id
         JOIN orders o ON o.session_id = s.id AND o.actual_host_id = ? AND o.content_type = 'LIVE'
        WHERE s.host_id = ? AND s.type <> 'backup'
        GROUP BY s.id, s.studio_id, o.status_class`,
      [user.id, user.id],
    ),
    dbQuery<AnyRow>(
      pool,
      `SELECT b.id AS backupId, o.status_class AS statusClass,
              COUNT(DISTINCT o.order_id) AS cnt, COALESCE(SUM(o.gmv), 0) AS gmv
         FROM live_sessions b
         JOIN live_sessions p ON p.id = b.parent_session_id AND p.host_id <> ?
         JOIN orders o ON o.session_id = b.parent_session_id AND o.actual_host_id = ?
              AND o.content_type = 'LIVE' AND o.order_time_ms >= b.actual_start_ms
              AND o.order_time_ms < COALESCE(b.actual_end_ms, ?)
        WHERE b.type = 'backup' AND b.host_id = ?
        GROUP BY b.id, o.status_class`,
      [user.id, user.id, now, user.id],
    ),
    dbQuery<AnyRow>(
      pool,
      `SELECT
         (SELECT COUNT(*) FROM live_sessions s WHERE s.host_id = ? AND s.type <> 'backup') +
         (SELECT COUNT(*) FROM live_sessions b JOIN live_sessions p ON p.id = b.parent_session_id
           WHERE b.type = 'backup' AND b.host_id = ? AND p.host_id <> ?) AS total`,
      [user.id, user.id, user.id],
    ),
    dbQuery<AnyRow>(pool, 'SELECT 1 AS ok FROM orders LIMIT 1'),
    summaryMode
      ? Promise.resolve([] as AnyRow[])
      : dbQuery<AnyRow>(
          pool,
          `SELECT kind, id, startMs FROM (
             SELECT 'main' AS kind, s.id AS id, s.actual_start_ms AS startMs
               FROM live_sessions s
              WHERE s.host_id = ? AND s.type <> 'backup'
             UNION ALL
             SELECT 'backup' AS kind, b.id AS id, b.actual_start_ms AS startMs
               FROM live_sessions b JOIN live_sessions p ON p.id = b.parent_session_id
              WHERE b.type = 'backup' AND b.host_id = ? AND p.host_id <> ?
           ) AS roots
          ORDER BY startMs DESC, CASE kind WHEN 'main' THEN 0 ELSE 1 END, id ASC
          LIMIT ? OFFSET ?`,
          [user.id, user.id, user.id, PAGE_SIZE, offset],
        ),
  ]);

  const hasImports = hasImportsRows.length > 0;
  const total = Number(totalRows[0]?.total ?? 0);
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  type StudioAcc = HostStudioSummary & { latestStartMs: number };
  const byStudioMap = new Map<string, StudioAcc>();
  const studioRow = (studioId: string, studioName: string, startMs: number): StudioAcc => {
    let row = byStudioMap.get(studioId);
    if (!row) {
      row = {
        studioId,
        studioName,
        mainMs: 0,
        backupMs: 0,
        gmv: 0,
        orders: 0,
        tmsGmv: 0,
        tmsOrders: 0,
        sessions: 0,
        latestStartMs: startMs,
      };
      byStudioMap.set(studioId, row);
    } else {
      if (studioName) row.studioName = studioName;
      if (startMs > row.latestStartMs) row.latestStartMs = startMs;
    }
    return row;
  };

  const completedByParent = new Map<number, Array<{ hostId: string; startMs: number; endMs: number }>>();
  for (const b of completedBackups) {
    const parentId = Number(b.parentId);
    const list = completedByParent.get(parentId) ?? [];
    list.push({ hostId: String(b.hostId), startMs: Number(b.startMs), endMs: Number(b.endMs) });
    completedByParent.set(parentId, list);
  }

  let viewers = 0;
  let sessionsDone = 0;
  for (const m of ownMainsPerf) {
    const id = Number(m.id);
    const endMs = m.endMs === null ? now : Number(m.endMs);
    const breakdown = computeDurations(
      { startMs: Number(m.startMs), endMs, hostId: user.id },
      completedByParent.get(id) ?? [],
    );
    const row = studioRow(String(m.studioId), String(m.studioName), Number(m.startMs));
    row.mainMs += breakdown.effectiveMainMs;
    row.sessions += 1;
    viewers += m.viewers === null ? 0 : Number(m.viewers);
    if (m.status === 'done') sessionsDone += 1;
  }

  const backupAggById = new Map<number, OrderSums>();
  for (const r of externalOrderAgg) {
    const id = Number(r.backupId);
    const agg = backupAggById.get(id) ?? { ...EMPTY_SUMS };
    addOrderSum(agg, r.statusClass, r.cnt, r.gmv);
    backupAggById.set(id, agg);
  }

  for (const b of externalBackups) {
    const id = Number(b.id);
    const parentEnd = b.parentEndMs === null ? now : Number(b.parentEndMs);
    const bStart = Number(b.startMs);
    const bEnd = b.endMs === null ? now : Number(b.endMs);
    const overlapMs = Math.max(0, Math.min(parentEnd, bEnd) - Math.max(Number(b.parentStartMs), bStart));
    const row = studioRow(String(b.studioId), String(b.studioName), bStart);
    row.backupMs += overlapMs;
    const ord = backupAggById.get(id) ?? EMPTY_SUMS;
    row.gmv += ord.gmv;
    row.orders += ord.orders;
    row.tmsGmv += ord.tmsGmv;
    row.tmsOrders += ord.tmsOrders;
  }

  for (const r of ownOrderAgg) {
    const row = studioRow(String(r.studioId), String(r.studioName ?? r.studioId), 0);
    const target: OrderSums = {
      gmv: 0,
      orders: 0,
      tmsGmv: 0,
      tmsOrders: 0,
    };
    addOrderSum(target, r.statusClass, r.cnt, r.gmv);
    row.gmv += target.gmv;
    row.orders += target.orders;
    row.tmsGmv += target.tmsGmv;
    row.tmsOrders += target.tmsOrders;
  }

  const byStudio: HostStudioSummary[] = [...byStudioMap.values()]
    .sort((a, b) => b.latestStartMs - a.latestStartMs || a.studioId.localeCompare(b.studioId))
    .map(({ latestStartMs: _latestStartMs, ...rest }) => rest);

  const performance = {
    ownGmv: byStudio.reduce((sum, s) => sum + s.gmv, 0),
    ownOrders: byStudio.reduce((sum, s) => sum + s.orders, 0),
    ownTmsGmv: byStudio.reduce((sum, s) => sum + s.tmsGmv, 0),
    ownTmsOrders: byStudio.reduce((sum, s) => sum + s.tmsOrders, 0),
    mainMs: byStudio.reduce((sum, s) => sum + s.mainMs, 0),
    backupMs: byStudio.reduce((sum, s) => sum + s.backupMs, 0),
    viewers,
    sessionsDone,
    sessionsTotal: ownMainsPerf.length,
  };

  const entries: HostHistoryEntry[] = [];
  if (!summaryMode && pageRoots.length > 0) {
    const pageMainIds = pageRoots.filter((r) => r.kind === 'main').map((r) => Number(r.id));
    const pageBackupIds = pageRoots.filter((r) => r.kind === 'backup').map((r) => Number(r.id));

    const [pageMains, pageMainBackups, pageMainOrderAgg, pageExternalBackups] = await Promise.all([
      pageMainIds.length
        ? dbQuery<AnyRow>(
            pool,
            `SELECT s.id, s.studio_id AS studioId, st.name AS studioName, s.type, s.status, s.verified, s.viewers,
                    s.business_date AS businessDate, s.actual_start_ms AS startMs, s.actual_end_ms AS endMs, s.target_end_ms AS targetEndMs
               FROM live_sessions s JOIN studios st ON st.id = s.studio_id
              WHERE s.id IN (?)`,
            [pageMainIds],
          )
        : Promise.resolve([] as AnyRow[]),
      pageMainIds.length
        ? dbQuery<AnyRow>(
            pool,
            `SELECT b.id, b.parent_session_id AS parentId, b.host_id AS hostId, b.status,
                    b.actual_start_ms AS startMs, b.actual_end_ms AS endMs
               FROM live_sessions b
              WHERE b.type = 'backup' AND b.parent_session_id IN (?)
              ORDER BY b.actual_start_ms ASC`,
            [pageMainIds],
          )
        : Promise.resolve([] as AnyRow[]),
      pageMainIds.length
        ? dbQuery<AnyRow>(
            pool,
            `SELECT session_id AS sessionId, status_class AS statusClass,
                    COUNT(DISTINCT order_id) AS cnt, COALESCE(SUM(gmv), 0) AS gmv
               FROM orders
              WHERE content_type = 'LIVE' AND actual_host_id = ? AND session_id IN (?)
              GROUP BY session_id, status_class`,
            [user.id, pageMainIds],
          )
        : Promise.resolve([] as AnyRow[]),
      pageBackupIds.length
        ? dbQuery<AnyRow>(
            pool,
            `SELECT b.id, b.parent_session_id AS parentId, b.studio_id AS studioId, st.name AS studioName,
                    b.status, b.actual_start_ms AS startMs, b.actual_end_ms AS endMs,
                    p.actual_start_ms AS parentStartMs, p.actual_end_ms AS parentEndMs,
                    p.business_date AS parentBusinessDate, p.host_id AS parentHostId, u.name AS parentHostName
               FROM live_sessions b
               JOIN studios st ON st.id = b.studio_id
               JOIN live_sessions p ON p.id = b.parent_session_id
               LEFT JOIN users u ON u.id = p.host_id
              WHERE b.type = 'backup' AND b.id IN (?)`,
            [pageBackupIds],
          )
        : Promise.resolve([] as AnyRow[]),
    ]);

    const mainById = new Map<number, AnyRow>();
    for (const m of pageMains) mainById.set(Number(m.id), m);
    const pageMainBackupsByParent = new Map<number, AnyRow[]>();
    for (const b of pageMainBackups) {
      const parentId = Number(b.parentId);
      const list = pageMainBackupsByParent.get(parentId) ?? [];
      list.push(b);
      pageMainBackupsByParent.set(parentId, list);
    }
    const pageSums = new Map<number, OrderSums>();
    for (const r of pageMainOrderAgg) {
      const id = Number(r.sessionId);
      const agg = pageSums.get(id) ?? { ...EMPTY_SUMS };
      addOrderSum(agg, r.statusClass, r.cnt, r.gmv);
      pageSums.set(id, agg);
    }
    const externalBackupById = new Map<number, AnyRow>();
    for (const b of pageExternalBackups) externalBackupById.set(Number(b.id), b);

    for (const root of pageRoots) {
      const id = Number(root.id);
      if (root.kind === 'main') {
        const m = mainById.get(id);
        if (!m) continue;
        const endMs = m.endMs === null ? now : Number(m.endMs);
        const ownBackups = pageMainBackupsByParent.get(id) ?? [];
        const completed = ownBackups.filter((b) => b.status === 'done' && b.endMs !== null);
        const breakdown = computeDurations(
          { startMs: Number(m.startMs), endMs, hostId: user.id },
          completed.map((b) => ({ hostId: String(b.hostId), startMs: Number(b.startMs), endMs: Number(b.endMs) })),
        );
        const sums = pageSums.get(id) ?? EMPTY_SUMS;
        entries.push({
          key: `main-${id}`,
          kind: 'main',
          id,
          studioId: m.studioId,
          studioName: m.studioName,
          type: m.type,
          businessDate: m.businessDate,
          startMs: Number(m.startMs),
          endMs: m.endMs === null ? null : Number(m.endMs),
          status: m.status,
          viewers: m.viewers === null ? null : Number(m.viewers),
          verified: Boolean(m.verified),
          effectiveMs: breakdown.effectiveMainMs,
          backupMs: breakdown.backupCoveredMs,
          grossMs: breakdown.grossMs,
          ownGmv: sums.gmv,
          ownOrders: sums.orders,
          ownTmsGmv: sums.tmsGmv,
          ownTmsOrders: sums.tmsOrders,
          targetEndMs: m.targetEndMs === null ? null : Number(m.targetEndMs),
          parentSessionId: null,
          parentHostName: null,
        });
      } else {
        const b = externalBackupById.get(id);
        if (!b) continue;
        const parentEnd = b.parentEndMs === null ? now : Number(b.parentEndMs);
        const bStart = Number(b.startMs);
        const bEnd = b.endMs === null ? now : Number(b.endMs);
        const overlapMs = Math.max(0, Math.min(parentEnd, bEnd) - Math.max(Number(b.parentStartMs), bStart));
        const ord = backupAggById.get(id) ?? EMPTY_SUMS;
        entries.push({
          key: `backup-${id}`,
          kind: 'backup',
          id,
          studioId: b.studioId,
          studioName: b.studioName,
          type: 'backup',
          businessDate: b.parentBusinessDate,
          startMs: bStart,
          endMs: b.endMs === null ? null : Number(b.endMs),
          status: b.status,
          viewers: null,
          verified: false,
          effectiveMs: 0,
          backupMs: overlapMs,
          grossMs: Math.max(0, bEnd - bStart),
          ownGmv: ord.gmv,
          ownOrders: ord.orders,
          ownTmsGmv: ord.tmsGmv,
          ownTmsOrders: ord.tmsOrders,
          targetEndMs: null,
          parentSessionId: Number(b.parentId),
          parentHostName: b.parentHostId ? (b.parentHostName ?? b.parentHostId) : null,
        });
      }
    }
  }

  // Current-month GMV target for this host. Targets are always compared against actual GMV (excluding TMS).
  const month = wibParts(now).monthStr;
  const [yy, mm] = month.split('-').map(Number);
  const monthStart = wibToEpoch(`${month}-01`, 0);
  const nextMonth = mm === 12 ? `${yy + 1}-01-01` : `${yy}-${String(mm + 1).padStart(2, '0')}-01`;
  const monthEnd = wibToEpoch(nextMonth, 0);
  const targetRows = await dbQuery<AnyRow>(pool, 'SELECT target_gmv AS targetGmv FROM host_targets WHERE month = ? AND host_id = ? LIMIT 1', [month, user.id]);
  const achievedRows = await dbQuery<AnyRow>(
    pool,
    `SELECT COUNT(DISTINCT order_id) AS orderCount, COALESCE(SUM(gmv), 0) AS gmv FROM orders
      WHERE content_type = 'LIVE' AND status_class <> 'tms' AND session_id IS NOT NULL AND actual_host_id = ?
        AND order_time_ms >= ? AND order_time_ms < ?`,
    [user.id, monthStart, monthEnd],
  );
  const productRows = await dbQuery<AnyRow>(
    pool,
    `SELECT COALESCE(o.product_id, o.sku_id) AS productId, COALESCE(MAX(o.product_name), '(tanpa nama)') AS productName,
            COALESCE(NULLIF(MAX(o.shop_name), ''), '(tanpa toko)') AS shopName,
            COUNT(DISTINCT o.order_id) AS closing, COALESCE(SUM(o.units), 0) AS unitsSold,
            COALESCE(SUM(o.returned), 0) AS refund, COALESCE(SUM(o.gmv), 0) AS gmv
       FROM orders o
      WHERE o.content_type = 'LIVE' AND o.status_class <> 'tms' AND o.session_id IS NOT NULL AND o.actual_host_id = ?
        AND o.order_time_ms >= ? AND o.order_time_ms < ?
      GROUP BY COALESCE(o.product_id, o.sku_id), COALESCE(NULLIF(o.shop_name, ''), '(tanpa toko)')
      ORDER BY gmv DESC`,
    [user.id, monthStart, monthEnd],
  );
  const products = productRows.map((r) => ({
    productId: r.productId as string,
    productName: r.productName as string,
    shopName: r.shopName as string,
    closing: Number(r.closing),
    unitsSold: Number(r.unitsSold),
    refund: Number(r.refund),
    gmv: Number(r.gmv),
  }));

  const targetGmv = targetRows[0] ? Number(targetRows[0].targetGmv) : null;
  const achievedGmv = Number(achievedRows[0]?.gmv ?? 0);
  const monthTarget = {
    month,
    targetGmv,
    achievedGmv,
    orderCount: Number(achievedRows[0]?.orderCount ?? 0),
    achievementPct: targetGmv && targetGmv > 0 ? Math.round((achievedGmv / targetGmv) * 1000) / 10 : null,
  };

  return {
    serverNow: now,
    hasImports,
    entries,
    byStudio,
    page: pageNo,
    pages,
    total,
    performance,
    monthTarget,
    products,
  };
}
