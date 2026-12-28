import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { dbExecute, getPool, resetPool } from '@/lib/db';
import { getHostSessions } from '@/modules/live/host-history-service';
import { insertLiveOrder, resetAndSeed, setupTestDb, T, USERS } from './helpers';

beforeAll(setupTestDb);
beforeEach(resetAndSeed);
afterAll(resetPool);

const FRISYA = USERS.u_frisya;
const RISA = USERS.u_risa;
const now = T('2026-12-20', 12, 0);

async function order(orderId: string, input: { timeMs: number; gmv: number; productId: string; productName: string; shopName?: string; units?: number; returned?: number; statusClass?: 'paid' | 'pending' | 'tms' | 'review'; hostId?: string; sessionId?: number | null }) {
  await insertLiveOrder({ orderId, studioId: 'st_furniture', timeMs: input.timeMs, gmv: input.gmv, statusClass: input.statusClass ?? 'paid' });
  await dbExecute(
    getPool(),
    'UPDATE orders SET product_id = ?, product_name = ?, shop_name = ?, units = ?, returned = ?, session_id = ?, actual_host_id = ? WHERE order_id = ?',
    [input.productId, input.productName, input.shopName ?? 'Toko A', input.units ?? 1, input.returned ?? 0, input.sessionId === undefined ? 1 : input.sessionId, input.hostId ?? FRISYA.id, orderId],
  );
}

describe('pendapatan per produk host', () => {
  it('menghitung GMV aktual per produk bulan berjalan hanya untuk pesanan yang ter-mapping ke host', async () => {
    await order('A1', { timeMs: T('2026-12-10', 9, 0), gmv: 100000, productId: 'p-mesin', productName: 'Mesin Cuci', shopName: 'Toko A', units: 2, returned: 1 });
    await order('A2', { timeMs: T('2026-12-11', 9, 0), gmv: 50000, productId: 'p-mesin', productName: 'Mesin Cuci', shopName: 'Toko A', units: 1 });
    await order('B1', { timeMs: T('2026-12-12', 9, 0), gmv: 80000, productId: 'p-kulkas', productName: 'Kulkas', shopName: 'Toko B' });
    await order('T1', { timeMs: T('2026-12-12', 10, 0), gmv: 999000, productId: 'p-tms', productName: 'TMS Produk', statusClass: 'tms' });
    await order('R1', { timeMs: T('2026-12-12', 10, 0), gmv: 300000, productId: 'p-risa', productName: 'Produk Risa', hostId: RISA.id });
    await order('N1', { timeMs: T('2026-12-12', 10, 0), gmv: 250000, productId: 'p-nosess', productName: 'Tanpa Sesi', sessionId: null });
    await order('L1', { timeMs: T('2026-11-30', 10, 0), gmv: 400000, productId: 'p-lalu', productName: 'Bulan Lalu' });

    const hist = await getHostSessions(FRISYA, now);
    expect(hist.products).toEqual([
      { productId: 'p-mesin', productName: 'Mesin Cuci', shopName: 'Toko A', closing: 2, unitsSold: 3, refund: 1, gmv: 150000 },
      { productId: 'p-kulkas', productName: 'Kulkas', shopName: 'Toko B', closing: 1, unitsSold: 1, refund: 0, gmv: 80000 },
    ]);

    const risa = await getHostSessions(RISA, now);
    expect(risa.products).toEqual([
      { productId: 'p-risa', productName: 'Produk Risa', shopName: 'Toko A', closing: 1, unitsSold: 1, refund: 0, gmv: 300000 },
    ]);
  });
});
