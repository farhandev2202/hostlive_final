import { parseRupiah } from '@/lib/money';
import { parseDdMmYyyyHms } from '@/lib/time';
import { readXlsxRows } from '@/modules/orders/xlsx-reader';

export const MAX_DATA_ROWS = 20000;

export type StatusClass = 'paid' | 'pending' | 'review' | 'tms';

export type ParsedOrder = {
  rowNumber: number;
  orderId: string;
  skuId: string;
  productId: string | null;
  productName: string;
  shopName: string;
  shopCode: string;
  orderType: string;
  contentType: string;
  contentId: string | null;
  statusRaw: string;
  statusClass: StatusClass;
  price: number | null;
  gmv: number;
  units: number | null;
  returned: number | null;
  estCommission: number | null;
  estCommissionStandard: number | null;
  estCommissionAds: number | null;
  estBonus: number | null;
  commissionStandard: number | null;
  commissionAds: number | null;
  totalIncome: number | null;
  orderTimeMs: number;
  orderTimeRaw: string;
  settlementTimeMs: number | null;
  settlementRaw: string | null;
};

export type ParseIssue = { rowNumber: number; code: string; severity: 'error' | 'warning'; message: string };

export type ParseSummary = {
  totalRows: number;
  columns: number;
  live: number;
  video: number;
  showcase: number;
  otherContent: number;
  byContent: Record<string, number>;
  byStatusRaw: Record<string, number>;
  byStatusClass: Record<StatusClass, number>;
};

export type ParseResult = {
  rows: ParsedOrder[];
  issues: ParseIssue[];
  summary: ParseSummary;
  hasErrors: boolean;
};

const REQUIRED_HEADERS = [
  'ID pesanan',
  'ID SKU',
  'Nama produk',
  'ID produk',
  'Harga',
  'Produk terjual',
  'Produk yang dikembalikan dananya',
  'Nama toko',
  'Kode toko',
  'Jenis pesanan',
  'Jenis Konten',
  'ID Konten',
  'Status penyelesaian pembayaran pesanan',
  'GMV',
  'Komisi standar',
  'Komisi Iklan Toko',
  'Total penghasilan akhir',
  'Tanggal pesanan',
  'Tanggal penyelesaian pembayaran komisi',
  'Perkiraan acuan komisi',
];

export function mapStatusClass(raw: string): { statusClass: StatusClass; known: boolean } {
  const s = raw.trim().toLowerCase();
  if (s === 'sudah dibayar') return { statusClass: 'paid', known: true };
  if (s === 'dalam proses') return { statusClass: 'pending', known: true };
  if (s === 'awaitingpayment' || s === 'awaiting payment' || s === 'menunggu pembayaran') return { statusClass: 'pending', known: true };
  if (s === 'tidak memenuhi syarat') return { statusClass: 'tms', known: true };
  return { statusClass: 'review', known: false };
}

export function normalizeContentType(raw: string): string {
  const s = raw.trim();
  const key = s.toLowerCase();
  if (key === 'live') return 'LIVE';
  if (key === 'video') return 'Video';
  if (key === 'showcase') return 'Showcase';
  return s || 'Lainnya';
}

function parseCount(raw: string): { ok: true; value: number | null } | { ok: false; range: boolean } {
  const text = raw.trim();
  if (text === '' || text === '-' || text === '/') return { ok: true, value: null };
  if (!/^\d+$/.test(text)) return { ok: false, range: false };
  const n = Number(text);
  return Number.isSafeInteger(n) && n <= 2_147_483_647 ? { ok: true, value: n } : { ok: false, range: true };
}

/**
 * Parse a TikTok affiliate order export (.xlsx).
 * Rows are validated as a whole: any error issue fails an operational import.
 */
