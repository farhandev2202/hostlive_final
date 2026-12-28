/**
 * Optional demo data for the local `hostlive_final` database.
 * Requires the Next.js server to be running (npm run start) and scripts/seed.mjs already applied.
 * Creates two completed sessions today and imports two small xlsx files through the real API,
 * leaving one unlinked order and one awaiting-viewers session in the review queue.
 */
import zlib from 'node:zlib';

const BASE = process.env.BASE_URL || 'http://127.0.0.1:3000';

// ---- minimal xlsx builder (stored zip, inline strings) ----
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) crc = CRC_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}
function zipStore(files) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const f of files) {
    const name = Buffer.from(f.name, 'utf8');
    const crc = crc32(f.data);
    const l = Buffer.alloc(30);
    l.writeUInt32LE(0x04034b50, 0); l.writeUInt16LE(20, 4); l.writeUInt32LE(crc, 14);
    l.writeUInt32LE(f.data.length, 18); l.writeUInt32LE(f.data.length, 22); l.writeUInt16LE(name.length, 26);
    locals.push(l, name, f.data);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt32LE(crc, 16);
    c.writeUInt32LE(f.data.length, 20); c.writeUInt32LE(f.data.length, 24); c.writeUInt16LE(name.length, 28); c.writeUInt32LE(offset, 42);
    centrals.push(c, name);
    offset += 30 + name.length + f.data.length;
  }
  const cd = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0); eocd.writeUInt16LE(files.length, 8); eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(cd.length, 12); eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, eocd]);
}
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const colLetters = (i) => { let n = i + 1; let out = ''; while (n > 0) { const r = (n - 1) % 26; out = String.fromCharCode(65 + r) + out; n = Math.floor((n - 1) / 26); } return out; };
function makeXlsx(rows) {
  const sheetRows = rows.map((cells, r) => `<row r="${r + 1}">${cells.map((v, c) => `<c r="${colLetters(c)}${r + 1}" t="inlineStr"><is><t xml:space="preserve">${esc(v)}</t></is></c>`).join('')}</row>`).join('');
  const sheet = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><dimension ref="A1"/><sheetData>${sheetRows}</sheetData></worksheet>`;
  const wb = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Sheet1" sheetId="1" r:id="rId1"/></sheets></workbook>`;
  const rels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Target="worksheets/sheet1.xml" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet"/></Relationships>`;
  return zipStore([
    { name: 'xl/workbook.xml', data: Buffer.from(wb) },
    { name: 'xl/_rels/workbook.xml.rels', data: Buffer.from(rels) },
    { name: 'xl/worksheets/sheet1.xml', data: Buffer.from(sheet) },
  ]);
}

const HEADERS = ['ID pesanan', 'ID SKU', 'Nama produk', 'ID produk', 'Harga', 'Produk terjual', 'Produk yang dikembalikan dananya', 'Nama toko', 'Kode toko', 'Jenis pesanan', 'Jenis Konten', 'ID Konten', 'Status penyelesaian pembayaran pesanan', 'GMV', 'Komisi standar', 'Komisi Iklan Toko', 'Total penghasilan akhir', 'Tanggal pesanan', 'Tanggal penyelesaian pembayaran komisi', 'Perkiraan acuan komisi'];
function row(o) {
  const base = {
    'ID pesanan': '', 'ID SKU': '', 'Nama produk': '', 'ID produk': '', Harga: '', 'Produk terjual': '1', 'Produk yang dikembalikan dananya': '0', 'Nama toko': '', 'Kode toko': 'DEMO1', 'Jenis pesanan': 'Pesanan iklan toko', 'Jenis Konten': 'LIVE', 'ID Konten': 'DEMO-CONTENT', 'Status penyelesaian pembayaran pesanan': 'Sudah dibayar', GMV: '', 'Komisi standar': '', 'Komisi Iklan Toko': '', 'Total penghasilan akhir': '', 'Tanggal pesanan': '', 'Tanggal penyelesaian pembayaran komisi': '/', 'Perkiraan acuan komisi': '', ...o,
  };
  return HEADERS.map((h) => base[h] ?? '');
}

