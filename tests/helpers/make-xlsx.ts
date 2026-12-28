/** Builds a minimal .xlsx (stored ZIP, inline strings) for tests. */

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Buffer): number {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) crc = CRC_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function zipStore(files: Array<{ name: string; data: Buffer }>): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const file of files) {
    const name = Buffer.from(file.name, 'utf8');
    const crc = crc32(file.data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(0, 8);
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(0, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(file.data.length, 18);
    local.writeUInt32LE(file.data.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    locals.push(local, name, file.data);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0, 8);
    central.writeUInt16LE(0, 10);
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(0, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(file.data.length, 20);
    central.writeUInt32LE(file.data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, name);
    offset += 30 + name.length + file.data.length;
  }
  const centralBuf = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);
  return Buffer.concat([...locals, centralBuf, eocd]);
}

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function colLetters(index: number): string {
  let n = index + 1;
  let out = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

export function makeXlsx(rows: string[][], opts: { sheetName?: string; dimensionA1?: boolean } = {}): Buffer {
  const sheetRows = rows
    .map((cells, r) => {
      const cs = cells
        .map((value, c) => `<c r="${colLetters(c)}${r + 1}" t="inlineStr"><is><t xml:space="preserve">${esc(value)}</t></is></c>`)
        .join('');
      return `<row r="${r + 1}">${cs}</row>`;
    })
    .join('');
  const dimension = opts.dimensionA1 ? 'A1' : `A1:${colLetters(Math.max(0, rows[0]?.length ?? 1) - 1)}${Math.max(1, rows.length)}`;
  const sheet = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><dimension ref="${dimension}"/><sheetData>${sheetRows}</sheetData></worksheet>`;
  const workbook = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="${esc(opts.sheetName ?? 'Sheet1')}" sheetId="1" r:id="rId1"/></sheets></workbook>`;
  const rels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Target="worksheets/sheet1.xml" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet"/></Relationships>`;
  return zipStore([
    { name: 'xl/workbook.xml', data: Buffer.from(workbook) },
    { name: 'xl/_rels/workbook.xml.rels', data: Buffer.from(rels) },
    { name: 'xl/worksheets/sheet1.xml', data: Buffer.from(sheet) },
  ]);
}

export const TEST_HEADERS = [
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

export function orderRow(overrides: Record<string, string> = {}): string[] {
  const base: Record<string, string> = {
    'ID pesanan': '900000000000000001',
    'ID SKU': '800000000000000001',
    'Nama produk': 'Produk Uji',
    'ID produk': '700000000000000001',
    Harga: '100.000',
    'Produk terjual': '1',
    'Produk yang dikembalikan dananya': '0',
    'Nama toko': 'toko uji',
    'Kode toko': 'TKO1',
    'Jenis pesanan': 'Pesanan iklan toko',
    'Jenis Konten': 'LIVE',
    'ID Konten': '600000000000000001',
    'Status penyelesaian pembayaran pesanan': 'Sudah dibayar',
    GMV: '150.000',
    'Komisi standar': '3.000',
    'Komisi Iklan Toko': '',
    'Total penghasilan akhir': '3.000',
    'Tanggal pesanan': '10/12/2026 08:30:00',
    'Tanggal penyelesaian pembayaran komisi': '17/12/2026 10:00:00',
    'Perkiraan acuan komisi': '3.000',
  };
  Object.assign(base, overrides);
  return TEST_HEADERS.map((h) => base[h] ?? '');
}