export async function parseTikTokWorkbook(buffer: Buffer): Promise<ParseResult> {
  const { rows: sheetRows } = await readXlsxRows(buffer);
  const issues: ParseIssue[] = [];
  const emptySummary: ParseSummary = {
    totalRows: 0,
    columns: 0,
    live: 0,
    video: 0,
    showcase: 0,
    otherContent: 0,
    byContent: {},
    byStatusRaw: {},
    byStatusClass: { paid: 0, pending: 0, review: 0, tms: 0 },
  };

  const headerRow = sheetRows[0];
  if (!headerRow) {
    return {
      rows: [],
      issues: [{ rowNumber: 1, code: 'MISSING_HEADER', severity: 'error', message: 'Baris header tidak ditemukan.' }],
      summary: emptySummary,
      hasErrors: true,
    };
  }

  const headers = headerRow.cells.map((h) => h.replace(/^\uFEFF/, '').trim());
  const headerIndex = new Map<string, number>();
  for (let i = 0; i < headers.length; i += 1) {
    const name = headers[i];
    if (!name) continue;
    if (headerIndex.has(name)) {
      issues.push({ rowNumber: 1, code: 'AMBIGUOUS_HEADER', severity: 'error', message: `Header "${name}" muncul lebih dari sekali.` });
      continue;
    }
    headerIndex.set(name, i);
  }
  for (const required of REQUIRED_HEADERS) {
    if (!headerIndex.has(required)) {
      issues.push({ rowNumber: 1, code: 'MISSING_HEADER', severity: 'error', message: `Header wajib "${required}" tidak ditemukan.` });
    }
  }
  const columns = headers.filter(Boolean).length;
  if (issues.length > 0) {
    return { rows: [], issues, summary: { ...emptySummary, columns }, hasErrors: true };
  }

  const dataRows = sheetRows.slice(1).filter((r) => r.cells.some((c) => c.trim() !== ''));
  if (dataRows.length > MAX_DATA_ROWS) {
    issues.push({ rowNumber: dataRows[MAX_DATA_ROWS].rowNumber, code: 'TOO_MANY_ROWS', severity: 'error', message: `Jumlah baris data melebihi ${MAX_DATA_ROWS}.` });
    return { rows: [], issues, summary: { ...emptySummary, columns, totalRows: dataRows.length }, hasErrors: true };
  }
  if (dataRows.length === 0) {
    issues.push({ rowNumber: 2, code: 'NO_DATA', severity: 'error', message: 'File tidak memiliki baris data.' });
    return { rows: [], issues, summary: { ...emptySummary, columns }, hasErrors: true };
  }

  const get = (cells: string[], header: string): string => (cells[headerIndex.get(header) ?? -1] ?? '').trim();
  const parsed: ParsedOrder[] = [];
  const seenKeys = new Map<string, number>();
  const liveOrderSku = new Map<string, { skuId: string; rowNumber: number }>();
  const summary: ParseSummary = { ...emptySummary, columns, totalRows: dataRows.length, byStatusClass: { paid: 0, pending: 0, review: 0, tms: 0 } };

  for (const row of dataRows) {
    const rowNumber = row.rowNumber;
    const c = row.cells;
    const orderId = get(c, 'ID pesanan');
    const skuId = get(c, 'ID SKU');
    let rowErrors = 0;
    const err = (code: string, message: string) => {
      issues.push({ rowNumber, code, severity: 'error', message });
      rowErrors += 1;
    };
    const warn = (code: string, message: string) => {
      issues.push({ rowNumber, code, severity: 'warning', message });
    };

    if (!orderId || !skuId) {
      err('MISSING_ID', 'ID pesanan atau ID SKU kosong.');
    }
    if (!/^[A-Za-z0-9_-]+$/.test(orderId) || !/^[A-Za-z0-9_-]+$/.test(skuId)) {
      if (orderId && skuId) err('INVALID_ID', 'Format ID pesanan atau ID SKU tidak valid.');
    }
    for (const [header, max] of [
      ['ID pesanan', 64],
      ['ID SKU', 64],
      ['ID produk', 64],
      ['Nama produk', 500],
      ['Nama toko', 200],
      ['Kode toko', 80],
      ['Jenis pesanan', 120],
      ['ID Konten', 80],
      ['Status penyelesaian pembayaran pesanan', 120],
      ['Tanggal pesanan', 40],
      ['Tanggal penyelesaian pembayaran komisi', 40],
    ] as const) {
      if (get(c, header).length > max) err('FIELD_TOO_LONG', `Kolom "${header}" melebihi ${max} karakter.`);
    }
    const key = `${orderId}::${skuId}`;
    if (orderId && skuId) {
      const prevRow = seenKeys.get(key);
      if (prevRow) err('DUPLICATE_ORDER_SKU', `Pasangan ID pesanan + ID SKU duplikat dengan baris ${prevRow}.`);
      else seenKeys.set(key, rowNumber);
    }

    const contentTypeRaw = get(c, 'Jenis Konten');
    const contentType = normalizeContentType(contentTypeRaw);
    if (contentType.length > 40) err('FIELD_TOO_LONG', 'Kolom "Jenis Konten" melebihi 40 karakter.');
    if (!contentTypeRaw) err('MISSING_CONTENT_TYPE', 'Jenis Konten kosong.');

    if (contentType === 'LIVE' && orderId) {
      const prev = liveOrderSku.get(orderId);
      if (prev && prev.skuId !== skuId) {
        err('MULTIPLE_LIVE_SKU', `Satu ID pesanan memiliki lebih dari satu SKU LIVE (baris ${prev.rowNumber} dan ${rowNumber}). Impor operasional dihentikan.`);
      } else if (!prev) liveOrderSku.set(orderId, { skuId, rowNumber });
    }

    const gmvRes = parseRupiah(get(c, 'GMV'));
    if (!gmvRes.ok) err('INVALID_GMV', 'Nominal GMV tidak valid.');
    else if (gmvRes.value === null) err('MISSING_GMV', 'GMV kosong; kolom kosong tidak dianggap nol.');

    const priceRes = parseRupiah(get(c, 'Harga'));
    if (!priceRes.ok) err('INVALID_PRICE', 'Nominal Harga tidak valid.');

    for (const [header, code] of [
      ['Perkiraan acuan komisi', 'INVALID_EST_COMMISSION'],
      ['Perkiraan komisi standar', 'INVALID_EST_COMMISSION_STANDARD'],
      ['Perkiraan komisi Iklan Toko', 'INVALID_EST_COMMISSION_ADS'],
      ['Perkiraan Bonus', 'INVALID_EST_BONUS'],
      ['Komisi standar', 'INVALID_COMMISSION_STANDARD'],
      ['Komisi Iklan Toko', 'INVALID_COMMISSION_ADS'],
      ['Total penghasilan akhir', 'INVALID_TOTAL_INCOME'],
    ] as const) {
      const res = parseRupiah(get(c, header));
      if (!res.ok) err(code, `Nominal ${header} tidak valid.`);
    }

    const unitsRes = parseCount(get(c, 'Produk terjual'));
    if (!unitsRes.ok) {
      if (unitsRes.range) err('OUT_OF_RANGE', 'Produk terjual di luar rentang bilangan bulat yang didukung.');
      else err('INVALID_UNITS', 'Produk terjual harus bilangan bulat.');
    }
    const returnedRes = parseCount(get(c, 'Produk yang dikembalikan dananya'));
    if (!returnedRes.ok) {
      if (returnedRes.range) err('OUT_OF_RANGE', 'Produk yang dikembalikan dananya di luar rentang bilangan bulat yang didukung.');
      else err('INVALID_RETURNED', 'Produk yang dikembalikan dananya harus bilangan bulat.');
    }

    const orderTimeRaw = get(c, 'Tanggal pesanan');
    const orderTimeMs = parseDdMmYyyyHms(orderTimeRaw);
    if (Number.isNaN(orderTimeMs)) {
      err('INVALID_ORDER_DATE', `Tanggal pesanan tidak valid: "${orderTimeRaw}".`);
    }

    const settlementRaw = get(c, 'Tanggal penyelesaian pembayaran komisi');
    let settlementTimeMs: number | null = null;
    if (settlementRaw && settlementRaw !== '/' && settlementRaw !== '-') {
      const parsedSettlement = parseDdMmYyyyHms(settlementRaw);
      if (Number.isNaN(parsedSettlement)) {
        err('INVALID_SETTLEMENT_DATE', `Tanggal penyelesaian pembayaran tidak valid: "${settlementRaw}".`);
      } else {
        settlementTimeMs = parsedSettlement;
      }
    } else if (settlementRaw === '-' ) {
      settlementTimeMs = null;
    }

    const statusRaw = get(c, 'Status penyelesaian pembayaran pesanan');
    if (!statusRaw) err('MISSING_STATUS', 'Status pembayaran kosong.');
    const { statusClass, known } = mapStatusClass(statusRaw);
    if (statusRaw && !known) {
      warn('UNKNOWN_STATUS', `Status "${statusRaw}" belum dikenali; masuk tinjauan.`);
    }

    const totalIncome = parseRupiah(get(c, 'Total penghasilan akhir')).ok
      ? (parseRupiah(get(c, 'Total penghasilan akhir')) as { ok: true; value: number | null }).value
      : null;

    let effectiveClass = statusClass;
    if (statusClass === 'paid' && (settlementTimeMs === null || totalIncome === null)) {
      const missing = [settlementTimeMs === null ? 'tanggal settlement' : null, totalIncome === null ? 'Total penghasilan akhir' : null].filter(Boolean).join(' dan ');
      warn('PAID_INCOMPLETE', `Status Sudah dibayar tanpa ${missing}; dikelompokkan ke tinjauan.`);
      effectiveClass = 'review';
    }

    // Only push the parsed row when this row has no blocking error.
    if (rowErrors > 0) continue;

    const rowParsed: ParsedOrder = {
      rowNumber,
      orderId,
      skuId,
      productId: get(c, 'ID produk') || null,
      productName: get(c, 'Nama produk'),
      shopName: get(c, 'Nama toko'),
      shopCode: get(c, 'Kode toko'),
      orderType: get(c, 'Jenis pesanan'),
      contentType,
      contentId: get(c, 'ID Konten') || null,
      statusRaw,
      statusClass: effectiveClass,
      price: priceRes.ok ? priceRes.value : null,
      gmv: gmvRes.ok && gmvRes.value !== null ? gmvRes.value : 0,
      units: unitsRes.ok ? unitsRes.value : null,
      returned: returnedRes.ok ? returnedRes.value : null,
      estCommission: (parseRupiah(get(c, 'Perkiraan acuan komisi')) as { ok: true; value: number | null }).value,
      estCommissionStandard: (parseRupiah(get(c, 'Perkiraan komisi standar')) as { ok: true; value: number | null }).value,
      estCommissionAds: (parseRupiah(get(c, 'Perkiraan komisi Iklan Toko')) as { ok: true; value: number | null }).value,
      estBonus: (parseRupiah(get(c, 'Perkiraan Bonus')) as { ok: true; value: number | null }).value,
      commissionStandard: (parseRupiah(get(c, 'Komisi standar')) as { ok: true; value: number | null }).value,
      commissionAds: (parseRupiah(get(c, 'Komisi Iklan Toko')) as { ok: true; value: number | null }).value,
      totalIncome,
      orderTimeMs,
      orderTimeRaw,
      settlementTimeMs,
      settlementRaw: settlementRaw || null,
    };
    parsed.push(rowParsed);

    summary.byContent[contentType] = (summary.byContent[contentType] ?? 0) + 1;
    summary.byStatusRaw[statusRaw] = (summary.byStatusRaw[statusRaw] ?? 0) + 1;
    summary.byStatusClass[effectiveClass] += 1;
    if (contentType === 'LIVE') summary.live += 1;
    else if (contentType === 'Video') summary.video += 1;
    else if (contentType === 'Showcase') summary.showcase += 1;
    else summary.otherContent += 1;
  }

  const hasErrors = issues.some((i) => i.severity === 'error');
  // Counts always describe the whole file for the U15 preview, even when rows were rejected.
  if (hasErrors) {
    let live = 0;
    let video = 0;
    let showcase = 0;
    const byContent: Record<string, number> = {};
    const byStatusRaw: Record<string, number> = {};
    const byStatusClass: Record<StatusClass, number> = { paid: 0, pending: 0, review: 0, tms: 0 };
    for (const row of dataRows) {
      const ct = normalizeContentType(get(row.cells, 'Jenis Konten'));
      byContent[ct] = (byContent[ct] ?? 0) + 1;
      if (ct === 'LIVE') live += 1;
      else if (ct === 'Video') video += 1;
      else if (ct === 'Showcase') showcase += 1;
      const raw = get(row.cells, 'Status penyelesaian pembayaran pesanan');
      byStatusRaw[raw] = (byStatusRaw[raw] ?? 0) + 1;
      byStatusClass[mapStatusClass(raw).statusClass] += 1;
    }
    return {
      rows: parsed,
      issues,
      summary: { ...summary, live, video, showcase, otherContent: dataRows.length - live - video - showcase, byContent, byStatusRaw, byStatusClass },
      hasErrors,
    };
  }

  return { rows: parsed, issues, summary, hasErrors };
}
