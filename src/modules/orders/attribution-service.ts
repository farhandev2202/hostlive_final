import type { PoolConnection } from 'mysql2/promise';
import { dbExecute, dbQuery } from '@/lib/db';
import { resolveAttribution, type AttributionSession } from './attribution-core';

type MainRow = {
  id: number;
  studioId: string;
  hostId: string;
  status: 'running' | 'awaiting_viewers' | 'done';
  startMs: number;
  endMs: number | null;
};

type BackupRow = {
  id: number;
  parentId: number;
  hostId: string;
  status: 'running' | 'awaiting_viewers' | 'done';
  startMs: number;
  endMs: number | null;
};

export async function loadStudioAttributionSessions(
  conn: PoolConnection,
  studioId: string,
  fromMs: number,
  toMs: number,
): Promise<AttributionSession[]> {
  const mains = await dbQuery<MainRow>(
    conn,
    `SELECT id, studio_id AS studioId, host_id AS hostId, status, actual_start_ms AS startMs, actual_end_ms AS endMs
       FROM live_sessions
      WHERE studio_id = ? AND type <> 'backup'
        AND actual_start_ms < ?
        AND (actual_end_ms IS NULL OR actual_end_ms > ?)`,
    [studioId, toMs, fromMs],
  );
  if (mains.length === 0) return [];
  const ids = mains.map((m) => m.id);
  const backups = await dbQuery<BackupRow>(
    conn,
    `SELECT id, parent_session_id AS parentId, host_id AS hostId, status, actual_start_ms AS startMs, actual_end_ms AS endMs
       FROM live_sessions WHERE parent_session_id IN (?)`,
    [ids],
  );
  return mains.map((m) => ({
    ...m,
    backups: backups
      .filter((b) => b.parentId === m.id)
      .map(({ parentId: _parentId, ...b }) => b),
  }));
}

export type ReattributeResult = {
  evaluated: number;
  updated: number;
  affectedSessionIds: number[];
  unlinkedCount: number;
  unlinkedGmv: number;
};

type OrderAttrRow = {
  orderId: string;
  skuId: string;
  orderTimeMs: number;
  sessionId: number | null;
  actualHostId: string | null;
  method: 'auto' | 'manual' | null;
  attrReason: string | null;
  gmv: number;
};

/**
 * Re-evaluate automatic LIVE order attribution for one studio and time range.
 * Manual attributions are never touched. Any session whose attributed orders change loses verification.
 * Lock only non-manual orders before reading sessions so concurrent changes serialize in the same order.
 * When orderKeys is provided (import commit), only those exact order lines are locked/evaluated.
 */
