import { fail, requireAdmin } from '@/lib/http';
import { currentWibMonth } from '@/lib/period';
import { getReportView } from '@/modules/reports/report-view-service';
import { buildXlsx, type CellValue } from '@/lib/xlsx-writer';

export const dynamic = 'force-dynamic';

const pad = (n: number) => String(n).padStart(2, '0');
const durMinutes = (ms: number) => Math.round((ms / 60000) * 100) / 100;

export async function GET(req: Request) {
  try {
    await requireAdmin();
    const url = new URL(req.url);
    const monthParam = url.searchParams.get('month');
    const month = monthParam && /^\d{4}-(0[1-9]|1[0-2])$/.test(monthParam) ? monthParam : currentWibMonth();
    const studioId = url.searchParams.get('studioId');
    const hostId = url.searchParams.get('hostId');
    const view = await getReportView(month, studioId && studioId !== 'all' ? studioId : null, hostId && hostId !== 'all' ? hostId : null, Date.now());

    const summary: CellValue[][] = [
      ['Laporan Hostlive', month],
      ['Filter studio', studioId && studioId !== 'all' ? studioId : 'Semua'],
      ['Filter host', hostId && hostId !== 'all' ? hostId : 'Semua'],
      [],
      ['Indikator', 'Nilai'],
      ['Total GMV (Rp)', view.indicators.totalGmv],
      ['Total Closing', view.indicators.totalClosing],
      ['Durasi Live (menit)', durMinutes(view.indicators.durationMs)],
      ['GMV / Jam (Rp)', view.indicators.gmvPerHour ?? 0],
      [],
      ['Host', 'Sesi', 'Durasi (menit)', 'Closing', 'GMV (Rp)', 'Target (%)'],
      ...view.hosts.map((h) => [h.hostName, h.sessionsDone, durMinutes(h.totalMs), h.closing, h.gmv, h.achievementPct ?? '']),
    ];
    const hostPerf: CellValue[][] = [
      ['Host', 'Utama (menit)', 'Backup (menit)', 'Total Durasi (menit)', 'Viewers', 'Closing', 'GMV (Rp)', 'GMV/Jam (Rp)'],
      ...view.hosts.map((h) => [h.hostName, durMinutes(h.mainMs), durMinutes(h.backupMs), durMinutes(h.totalMs), h.viewers, h.closing, h.gmv, h.gmvPerHour ?? 0]),
    ];
    const studioPerf: CellValue[][] = [
      ['Studio', 'Sesi', 'Durasi (menit)', 'Viewers', 'Closing', 'GMV (Rp)', 'GMV/Jam (Rp)', 'Jam paling produktif', 'Host terbaik'],
      ...view.studios.map((s) => [s.studioName, s.sessionsDone, durMinutes(s.durMs), s.viewers, s.closing, s.gmv, s.gmvPerHour ?? 0, s.peakHour === null ? '' : `${pad(s.peakHour)}.00`, s.bestHostName ?? '']),
    ];
    const productShop: CellValue[][] = [
      ['Berdasarkan Produk'],
      ['Nama Produk', 'Toko', 'Closing', 'Terjual', 'Refund', 'GMV (Rp)'],
      ...view.products.map((p) => [p.productName, p.shopName, p.closing, p.unitsSold, p.refund, p.gmv]),
      [],
      ['Berdasarkan Toko'],
      ['Nama Toko', 'Jumlah Produk', 'Closing', 'Refund', 'GMV (Rp)'],
      ...view.shops.map((s) => [s.shopName, s.products, s.closing, s.refund, s.gmv]),
    ];
    const hostProduct: CellValue[][] = [
      ['Host', 'Produk', 'Toko', 'Closing', 'Terjual', 'Refund', 'GMV (Rp)'],
      ...view.hostProducts.map((h) => [h.hostName, h.productName, h.shopName, h.closing, h.unitsSold, h.refund, h.gmv]),
    ];
    const daily: CellValue[][] = [
      ['Tanggal', 'Host Aktif', 'Sesi', 'Durasi (menit)', 'Viewers', 'Closing', 'GMV (Rp)'],
      ...view.daily.filter((d) => d.sessions > 0 || d.gmv > 0 || d.closing > 0).map((d) => [d.date, d.activeHosts, d.sessions, durMinutes(d.durationMs), d.viewers, d.closing, d.gmv]),
    ];
    const buffer = buildXlsx([
      { name: 'Ringkasan', rows: summary },
      { name: 'Performa Host', rows: hostPerf },
      { name: 'Performa Studio', rows: studioPerf },
      { name: 'Produk & Toko', rows: productShop },
      { name: 'Produk per Host', rows: hostProduct },
      { name: 'Rekap Harian', rows: daily },
    ]);
    const filename = `laporan-hostlive-${month}.xlsx`;
    return new Response(new Uint8Array(buffer), {
      status: 200,
      headers: {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': `attachment; filename="${filename}"`,
        'Cache-Control': 'no-store',
      },
    });
  } catch (err) {
    return fail(err);
  }
}
