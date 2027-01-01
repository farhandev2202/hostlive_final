import { dbQuery, getPool } from '@/lib/db';
import { computeDurations } from '@/modules/live/duration-engine';
import { wibParts, wibToEpoch } from '@/lib/time';
import type { SessionUser } from '@/lib/auth';

type AnyRow = Record<string, any>;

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

export async function getHostSessions(user: SessionUser, now: number, page = 1) {
  const pool = getPool();
  const mains = await dbQuery<AnyRow>(
    pool,
    `SELECT s.id, s.studio_id AS studioId, st.name AS studioName, s.type, s.status, s.verified, s.viewers,
            s.business_date AS businessDate, s.actual_start_ms AS startMs, s.actual_end_ms AS endMs, s.target_end_ms AS targetEndMs
       FROM live_sessions s JOIN studios st ON st.id = s.studio_id
      WHERE s.host_id = ? AND s.type <> 'backup'
      ORDER BY s.actual_start_ms DESC`,
    [user.id],
  );
  const mainIds = mains.map((m) => Number(m.id));
  // Backups that belong to this user's own sessions (for duration math) plus backups this user performed for others.
  const backupRows = await dbQuery<AnyRow>(
    pool,
    `SELECT b.id, b.parent_session_id AS parentId, b.studio_id AS studioId, st.name AS studioName, b.host_id AS hostId,
            b.type, b.status, b.actual_start_ms AS startMs, b.actual_end_ms AS endMs
       FROM live_sessions b JOIN studios st ON st.id = b.studio_id
      WHERE b.type = 'backup' AND (b.host_id = ?${mainIds.length ? ' OR b.parent_session_id IN (?)' : ''})
      ORDER BY b.actual_start_ms ASC`,
    mainIds.length ? [user.id, mainIds] : [user.id],
  );
  const names = await dbQuery<AnyRow>(pool, 'SELECT id, name FROM users');
  const nameOf = (id: string) => names.find((u) => u.id === id)?.name ?? id;

  const ownMainSet = new Set(mainIds);
  const externalParentIds = [
    ...new Set(backupRows.filter((b) => b.hostId === user.id && !ownMainSet.has(Number(b.parentId))).map((b) => Number(b.parentId))),
  ];
  const externalParents = externalParentIds.length
    ? await dbQuery<AnyRow>(
        pool,
        `SELECT s.id, s.studio_id AS studioId, st.name AS studioName, s.type, s.status, s.verified, s.viewers,
                s.business_date AS businessDate, s.actual_start_ms AS startMs, s.actual_end_ms AS endMs, s.target_end_ms AS targetEndMs,
                s.host_id AS hostId
           FROM live_sessions s JOIN studios st ON st.id = s.studio_id WHERE s.id IN (?)`,
        [externalParentIds],
      )
    : [];
  const allRelevantMainIds = [...new Set([...mainIds, ...externalParentIds])];
  const orderRows = allRelevantMainIds.length
    ? await dbQuery<AnyRow>(
        pool,
        `SELECT session_id AS sessionId, actual_host_id AS actualHostId, status_class AS statusClass, COUNT(DISTINCT order_id) AS cnt, COALESCE(SUM(gmv), 0) AS gmv
           FROM orders WHERE content_type = 'LIVE' AND session_id IN (?) GROUP BY session_id, actual_host_id, status_class`,
        [allRelevantMainIds],
      )
    : [];
  const hasImportsRows = await dbQuery<AnyRow>(pool, 'SELECT 1 AS ok FROM orders LIMIT 1');
  const hasImports = hasImportsRows.length > 0;

  const ownSums = (sessionId: number) => {
    let gmv = 0;
    let orders = 0;
    let tmsGmv = 0;
    let tmsOrders = 0;
    for (const r of orderRows) {
      if (Number(r.sessionId) !== sessionId || r.actualHostId !== user.id) continue;
      if (r.statusClass === 'tms') {
        tmsGmv += Number(r.gmv);
        tmsOrders += Number(r.cnt);
      } else {
        gmv += Number(r.gmv);
        orders += Number(r.cnt);
      }
    }
    return { gmv, orders, tmsGmv, tmsOrders };
  };
  const backupParentIds = [...new Set(backupRows.filter((b) => b.hostId === user.id).map((b) => Number(b.parentId)))];
  const backupOrderRows = backupParentIds.length
    ? await dbQuery<AnyRow>(
        pool,
        `SELECT order_id AS orderId, session_id AS sessionId, status_class AS statusClass, gmv, order_time_ms AS orderTimeMs
           FROM orders WHERE content_type = 'LIVE' AND session_id IN (?) AND actual_host_id = ?`,
        [backupParentIds, user.id],
      )
    : [];
  const ownRangeSums = (sessionId: number, fromMs: number, toMs: number) => {
    let gmv = 0;
    let tmsGmv = 0;
    const orderIds = new Set<string>();
    const tmsOrderIds = new Set<string>();
    for (const r of backupOrderRows) {
      const t = Number(r.orderTimeMs);
      if (Number(r.sessionId) !== sessionId || t < fromMs || t >= toMs) continue;
      if (r.statusClass === 'tms') {
        tmsGmv += Number(r.gmv);
        tmsOrderIds.add(String(r.orderId));
      } else {
        gmv += Number(r.gmv);
        orderIds.add(String(r.orderId));
      }
    }
    return { gmv, orders: orderIds.size, tmsGmv, tmsOrders: tmsOrderIds.size };
  };

  const entries: HostHistoryEntry[] = [];
  const mainById = new Map<number, AnyRow>();
  for (const m of mains) mainById.set(Number(m.id), m);
  for (const p of externalParents) mainById.set(Number(p.id), p);

  for (const m of mains) {
    const id = Number(m.id);
    const endMs = m.endMs === null ? now : Number(m.endMs);
    const ownBackups = backupRows.filter((b) => Number(b.parentId) === id);
    const completed = ownBackups.filter((b) => b.status === 'done' && b.endMs !== null);
    const breakdown = computeDurations(
      { startMs: Number(m.startMs), endMs, hostId: user.id },
      completed.map((b) => ({ hostId: b.hostId, startMs: Number(b.startMs), endMs: Number(b.endMs) })),
    );
    const sums = ownSums(id);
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
  }

  for (const b of backupRows) {
    if (b.hostId !== user.id) continue;
    const parent = mainById.get(Number(b.parentId));
    if (!parent || parent.hostId === user.id) continue;
    const parentEnd = parent.endMs === null ? now : Number(parent.endMs);
    const bStart = Number(b.startMs);
    const bEnd = b.endMs === null ? now : Number(b.endMs);
    const overlapMs = Math.max(0, Math.min(parentEnd, bEnd) - Math.max(Number(parent.startMs), bStart));
    const ord = ownRangeSums(Number(parent.id), bStart, bEnd);
    entries.push({
      key: `backup-${Number(b.id)}`,
      kind: 'backup',
      id: Number(b.id),
      studioId: b.studioId,
      studioName: b.studioName,
      type: 'backup',
      businessDate: parent.businessDate,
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
      parentSessionId: Number(parent.id),
      parentHostName: parent.hostId ? nameOf(parent.hostId) : null,
    });
  }

  entries.sort((a, b) => b.startMs - a.startMs);

  const performance = {
    ownGmv: entries.reduce((sum, e) => sum + e.ownGmv, 0),
    ownOrders: entries.reduce((sum, e) => sum + e.ownOrders, 0),
    ownTmsGmv: entries.reduce((sum, e) => sum + e.ownTmsGmv, 0),
    ownTmsOrders: entries.reduce((sum, e) => sum + e.ownTmsOrders, 0),
    mainMs: entries.filter((e) => e.kind === 'main').reduce((sum, e) => sum + e.effectiveMs, 0),
    backupMs: entries.filter((e) => e.kind === 'backup').reduce((sum, e) => sum + e.backupMs, 0),
    viewers: entries.filter((e) => e.kind === 'main').reduce((sum, e) => sum + (e.viewers ?? 0), 0),
    sessionsDone: entries.filter((e) => e.kind === 'main' && e.status === 'done').length,
    sessionsTotal: entries.filter((e) => e.kind === 'main').length,
  };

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

  return { serverNow: now, hasImports, entries: page === 0 ? entries : entries.slice((page - 1) * 25, page * 25), page, pages: Math.max(1, Math.ceil(entries.length / 25)), total: entries.length, performance, monthTarget, products };
}