function wibDate(offsetDays = 0) {
  const d = new Date(Date.now() + 7 * 3600000 + offsetDays * 86400000);
  return `${String(d.getUTCDate()).padStart(2, '0')}/${String(d.getUTCMonth() + 1).padStart(2, '0')}/${d.getUTCFullYear()}`;
}
function wibIsoAt(hour, minute, second = 0) {
  const d = new Date(Date.now() + 7 * 3600000);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}T${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:${String(second).padStart(2, '0')}+07:00`;
}

async function main() {
  const loginRes = await fetch(`${BASE}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'risa', password: process.env.DEMO_PASSWORD || 'hostlive2026' }) });
  if (!loginRes.ok) throw new Error('Login admin gagal');
  const cookie = loginRes.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');

  async function apiJson(path, method, body) {
    const res = await fetch(`${BASE}${path}`, { method, headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: body ? JSON.stringify(body) : undefined });
    const json = await res.json();
    if (!json.ok) throw new Error(`${path}: ${json.error?.message ?? 'gagal'}`);
    return json.data;
  }

  // 1) Missed sessions today
  const sessionA = await apiJson('/api/admin/sessions', 'POST', {
    studioId: 'st_furniture', hostId: 'u_frisya', type: 'per_session',
    actualStartMs: Date.parse(wibIsoAt(8, 0)), actualEndMs: Date.parse(wibIsoAt(9, 0)), viewers: 42,
    reason: 'Demo: sesi pagi dikonfirmasi dari catatan host',
  }).catch((e) => (String(e.message).includes('slot') ? null : Promise.reject(e)));
  const sessionB = await apiJson('/api/admin/sessions', 'POST', {
    studioId: 'st_elektronik', hostId: 'u_sofa', type: 'fulltime',
    actualStartMs: Date.parse(wibIsoAt(6, 30)), actualEndMs: Date.parse(wibIsoAt(8, 15)), viewers: 51,
    reason: 'Demo: sesi fulltime pagi Elektronik',
  }).catch(() => null);
  const sessionC = await apiJson('/api/admin/sessions', 'POST', {
    studioId: 'st_furniture', hostId: 'u_yuli', type: 'per_session',
    actualStartMs: Date.parse(wibIsoAt(10, 45)), actualEndMs: Date.parse(wibIsoAt(11, 5)), viewers: null,
    reason: 'Demo: host lupa mengisi viewers',
  }).catch(() => null);
  void sessionB; void sessionC;

  const today = wibDate();
  const settle = wibDate();
  const furnitureFile = makeXlsx([
    HEADERS,
    row({ 'ID pesanan': 'DEMO-F1001', 'ID SKU': 'DEMO-SKU-1', 'Nama produk': 'MESIN CUCI POLYTRON 9KG 2 TABUNG', 'ID produk': 'DEMO-P1', Harga: '1.400.000', 'Nama toko': 'topjaya elektronik', GMV: '1.250.000', 'Komisi standar': '25.000', 'Total penghasilan akhir': '25.000', 'Tanggal pesanan': `${today} 08:06:00`, 'Tanggal penyelesaian pembayaran komisi': `${settle} 10:00:00`, 'Perkiraan acuan komisi': '25.000' }),
    row({ 'ID pesanan': 'DEMO-F1002', 'ID SKU': 'DEMO-SKU-2', 'Nama produk': 'SHARP AC 1PK AH-A9BEY', 'ID produk': 'DEMO-P2', Harga: '980.000', 'Nama toko': 'topjaya elektronik', GMV: '899.000', 'Komisi standar': '17.980', 'Total penghasilan akhir': '17.980', 'Tanggal pesanan': `${today} 08:22:00`, 'Tanggal penyelesaian pembayaran komisi': `${settle} 10:05:00`, 'Perkiraan acuan komisi': '17.980' }),
    row({ 'ID pesanan': 'DEMO-F1003', 'ID SKU': 'DEMO-SKU-3', 'Nama produk': 'MESIN CUCI LG 10KG TWIN TUB', 'ID produk': 'DEMO-P3', Harga: '2.300.000', 'Nama toko': 'BM Grosir Electronic', GMV: '2.150.000', 'Status penyelesaian pembayaran pesanan': 'Dalam proses', 'Tanggal pesanan': `${today} 08:47:00`, 'Perkiraan acuan komisi': '43.000' }),
    row({ 'ID pesanan': 'DEMO-F1004', 'ID SKU': 'DEMO-SKU-4', 'Nama produk': 'KULKAS 2 PINTU SHARP', 'ID produk': 'DEMO-P4', Harga: '520.000', 'Nama toko': 'topjaya elektronik', GMV: '450.000', 'Komisi standar': '9.000', 'Total penghasilan akhir': '9.000', 'Tanggal pesanan': `${today} 07:45:00`, 'Tanggal penyelesaian pembayaran komisi': `${settle} 10:10:00`, 'Perkiraan acuan komisi': '9.000' }),
    row({ 'ID pesanan': 'DEMO-F1005', 'ID SKU': 'DEMO-SKU-5', 'Nama produk': 'KIOS VIDEO REVIEW MESIN CUCI', 'ID produk': 'DEMO-P5', Harga: '650.000', 'Nama toko': 'topjaya elektronik', 'Jenis Konten': 'Video', GMV: '620.000', 'Status penyelesaian pembayaran pesanan': 'Sudah dibayar', 'Komisi standar': '12.400', 'Total penghasilan akhir': '12.400', 'Tanggal pesanan': `${today} 08:30:00`, 'Tanggal penyelesaian pembayaran komisi': `${settle} 10:15:00`, 'Perkiraan acuan komisi': '12.400' }),
    row({ 'ID pesanan': 'DEMO-F1006', 'ID SKU': 'DEMO-SKU-6', 'Nama produk': 'SET TOP BOX ANDROID 4K', 'ID produk': 'DEMO-P6', Harga: '420.000', 'Nama toko': 'topjaya elektronik', GMV: '380.000', 'Status penyelesaian pembayaran pesanan': 'Tidak memenuhi syarat', 'Tanggal pesanan': `${today} 08:35:00`, 'Tanggal penyelesaian pembayaran komisi': '/', 'Perkiraan acuan komisi': '' }),
    row({ 'ID pesanan': 'DEMO-OLD-P1', 'ID SKU': 'DEMO-SKU-21', 'Nama produk': 'SETRIKA LISTRIK PHILIPS', 'ID produk': 'DEMO-P21', Harga: '850.000', 'Nama toko': 'topjaya elektronik', GMV: '800.000', 'Status penyelesaian pembayaran pesanan': 'Dalam proses', 'Tanggal pesanan': `${wibDate(-60)} 10:00:00`, 'Tanggal penyelesaian pembayaran komisi': '/', 'Perkiraan acuan komisi': '18.000' }),
  ]);
  const elektronikFile = makeXlsx([
    HEADERS,
    row({ 'ID pesanan': 'DEMO-E2001', 'ID SKU': 'DEMO-SKU-11', 'Nama produk': 'TV LED SAMSUNG 43 INCH', 'ID produk': 'DEMO-P11', Harga: '3.600.000', 'Nama toko': 'Setia Mandiri Elektronik', GMV: '3.400.000', 'Komisi standar': '68.000', 'Total penghasilan akhir': '68.000', 'Tanggal pesanan': `${today} 06:45:00`, 'Tanggal penyelesaian pembayaran komisi': `${settle} 10:00:00`, 'Perkiraan acuan komisi': '68.000' }),
    row({ 'ID pesanan': 'DEMO-E2002', 'ID SKU': 'DEMO-SKU-12', 'Nama produk': 'KULKAS INVERTER 2 PINTU', 'ID produk': 'DEMO-P12', Harga: '1.950.000', 'Nama toko': 'denpooelectronicsofficial', GMV: '1.875.000', 'Komisi standar': '37.500', 'Total penghasilan akhir': '37.500', 'Tanggal pesanan': `${today} 07:10:00`, 'Tanggal penyelesaian pembayaran komisi': `${settle} 10:02:00`, 'Perkiraan acuan komisi': '37.500' }),
    row({ 'ID pesanan': 'DEMO-E2003', 'ID SKU': 'DEMO-SKU-13', 'Nama produk': 'AIR COOLER AQUA 15L', 'ID produk': 'DEMO-P13', Harga: '2.350.000', 'Nama toko': 'Setia Mandiri Elektronik', GMV: '2.200.000', 'Status penyelesaian pembayaran pesanan': 'AwaitingPayment', 'Tanggal pesanan': `${today} 07:38:00`, 'Perkiraan acuan komisi': '44.000' }),
    row({ 'ID pesanan': 'DEMO-E2004', 'ID SKU': 'DEMO-SKU-14', 'Nama produk': 'MICROWAVE SHARP 20L', 'ID produk': 'DEMO-P14', Harga: '1.150.000', 'Nama toko': 'Bonbon Elektronik', GMV: '1.100.000', 'Komisi standar': '22.000', 'Total penghasilan akhir': '22.000', 'Tanggal pesanan': `${today} 07:55:00`, 'Tanggal penyelesaian pembayaran komisi': `${settle} 10:08:00`, 'Perkiraan acuan komisi': '22.000' }),
    row({ 'ID pesanan': 'DEMO-E2005', 'ID SKU': 'DEMO-SKU-15', 'Nama produk': 'SPEAKER BLUETOOTH JBL GO 3', 'ID produk': 'DEMO-P15', Harga: '600.000', 'Nama toko': 'Setia Mandiri Elektronik', GMV: '540.000', 'Status penyelesaian pembayaran pesanan': 'Tidak memenuhi syarat', 'Tanggal pesanan': `${today} 07:20:00`, 'Tanggal penyelesaian pembayaran komisi': '/', 'Perkiraan acuan komisi': '' }),
  ]);

  async function importFile(buffer, filename, studioId) {
    const fd = new FormData();
    fd.append('file', new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), filename);
    fd.append('studioId', studioId);
    const res = await fetch(`${BASE}/api/imports/commit`, { method: 'POST', headers: { Cookie: cookie }, body: fd });
    const json = await res.json();
    if (!json.ok) throw new Error(`Impor ${filename}: ${json.error?.message}`);
    return json.data;
  }
  const i1 = await importFile(furnitureFile, 'demo-hari-ini-furniture.xlsx', 'st_furniture');
  const i2 = await importFile(elektronikFile, 'demo-hari-ini-elektronik.xlsx', 'st_elektronik');

  // 2) Monthly GMV targets per host (actual GMV excluding TMS)
  const month = `${today.slice(6, 10)}-${today.slice(3, 5)}`;
  await apiJson('/api/settings/targets', 'PUT', {
    month,
    targets: [
      { hostId: 'u_frisya', targetGmv: 5000000 },
      { hostId: 'u_sofa', targetGmv: 8000000 },
      { hostId: 'u_yuli', targetGmv: 2000000 },
      { hostId: 'u_risa', targetGmv: 1500000 },
    ],
  }).catch(() => undefined);
  console.log('demo seed complete:', {
    furnitureSession: sessionA?.session?.id ?? 'skipped (slot taken)',
    elektronikSession: sessionB?.session?.id ?? 'skipped',
    awaitingViewersSession: sessionC?.session?.id ?? 'skipped',
    importedFurniture: i1.summary.newCount,
    importedElektronik: i2.summary.newCount,
  });
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