export async function reattributeRange(
  conn: PoolConnection,
  studioId: string,
  fromMs: number,
  toMs: number,
  now: number,
  orderKeys?: Array<[string, string]>,
): Promise<ReattributeResult> {
  if (!(toMs > fromMs)) return { evaluated: 0, updated: 0, affectedSessionIds: [], unlinkedCount: 0, unlinkedGmv: 0 };
  const orderSelect = `SELECT order_id AS orderId, sku_id AS skuId, order_time_ms AS orderTimeMs, session_id AS sessionId,
            actual_host_id AS actualHostId, attribution_method AS method, attribution_reason AS attrReason, gmv
       FROM orders
      WHERE content_type = 'LIVE' AND studio_id = ?
        AND order_time_ms >= ? AND order_time_ms < ?
        AND (attribution_method IS NULL OR attribution_method <> 'manual')`;
  let orders: OrderAttrRow[] = [];
  if (orderKeys) {
    if (orderKeys.length === 0) return { evaluated: 0, updated: 0, affectedSessionIds: [], unlinkedCount: 0, unlinkedGmv: 0 };
    const unique = new Map<string, [string, string]>();
    for (const [orderId, skuId] of orderKeys) unique.set(JSON.stringify([orderId, skuId]), [orderId, skuId]);
    const keys = [...unique.values()].sort((a, b) => (a[0] === b[0] ? (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0) : a[0] < b[0] ? -1 : 1));
    for (let i = 0; i < keys.length; i += 200) {
      const chunk = keys.slice(i, i + 200);
      const tuples = chunk.map(() => '(?, ?)').join(', ');
      const rows = await dbQuery<OrderAttrRow>(
        conn,
        `${orderSelect} AND (order_id, sku_id) IN (${tuples}) FOR UPDATE`,
        [studioId, fromMs, toMs, ...chunk.flat()],
      );
      orders.push(...rows);
    }
  } else {
    orders = await dbQuery<OrderAttrRow>(conn, `${orderSelect} FOR UPDATE`, [studioId, fromMs, toMs]);
  }
  if (orders.length === 0) return { evaluated: 0, updated: 0, affectedSessionIds: [], unlinkedCount: 0, unlinkedGmv: 0 };

  const sessions = await loadStudioAttributionSessions(conn, studioId, fromMs, toMs);
  const affected = new Set<number>();
  let updated = 0;
  let keyUnlinkedCount = 0;
  let keyUnlinkedGmv = 0;
  const groups = new Map<string, { nextSessionId: number | null; nextHostId: string | null; method: 'auto' | null; reason: string | null; keys: Array<[string, string]> }>();
  for (const order of orders) {
    if (order.method === 'manual') continue;
    const res = resolveAttribution(order.orderTimeMs, true, sessions);
    let nextSessionId: number | null = null;
    let nextHostId: string | null = null;
    let nextReason: string | null = null;
    if (res.kind === 'attributed') {
      nextSessionId = res.sessionId;
      nextHostId = res.hostId;
    } else {
      nextReason = res.reason;
    }
    if (orderKeys && nextSessionId === null) {
      keyUnlinkedCount += 1;
      keyUnlinkedGmv += Number(order.gmv ?? 0);
    }

    const desiredMethod = nextSessionId !== null ? 'auto' : null;
    const same =
      order.sessionId === nextSessionId &&
      order.actualHostId === nextHostId &&
      order.attrReason === nextReason &&
      (order.method ?? null) === desiredMethod;
    if (same) continue;

    if (order.sessionId !== null) affected.add(order.sessionId);
    if (nextSessionId !== null) affected.add(nextSessionId);
    const groupKey = JSON.stringify([nextSessionId, nextHostId, desiredMethod, nextReason]);
    const group = groups.get(groupKey) ?? { nextSessionId, nextHostId, method: desiredMethod, reason: nextReason, keys: [] };
    group.keys.push([order.orderId, order.skuId]);
    groups.set(groupKey, group);
    updated += 1;
  }
  for (const group of groups.values()) {
    for (let i = 0; i < group.keys.length; i += 200) {
      const keys = group.keys.slice(i, i + 200);
      const tuples = keys.map(() => '(?, ?)').join(', ');
      await dbExecute(
        conn,
        `UPDATE orders
            SET session_id = ?, actual_host_id = ?, attribution_method = ?, attribution_reason = ?,
                attributed_at = ?, updated_at = ?
          WHERE (order_id, sku_id) IN (${tuples})`,
        [
          group.nextSessionId,
          group.nextHostId,
          group.method,
          group.reason,
          group.nextSessionId !== null ? now : null,
          now,
          ...keys.flatMap(([orderId, skuId]) => [orderId, skuId]),
        ],
      );
    }
  }

  if (affected.size > 0) {
    await dbExecute(conn, 'UPDATE live_sessions SET verified = 0, updated_at = ? WHERE id IN (?) AND verified = 1', [now, [...affected]]);
  }

  let unlinkedCount = keyUnlinkedCount;
  let unlinkedGmv = keyUnlinkedGmv;
  if (!orderKeys) {
    const unlinked = await dbQuery<{ c: number; g: number }>(
      conn,
      `SELECT COUNT(*) AS c, COALESCE(SUM(gmv), 0) AS g FROM orders
        WHERE content_type = 'LIVE' AND studio_id = ? AND order_time_ms >= ? AND order_time_ms < ? AND session_id IS NULL`,
      [studioId, fromMs, toMs],
    );
    const unlinkedRow = unlinked[0];
    unlinkedCount = Number(unlinkedRow?.c ?? 0);
    unlinkedGmv = Number(unlinkedRow?.g ?? 0);
  }

  return { evaluated: orders.length, updated, affectedSessionIds: [...affected], unlinkedCount, unlinkedGmv };
}
