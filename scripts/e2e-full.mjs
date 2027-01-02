/**
 * Detailed browser E2E test (Playwright) for Hostlive.
 * Run against a freshly seeded database: node scripts/e2e-full.mjs (or npm run e2e:full)
 * Env: BASE_URL (default http://localhost:3100), DEMO_PASSWORD (default hostlive2026),
 *      CHROME_PATH (default: installed Google Chrome for the current platform),
 *      TMP_DIR (default: <os.tmpdir()>/hostlive-e2e).
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { chromium, request } from 'playwright-core';

const BASE = process.env.BASE_URL || 'http://localhost:3100';
const PASSWORD = process.env.DEMO_PASSWORD || 'hostlive2026';
const DEFAULT_CHROME =
  process.platform === 'win32'
    ? 'C:/Program Files/Google/Chrome/Application/chrome.exe'
    : process.platform === 'darwin'
      ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
      : '/usr/bin/google-chrome';
const CHROME = process.env.CHROME_PATH || DEFAULT_CHROME;
const TMP = process.env.TMP_DIR || path.join(os.tmpdir(), 'hostlive-e2e');
const SHOTS = '.taste-skill/shots';
fs.mkdirSync(SHOTS, { recursive: true });
fs.mkdirSync(TMP, { recursive: true });

const errors = [];
let checks = 0;
function ok(message) {
  checks += 1;
  console.log(`OK ${checks} - ${message}`);
}
function attachErrors(page, label) {
  page.on('pageerror', (e) => errors.push(`[${label}] pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() !== 'error') return;
    if (/Failed to load resource: the server responded with a status of (400|401|403|409|422)\b/.test(m.text())) return;
    errors.push(`[${label}] console: ${m.text()}`);
  });
  page.on('response', (r) => {
    if (r.status() >= 500) errors.push(`[${label}] HTTP ${r.status()} ${r.url()}`);
  });
}

// ---------------------------------------------------------------- WIB helpers
const pad2 = (n) => String(n).padStart(2, '0');
function wibDate(ms = Date.now()) {
  const d = new Date(ms + 7 * 3600_000);
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
}
function wibDateTimeInput(ms) {
  const d = new Date(ms + 7 * 3600_000);
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}T${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}`;
}
function ddmmyyyy(ms) {
  const d = new Date(ms + 7 * 3600_000);
  return `${pad2(d.getUTCDate())}/${pad2(d.getUTCMonth() + 1)}/${d.getUTCFullYear()}`;
}
const MONTH_SHORT_ID = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
const MONTH_FULL_ID = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];

// ---------------------------------------------------------------- minimal xlsx (stored zip)
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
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
  for (const file of files) {
    const name = Buffer.from(file.name, 'utf8');
    const crc = crc32(file.data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(0, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(file.data.length, 18);
    local.writeUInt32LE(file.data.length, 22);
    local.writeUInt16LE(name.length, 26);
    locals.push(local, name, file.data);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(file.data.length, 20);
    central.writeUInt32LE(file.data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, name);
    offset += 30 + name.length + file.data.length;
  }
  const cd = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(cd.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, eocd]);
}
const escXml = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const colLetters = (index) => {
  let n = index + 1;
  let out = '';
  while (n > 0) {
    out = String.fromCharCode(65 + ((n - 1) % 26)) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
};
function makeXlsx(rows) {
  const xmlRows = rows
    .map((cells, r) => `<row r="${r + 1}">${cells.map((v, c) => `<c r="${colLetters(c)}${r + 1}" t="inlineStr"><is><t xml:space="preserve">${escXml(v)}</t></is></c>`).join('')}</row>`)
    .join('');
  const sheet = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${xmlRows}</sheetData></worksheet>`;
  const workbook = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Sheet1" sheetId="1" r:id="rId1"/></sheets></workbook>';
  const rels = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Target="worksheets/sheet1.xml" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet"/></Relationships>';
  return zipStore([
    { name: 'xl/workbook.xml', data: Buffer.from(workbook) },
    { name: 'xl/_rels/workbook.xml.rels', data: Buffer.from(rels) },
    { name: 'xl/worksheets/sheet1.xml', data: Buffer.from(sheet) },
  ]);
}
const HEADERS = [
  'ID pesanan', 'ID SKU', 'Nama produk', 'ID produk', 'Harga', 'Produk terjual', 'Produk yang dikembalikan dananya',
  'Nama toko', 'Kode toko', 'Jenis pesanan', 'Jenis Konten', 'ID Konten', 'Status penyelesaian pembayaran pesanan',
  'GMV', 'Komisi standar', 'Komisi Iklan Toko', 'Total penghasilan akhir', 'Tanggal pesanan',
  'Tanggal penyelesaian pembayaran komisi', 'Perkiraan acuan komisi',
];
function orderRow(o) {
  const base = {
    'ID SKU': '8001', 'Nama produk': 'Produk', 'ID produk': '7001', Harga: '100.000', 'Produk terjual': '1',
    'Produk yang dikembalikan dananya': '0', 'Nama toko': 'Toko E2E', 'Kode toko': 'TKO1', 'Jenis pesanan': 'Pesanan iklan toko',
    'Jenis Konten': 'LIVE', 'ID Konten': '6001', 'Status penyelesaian pembayaran pesanan': 'Sudah dibayar',
    GMV: '100.000', 'Komisi standar': '1.000', 'Komisi Iklan Toko': '', 'Total penghasilan akhir': '1.000',
    'Tanggal pesanan': '01/12/2026 08:00:00', 'Tanggal penyelesaian pembayaran komisi': '02/12/2026 08:00:00', 'Perkiraan acuan komisi': '1.000',
  };
  Object.assign(base, o);
  return HEADERS.map((h) => base[h] ?? '');
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function makePage(browser, label, viewport) {
  const ctx = await browser.newContext({ baseURL: BASE, viewport });
  const page = await ctx.newPage();
  attachErrors(page, label);
  return { ctx, page };
}
async function login(page, username, password = PASSWORD) {
  await page.goto('/login', { waitUntil: 'networkidle' });
  await page.fill('#username', username);
  await page.fill('#password', password);
  await page.click('button[type=submit]');
  await page.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 15000 });
  await page.waitForLoadState('networkidle');
}
async function dialog(page) {
  const dlg = page.getByRole('dialog');
  await dlg.waitFor({ state: 'visible', timeout: 10000 });
  return dlg;
}
async function saveFinanceModal(page, dlg) {
  const done = page.waitForResponse((r) => r.url().includes('/api/finance?') && r.request().method() === 'GET' && r.ok(), { timeout: 15000 });
  await dlg.getByRole('button', { name: 'Simpan' }).click();
  await dlg.waitFor({ state: 'detached', timeout: 15000 });
  await done;
}

const browser = await chromium.launch({ executablePath: CHROME, headless: true });
const anon = await request.newContext({ baseURL: BASE });
const adminCtxHolder = {};
const hostCtxHolder = {};
try {
  // ------------------------------------------------------------ Phase 0: auth & guards
  {
    const anonPage = await (await browser.newContext({ baseURL: BASE })).newPage();
    await anonPage.goto('/host', { waitUntil: 'networkidle' });
    await anonPage.waitForURL(/\/login/, { timeout: 10000 });
    assert.equal(new URL(anonPage.url()).pathname, '/login');
    ok('unauthenticated /host redirects to /login');

    const res = await anon.get('/api/orders');
    assert.equal(res.status(), 401);
    assert.equal((await res.json()).error.code, 'UNAUTHENTICATED');
    ok('unauthenticated admin API returns 401');

    await anonPage.goto('/login', { waitUntil: 'networkidle' });
    await anonPage.fill('#username', 'risa');
    await anonPage.fill('#password', 'salah-password');
    await anonPage.click('button[type=submit]');
    await anonPage.getByText('Username atau kata sandi salah.').waitFor({ timeout: 10000 });
    ok('wrong password shows error and stays on login');
    await anonPage.close();
  }

  // ------------------------------------------------------------ Admin setup
  const admin = await makePage(browser, 'admin', { width: 1440, height: 900 });
  adminCtxHolder.ctx = admin.ctx;
  adminCtxHolder.page = admin.page;
  const page = admin.page;
  await login(page, 'risa');
  await page.waitForSelector('text=GMV aktual ·', { timeout: 15000 });
  ok('admin login lands on dashboard');
  const month = wibDate().slice(0, 7);
  const today = wibDate();
  const prevMonth = (() => {
    const d = new Date(Date.now() + 7 * 3600_000);
    const y = d.getUTCFullYear();
    const m = d.getUTCMonth();
    return m === 0 ? `${y - 1}-12` : `${y}-${pad2(m)}`;
  })();
  const prevMonthLabel = (() => {
    const [y, m] = prevMonth.split('-').map(Number);
    return `${MONTH_FULL_ID[m - 1]} ${y}`;
  })();

  await page.goto('/admin/pengaturan', { waitUntil: 'networkidle' });
  await page.waitForSelector('text=Target GMV per host', { timeout: 15000 });
  const studioName = `E2E Studio ${Date.now().toString().slice(-5)}`;

  const addStudio = page.locator('section[aria-label="Tambah studio"]');
  await addStudio.locator('#new-studio-name').fill(studioName);
  await addStudio.locator('#new-studio-open').selectOption('0');
  await addStudio.locator('#new-studio-close').selectOption('1440');
  await addStudio.locator('#new-studio-dur').fill('60');
  const studioHosts = addStudio.locator('fieldset', { hasText: 'Host yang diizinkan' });
  await studioHosts.locator('label', { hasText: 'Frisya' }).locator('input').check();
  await studioHosts.locator('label', { hasText: 'Risa' }).locator('input').check();
  await addStudio.getByRole('button', { name: 'Tambah Studio' }).click();
  await page.getByText(`Studio ${studioName} ditambahkan.`).waitFor({ timeout: 15000 });
  await page.getByRole('heading', { name: studioName }).waitFor();
  ok('admin creates an all-day studio via UI');

  const addUser = page.locator('section[aria-label="Tambah pengguna"]');
  await addUser.locator('#new-user-name').fill('E2E Host');
  await addUser.locator('#new-user-username').fill('e2ehost');
  await addUser.locator('#new-user-password').fill(PASSWORD);
  await addUser.locator('fieldset', { hasText: 'Akses studio' }).locator('label', { hasText: studioName }).locator('input').check();
  await addUser.getByRole('button', { name: 'Tambah Pengguna' }).click();
  await page.getByText('Pengguna E2E Host ditambahkan.').waitFor({ timeout: 15000 });
  await page.locator('section', { hasText: 'Akun dan hak akses' }).locator('tr', { hasText: 'e2ehost' }).waitFor();
  ok('admin creates a new host user via UI');

  await page.getByLabel('Target GMV Frisya').fill('1000000');
  await page.getByRole('button', { name: 'Simpan Target' }).click();
  await page.getByText(`Target ${month} tersimpan.`).waitFor({ timeout: 15000 });
  ok('admin saves monthly GMV target');
  await page.getByText('Tambah studio').first().waitFor();
  ok('audit trail shows the studio creation');

  const settingsRes = await page.request.get('/api/settings');
  assert.equal(settingsRes.status(), 200);
  const settings = (await settingsRes.json()).data;
  const studio = settings.studios.find((s) => s.name === studioName);
  assert.ok(studio, 'new studio visible in settings API');
  const frisya = settings.users.find((u) => u.username === 'frisya');
  assert.ok(frisya, 'frisya exists');

  // Supplier + sample -> finance asset
  await page.goto('/admin/supplier', { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: 'Tambah supplier' }).click();
  {
    const dlg = await dialog(page);
    await dlg.locator('#supplier-name').fill('Supplier E2E');
    await dlg.locator('#supplier-phone').fill('08123456789');
    await dlg.locator('#supplier-address').fill('Jl. Uji E2E No. 1');
    await dlg.getByRole('button', { name: 'Simpan' }).click();
    await dlg.waitFor({ state: 'detached' });
  }
  await page.getByText('Supplier ditambahkan.').waitFor();
  await page.locator('tr', { hasText: 'Supplier E2E' }).getByRole('button', { name: 'Detail' }).click();
  const drawer = await dialog(page);
  await drawer.getByRole('button', { name: 'Tambah sample' }).click();
  {
    const sampleDlg = page.getByRole('dialog').filter({ has: page.getByRole('heading', { name: 'Tambah sample' }) });
    await sampleDlg.waitFor();
    await sampleDlg.locator('#supplier-name').fill('Sample E2E');
    await sampleDlg.locator('#supplier-bookValue').fill('50000');
    await sampleDlg.locator('#sample-ownership').selectOption('owned');
    await sampleDlg.getByRole('button', { name: 'Simpan' }).click();
    await sampleDlg.waitFor({ state: 'detached' });
  }
  await page.getByText('Sample ditambahkan dan tercatat di Keuangan → Aset.').waitFor();
  await drawer.getByText('Sample E2E').waitFor();
  await drawer.getByRole('button', { name: 'Tutup', exact: true }).click();
  await drawer.waitFor({ state: 'detached' });
  ok('admin adds supplier and sample linked to finance asset');

  // ------------------------------------------------------------ Host live flow
  const host = await makePage(browser, 'host', { width: 390, height: 844 });
  hostCtxHolder.ctx = host.ctx;
  hostCtxHolder.page = host.page;
  const hpage = host.page;

  await login(hpage, 'frisya');
  await hpage.waitForSelector('text=Pilih studio', { timeout: 15000 });
  // host cannot use admin routes/APIs
  const hostAdminApi = await hpage.request.get('/api/settings');
  assert.equal(hostAdminApi.status(), 403);
  ok('host account is rejected from admin API (403)');
  await hpage.getByRole('button', { name: new RegExp(studioName) }).click();
  const fulltimeRadio = hpage.getByRole('radio', { name: /Fulltime/ });
  await fulltimeRadio.waitFor();
  assert.ok(await fulltimeRadio.isEnabled(), 'Fulltime must be available in the all-day studio');
  await fulltimeRadio.click();
  await hpage.getByRole('button', { name: 'Mulai Live' }).click();
  await hpage.getByRole('button', { name: 'Selesai Live' }).waitFor({ timeout: 15000 });
  ok('host starts a Fulltime session via mobile UI');

  await page.goto('/admin/studio', { waitUntil: 'networkidle' });
  await page.waitForSelector('text=Monitoring', { timeout: 15000 });
  const studioCard = page.locator(`section[aria-label="Studio ${studioName}"]`);
  await studioCard.getByText('Frisya').waitFor({ timeout: 25000 });
  await studioCard.getByRole('button', { name: 'Mulai Backup' }).waitFor({ timeout: 15000 });
  await studioCard.getByRole('button', { name: 'Mulai Backup' }).click();
  await page.getByText('Backup dimulai.').waitFor({ timeout: 15000 });
  await studioCard.getByText('Backup aktif').waitFor({ timeout: 20000 });
  ok('admin sees the live studio and starts a backup');
  await hpage.getByText('Backup aktif:').waitFor({ timeout: 25000 });
  ok('host sees the active backup');

  await studioCard.getByRole('button', { name: 'Hentikan Backup' }).click();
  await page.waitForFunction((name) => {
    const el = document.querySelector(`section[aria-label="Studio ${name}"]`);
    return Boolean(el && !el.innerText.includes('Backup aktif'));
  }, studioName, { timeout: 20000 });
  ok('admin stops the backup');
  await hpage.getByText('Backup aktif:').waitFor({ state: 'detached', timeout: 25000 });
  ok('host poll reflects backup end');

  // Order time must be inside the live window and after the backup.
  const orderMs = Date.now();
  await sleep(1300);
  await hpage.getByRole('button', { name: 'Selesai Live' }).click();
  await hpage.locator('#viewers-after-stop').waitFor({ timeout: 15000 });
  await hpage.getByRole('button', { name: 'Simpan Viewers' }).click();
  await hpage.getByText('Isi jumlah viewers dengan bilangan bulat 0 atau lebih. Kolom kosong tidak dianggap nol.').waitFor();
  ok('empty viewers is rejected (not treated as zero)');
  await hpage.locator('#viewers-after-stop').fill('0');
  await hpage.getByRole('button', { name: 'Simpan Viewers' }).click();
  await hpage.getByRole('heading', { name: 'Pilih studio' }).waitFor({ timeout: 15000 });
  ok('host finishes live and submits viewers = 0');
  await page.waitForFunction((name) => {
    const el = document.querySelector(`section[aria-label="Studio ${name}"]`);
    return Boolean(el && el.innerText.includes('Studio bebas.'));
  }, studioName, { timeout: 25000 });
  ok('admin monitoring shows the studio free again');

  // ------------------------------------------------------------ Missed session via modal
  await page.getByRole('button', { name: 'Tambah Sesi Terlewat', exact: true }).click();
  {
    const missedDlg = page.getByRole('dialog').filter({ has: page.getByRole('heading', { name: 'Tambah sesi terlewat' }) });
    await missedDlg.waitFor();
    await missedDlg.locator('#missed-studio').selectOption(studio.id);
    await missedDlg.locator('#missed-host').selectOption('u_frisya');
    await missedDlg.locator('#missed-type').selectOption('fulltime');
    await missedDlg.locator('#missed-viewers').fill('5');
    await missedDlg.locator('#missed-start').fill(`${today}T07:00`);
    await missedDlg.locator('#missed-end').fill(`${today}T07:30`);
    await missedDlg.locator('#missed-reason').fill('host lupa menekan mulai; dikonfirmasi admin');
    await missedDlg.getByRole('button', { name: 'Simpan Sesi' }).click();
    await missedDlg.waitFor({ state: 'detached', timeout: 15000 });
  }
  const detailDrawer = await dialog(page);
  await detailDrawer.getByText(/Sesi #/).waitFor({ timeout: 15000 });
  assert.ok((await detailDrawer.innerText()).includes(studioName));
  await page.keyboard.press('Escape');
  await detailDrawer.waitFor({ state: 'detached' });
  ok('admin adds a missed session via modal and opens its detail drawer');

  // ------------------------------------------------------------ Import Excel via UI
  const ts = Date.now().toString().slice(-8);
  const orderStr = `${ddmmyyyy(orderMs)} ${(() => { const d = new Date(orderMs + 7 * 3600_000); return `${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}:${pad2(d.getUTCSeconds())}`; })()}`;
  const settleStr = `${ddmmyyyy(Date.now())} 10:00:00`;
  const rows = [
    HEADERS,
    orderRow({
      'ID pesanan': `E2EA${ts}`, 'ID SKU': `SA${ts}`, 'Nama produk': 'Produk E2E Satu', 'ID produk': 'P1',
      GMV: '150.000', 'Komisi standar': '3.000', 'Total penghasilan akhir': '3.000', 'Tanggal pesanan': orderStr,
      'Tanggal penyelesaian pembayaran komisi': settleStr, 'Perkiraan acuan komisi': '3.000',
    }),
    orderRow({
      'ID pesanan': `E2EB${ts}`, 'ID SKU': `SB${ts}`, 'Nama produk': 'Produk E2E Dua', 'ID produk': 'P2',
      'Status penyelesaian pembayaran pesanan': 'Dalam proses', GMV: '70.000', 'Komisi standar': '2.000',
      'Total penghasilan akhir': '', 'Tanggal penyelesaian pembayaran komisi': '', 'Perkiraan acuan komisi': '2.000',
      'Tanggal pesanan': orderStr,
    }),
    orderRow({
      'ID pesanan': `E2EC${ts}`, 'ID SKU': `SC${ts}`, 'Nama produk': 'Produk E2E Tiga', 'ID produk': 'P3',
      'Status penyelesaian pembayaran pesanan': 'Tidak memenuhi syarat', GMV: '50.000', 'Komisi standar': '',
      'Total penghasilan akhir': '', 'Tanggal penyelesaian pembayaran komisi': '', 'Perkiraan acuan komisi': '',
      'Tanggal pesanan': orderStr,
    }),
    orderRow({
      'ID pesanan': `E2ED${ts}`, 'ID SKU': `SD${ts}`, 'Nama produk': 'Video E2E', 'ID produk': 'P4',
      'Jenis Konten': 'Video', GMV: '20.000', 'Komisi standar': '1.000', 'Total penghasilan akhir': '1.000',
      'Tanggal pesanan': orderStr, 'Tanggal penyelesaian pembayaran komisi': settleStr, 'Perkiraan acuan komisi': '1.000',
    }),
  ];
  const xlsxPath = path.join(TMP, `e2e-orders-${ts}.xlsx`);
  fs.writeFileSync(xlsxPath, makeXlsx(rows));

  await page.goto('/admin/pesanan', { waitUntil: 'networkidle' });
  await page.getByRole('heading', { name: 'Pesanan', exact: true }).waitFor();
  await page.getByRole('button', { name: 'Impor Excel' }).click();
  {
    const dlg = await dialog(page);
    await dlg.locator('#import-studio').selectOption(studio.id);
    await dlg.locator('#import-file').setInputFiles(xlsxPath);
    await dlg.getByRole('button', { name: 'Pratinjau Perubahan' }).click();
    await dlg.getByText('Siap diproses', { exact: true }).waitFor({ timeout: 20000 });
    const previewText = await dlg.innerText();
    assert.ok(previewText.includes('4 baris data'), 'preview shows 4 data rows');
    assert.ok(previewText.includes('Validasi lolos.'), 'preview validation passes');
    await page.screenshot({ path: `${SHOTS}/e2e-01-import-preview.png`, fullPage: true });
    await dlg.getByRole('button', { name: 'Proses Impor' }).click();
    await dlg.getByText(/Impor selesai/).waitFor({ timeout: 20000 });
    assert.ok((await dlg.innerText()).includes('+4 baru'));
    await dlg.getByRole('button', { name: 'Selesai' }).click();
    await dlg.waitFor({ state: 'detached' });
  }
  await page.locator('tr', { hasText: 'Produk E2E Satu' }).waitFor({ timeout: 15000 });
  const rowSatu = page.locator('tr', { hasText: 'Produk E2E Satu' });
  const rowSatuText = await rowSatu.innerText();
  assert.ok(rowSatuText.includes('Frisya'), 'paid LIVE order is auto-attributed to Frisya');
  assert.ok(rowSatuText.includes('Rp150.000'));
  assert.ok(rowSatuText.includes('Rp3.000'));
  await page.locator('section', { hasText: 'Riwayat impor' }).getByText(path.basename(xlsxPath)).waitFor();
  ok('admin previews and commits Excel import; orders attributed and history recorded');

  await page.locator('#order-q').fill('Produk E2E Dua');
  await page.getByRole('button', { name: 'Terapkan' }).click();
  await page.waitForFunction(() => {
    const table = document.querySelector('table');
    return Boolean(table && table.innerText.includes('Produk E2E Dua') && table.querySelectorAll('tbody tr').length === 1);
  }, null, { timeout: 10000 });
  ok('order search filters to one row');
  await page.locator('#order-q').fill('');
  await page.getByRole('button', { name: 'Terapkan' }).click();
  await page.waitForFunction(() => {
    const table = document.querySelector('table');
    return table && table.querySelectorAll('tbody tr').length === 4;
  }, null, { timeout: 10000 });
  ok('order search filters and resets correctly');

  // ------------------------------------------------------------ Dashboard reflects numbers
  await page.goto('/admin/dashboard', { waitUntil: 'networkidle' });
  await page.getByText('GMV aktual ·').waitFor({ timeout: 15000 });
  await page.getByText('Rp220.000').first().waitFor({ timeout: 15000 });
  const dashboardText = await page.locator('body').innerText();
  assert.ok(dashboardText.includes('Rp220.000'));
  ok('dashboard shows actual GMV Rp220.000 (TMS excluded)');

  const sessionsRes = await page.request.get(`/api/admin/sessions?month=${month}`);
  assert.equal(sessionsRes.status(), 200);
  const sessionsJson = (await sessionsRes.json()).data;
  const liveSession = sessionsJson.sessions.find((s) => s.studioId === studio.id && s.source === 'live');
  assert.ok(liveSession, 'live session appears in admin sessions API');

  // ------------------------------------------------------------ Reports
  await page.goto('/admin/laporan', { waitUntil: 'networkidle' });
  await page.getByText('Kelengkapan data').waitFor({ timeout: 15000 });
  const completenessText = await page.locator('.card', { hasText: 'Kelengkapan data' }).innerText();
  assert.match(completenessText, /Pesanan belum terhubung:\s*0/);
  assert.match(completenessText, /Sesi belum diverifikasi:\s*2/);
  assert.match(completenessText, /Sesi belum selesai:\s*0/);
  await page.getByText('Rp220.000').first().waitFor();
  ok('report completeness and GMV are correct before verification');

  await page.getByRole('button', { name: 'Verifikasi yang valid' }).click();
  await page.getByText(/2 sesi diverifikasi/).waitFor({ timeout: 15000 });
  await page.waitForFunction(() => {
    const card = [...document.querySelectorAll('.card')].find((el) => el.innerText.includes('Kelengkapan data'));
    return card && /Sesi belum diverifikasi:\s*0/.test(card.innerText);
  }, null, { timeout: 15000 });
  ok('bulk verify marks both sessions verified');

  await page.getByRole('tab', { name: 'Performa Host' }).click();
  await page.getByText('Klik nama host untuk membuka detail.').waitFor();
  const hostTableText = await page.locator('table').first().innerText();
  assert.ok(hostTableText.includes('Frisya') && hostTableText.includes('Rp220.000'));
  await page.getByRole('button', { name: /Frisya/ }).first().click();
  {
    const dlg = await dialog(page);
    await dlg.getByText('Pencapaian target bulanan').waitFor();
    const text = await dlg.innerText();
    assert.ok(text.includes('Rp1.000.000'), 'target is shown in host drawer');
    assert.ok(text.includes('Rp220.000'), 'achieved GMV is shown in host drawer');
    await page.keyboard.press('Escape');
    await dlg.waitFor({ state: 'detached' });
  }
  ok('host report tab and host detail drawer show target & GMV');

  await page.getByRole('tab', { name: 'Performa Studio' }).click();
  await page.getByText('Heatmap jam produktif').waitFor();
  assert.ok((await page.locator('body').innerText()).includes(studioName));
  await page.getByRole('tab', { name: 'Produk & Toko' }).click();
  await page.getByText('Berdasarkan produk', { exact: true }).waitFor();
  let bodyText = await page.locator('body').innerText();
  assert.ok(bodyText.includes('Produk E2E Satu') && bodyText.includes('Rp150.000'));
  await page.getByRole('button', { name: 'Berdasarkan Toko' }).click();
  await page.getByText('Toko E2E').first().waitFor();
  assert.ok((await page.locator('body').innerText()).includes('Rp220.000'));
  ok('product & shop report tabs show expected rows');

  await page.getByRole('tab', { name: 'Produk per Host' }).click();
  await page.getByText('Pilih host untuk melihat produk yang terjual.').waitFor();
  bodyText = await page.locator('body').innerText();
  assert.ok(bodyText.includes('Produk E2E Satu') && bodyText.includes('Produk E2E Dua'));
  ok('product-per-host tab lists products');

  await page.getByRole('tab', { name: 'Rekap Harian' }).click();
  await page.getByText('Klik tanggal untuk melihat rincian seluruh host.').waitFor();
  const d = new Date(Date.now() + 7 * 3600_000);
  const dateLabel = `${d.getUTCDate()} ${MONTH_SHORT_ID[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
  await page.getByRole('button', { name: new RegExp(dateLabel) }).click();
  {
    const dlg = await dialog(page);
    await dlg.getByText(/Rekap /).waitFor();
    assert.ok((await dlg.innerText()).includes('Frisya'));
    await page.keyboard.press('Escape');
    await dlg.waitFor({ state: 'detached' });
  }
  ok('daily recap modal opens with host detail');

  const exportRes = await page.request.get(`/api/reports/export?month=${month}`);
  assert.equal(exportRes.status(), 200);
  assert.ok((exportRes.headers()['content-type'] || '').includes('spreadsheetml.sheet'));
  assert.ok((exportRes.headers()['content-disposition'] || '').includes(`laporan-hostlive-${month}.xlsx`));
  const exportBuf = await exportRes.body();
  assert.ok(exportBuf.length > 1500 && exportBuf[0] === 0x50 && exportBuf[1] === 0x4b);
  ok('report export returns a valid xlsx');

  // ------------------------------------------------------------ Finance flows
  await page.goto('/admin/keuangan', { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: 'Laba Rugi', exact: true }).waitFor({ timeout: 15000 });
  await page.screenshot({ path: `${SHOTS}/e2e-02-finance-start.png`, fullPage: true });

  await page.getByRole('button', { name: 'Buku Kas', exact: true }).click();
  await page.getByRole('button', { name: 'Tambah rekening' }).click();
  {
    const dlg = await dialog(page);
    await dlg.locator('input[name="name"]').fill('Rekening E2E');
    await dlg.locator('input[name="bankName"]').fill('Bank Uji');
    await dlg.locator('input[name="openingMonth"]').fill(prevMonth);
    await dlg.locator('input[name="openingBalance"]').fill('1000000');
    await saveFinanceModal(page, dlg);
  }
  await page.locator('select[aria-label="Pilih rekening buku kas"] option', { hasText: 'Rekening E2E' }).waitFor({ state: 'attached' });
  assert.match(
    await page.locator('section.card', { hasText: 'Saldo awal, mutasi masuk dan keluar' }).innerText(),
    /Saldo awal\s+Rp1\.000\.000/,
  );
  ok('finance: create bank account with opening balance Rp1.000.000');

  await page.getByRole('button', { name: 'Aset', exact: true }).click();
  await page.getByRole('button', { name: 'Tambah aset' }).click();
  {
    const dlg = await dialog(page);
    await dlg.locator('input[name="name"]').fill('Meja E2E');
    await dlg.locator('select[name="category"]').selectOption('fixed');
    await dlg.locator('select[name="ownership"]').selectOption('owned');
    await dlg.locator('input[name="bookValue"]').fill('500000');
    await dlg.locator('input[name="note"]').fill('aset uji');
    await saveFinanceModal(page, dlg);
  }
  await page.locator('tr', { hasText: 'Meja E2E' }).waitFor();
  await page.locator('tr', { hasText: 'Sample E2E' }).waitFor();
  ok('finance: asset + supplier sample appear in Aset');

  await page.getByRole('button', { name: 'Operasional', exact: true }).click();
  await page.getByRole('button', { name: 'Catat pengeluaran' }).click();
  {
    const dlg = await dialog(page);
    await dlg.locator('select[name="category"]').selectOption('Operasional');
    await dlg.locator('select[name="accountId"]').selectOption({ label: 'Rekening E2E' });
    await dlg.locator('input[name="amount"]').fill('100000');
    await dlg.locator('input[name="note"]').fill('Uji listrik');
    await saveFinanceModal(page, dlg);
  }
  await page.waitForFunction(() => {
    const row = [...document.querySelectorAll('tr')].find((tr) => tr.innerText.includes('Uji listrik'));
    return row && row.innerText.includes('Operasional') && row.innerText.includes('Rp100.000');
  }, null, { timeout: 10000 });
  await page.getByRole('button', { name: 'Mutasi bank lain' }).click();
  {
    const dlg = await dialog(page);
    await dlg.locator('select[name="kind"]').selectOption('capital_in');
    await dlg.locator('select[name="toAccountId"]').selectOption({ label: 'Rekening E2E · Bank Uji' });
    await dlg.locator('input[name="amount"]').fill('50000');
    await dlg.locator('input[name="note"]').fill('Modal E2E');
    await saveFinanceModal(page, dlg);
  }
  await page.getByText('Modal E2E').waitFor();
  ok('finance: expense and bank movement recorded');

  await page.getByRole('button', { name: 'Pencairan', exact: true }).click();
  await page.getByRole('button', { name: 'Catat Pencairan' }).click();
  {
    const dlg = await dialog(page);
    await dlg.locator('select[name="studioId"]').selectOption(studio.id);
    await dlg.locator('select[name="accountId"]').selectOption({ label: 'Rekening E2E · Bank Uji' });
    await dlg.locator('input[name="gross"]').fill('200000');
    await dlg.locator('input[name="fee"]').fill('5000');
    await dlg.locator('input[name="note"]').fill('uji pencairan');
    await saveFinanceModal(page, dlg);
  }
  const wdRow = page.locator('tr', { hasText: 'Rp200.000' });
  await wdRow.waitFor();
  await wdRow.getByRole('button', { name: 'Ubah status' }).click();
  {
    const dlg = await dialog(page);
    await dlg.locator('select[name="status"]').selectOption('received');
    await dlg.locator('input[name="receivedAt"]').fill(wibDateTimeInput(Date.now()));
    await saveFinanceModal(page, dlg);
  }
  await page.waitForFunction((name) => {
    const row = [...document.querySelectorAll('tr')].find((tr) => tr.innerText.includes(name) && tr.innerText.includes('Rp200.000'));
    return row && row.innerText.includes('Diterima') && row.innerText.includes('Rp195.000');
  }, studioName, { timeout: 15000 });
  ok('finance: withdrawal created and marked Diterima (net Rp195.000)');

  await page.getByRole('button', { name: 'Laba Rugi', exact: true }).click();
  {
    const card = page.locator('section.card', { hasText: 'A. Pendapatan' });
    await card.waitFor({ timeout: 10000 });
    const text = await card.innerText();
    assert.match(text, new RegExp(`Komisi Cair ${studioName}\\s+Rp4\\.000`));
    assert.match(text, new RegExp(`Komisi Pending ${studioName}\\s+Rp2\\.000`));
    assert.match(text, /Biaya Operasional\s+Rp100\.000/);
    assert.match(text, /Biaya Penarikan\s+Rp5\.000/);
    assert.match(text, /Total Biaya Operasional\s+Rp105\.000/);
    assert.match(text, /Total Rugi Bersih\s+-Rp101\.000/);
  }
  ok('finance profit/loss: revenue Rp4.000, pending Rp2.000, expenses Rp105.000, net -Rp101.000');

  await page.getByRole('button', { name: 'Buku Kas', exact: true }).click();
  {
    const card = page.locator('section.card', { hasText: 'Saldo awal, mutasi masuk dan keluar' });
    await card.waitFor({ timeout: 10000 });
    const text = await card.innerText();
    assert.match(text, /Saldo awal\s+Rp1\.000\.000/);
    assert.match(text, /Masuk\s+Rp245\.000/);
    assert.match(text, /Keluar\s+Rp100\.000/);
    assert.match(text, /Saldo akhir\s+Rp1\.145\.000/);
    assert.ok(text.includes(`Pencairan komisi ${studioName}`));
    assert.ok(text.includes('Operasional · Uji listrik'));
    assert.ok(text.includes('Setoran modal · Modal E2E'));
  }
  ok('finance cash book: Rp1.000.000 opening + Rp245.000 in - Rp100.000 out = Rp1.145.000 closing');
  await page.screenshot({ path: `${SHOTS}/e2e-03-finance-ready.png`, fullPage: true });

  // ------------------------------------------------------------ Current month cannot be finalized until it ends
  await page.goto('/admin/laporan', { waitUntil: 'networkidle' });
  await page.getByText('Kelengkapan data').waitFor();
  await page.getByRole('button', { name: 'Finalisasi Bulan' }).click();
  {
    const dlg = await dialog(page);
    const respP = page.waitForResponse((r) => r.url().endsWith('/api/reports/finalize') && r.request().method() === 'POST');
    await dlg.getByRole('button', { name: 'Sahkan Laporan' }).click();
    const resp = await respP;
    assert.equal(resp.status(), 409);
    assert.equal((await resp.json()).error.code, 'MONTH_NOT_ENDED');
    await dlg.getByText('Bulan berjalan belum dapat ditutup.').waitFor({ timeout: 15000 });
    await dlg.getByRole('button', { name: 'Batal' }).click();
    await dlg.waitFor({ state: 'detached' });
  }
  ok('current month finalization is rejected until the month ends');

  // ------------------------------------------------------------ Previous month: missed session, finance period, verify, finalize, reopen, finalize
  await page.goto('/admin/studio', { waitUntil: 'networkidle' });
  await page.getByRole('tab', { name: 'Monitoring' }).waitFor();
  await page.getByRole('button', { name: 'Tambah Sesi Terlewat', exact: true }).click();
  {
    const missedDlg = page.getByRole('dialog').filter({ has: page.getByRole('heading', { name: 'Tambah sesi terlewat' }) });
    await missedDlg.waitFor();
    await missedDlg.locator('#missed-studio').selectOption(studio.id);
    await missedDlg.locator('#missed-host').selectOption('u_frisya');
    await missedDlg.locator('#missed-type').selectOption('fulltime');
    await missedDlg.locator('#missed-viewers').fill('7');
    await missedDlg.locator('#missed-start').fill(`${prevMonth}-15T08:00`);
    await missedDlg.locator('#missed-end').fill(`${prevMonth}-15T08:30`);
    await missedDlg.locator('#missed-reason').fill('uji finalisasi bulan sebelumnya');
    await missedDlg.getByRole('button', { name: 'Simpan Sesi' }).click();
    await missedDlg.waitFor({ state: 'detached', timeout: 15000 });
  }
  {
    const dlg = await dialog(page);
    await dlg.getByText(/Sesi #/).waitFor({ timeout: 15000 });
    await page.keyboard.press('Escape');
    await dlg.waitFor({ state: 'detached' });
  }
  ok('admin adds a missed session in the previous month');

  await page.goto('/admin/keuangan', { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: 'Laba Rugi', exact: true }).waitFor({ timeout: 15000 });
  {
    const monthInput = page.locator('input[aria-label="Periode bulan"]').first();
    const respP = page.waitForResponse((r) => r.url().includes(`/api/finance?month=${prevMonth}`) && r.request().method() === 'GET' && r.ok());
    await monthInput.fill(prevMonth);
    await respP;
  }
  await page.getByText(new RegExp(prevMonthLabel)).first().waitFor();
  await page.waitForFunction((label) => {
    const card = [...document.querySelectorAll('section.card')].find((el) => el.innerText.includes('A. Pendapatan'));
    return Boolean(card && card.innerText.includes(label) && /Total Laba Bersih\s+Rp0/.test(card.innerText));
  }, prevMonthLabel, { timeout: 10000 });
  {
    const card = page.locator('section.card', { hasText: 'A. Pendapatan' });
    assert.match(await card.innerText(), /Total Laba Bersih\s+Rp0/);
  }
  await page.getByRole('button', { name: 'Buku Kas', exact: true }).click();
  {
    await page.getByText('Belum ada mutasi kas bulan ini.').waitFor({ timeout: 10000 });
    const card = page.locator('section.card', { hasText: 'Saldo awal, mutasi masuk dan keluar' });
    const text = await card.innerText();
    assert.match(text, /Saldo awal\s+Rp1\.000\.000/);
    assert.match(text, /Saldo akhir\s+Rp1\.000\.000/);
    assert.ok(text.includes('Belum ada mutasi kas bulan ini.'), 'previous month has no cash movements');
    assert.ok(!text.includes('Modal E2E') && !text.includes('Uji listrik'), 'current-month cash entries are excluded');
  }
  ok('previous month finance shows Rp1.000.000 opening and closing with no current-month cash entries');

  const prevReportResp = page.waitForResponse((r) => r.url().includes(`/api/reports?month=${prevMonth}`) && r.request().method() === 'GET' && r.ok());
  await page.goto(`/admin/laporan?month=${prevMonth}`, { waitUntil: 'networkidle' });
  await prevReportResp;
  await page.waitForLoadState('networkidle');
  await page.getByText(new RegExp(`Kelengkapan data · ${prevMonthLabel}`)).waitFor({ timeout: 15000 });
  const prevCompleteness = await page.locator('.card', { hasText: 'Kelengkapan data' }).innerText();
  assert.match(prevCompleteness, /Sesi belum diverifikasi:\s*1/);
  await page.getByRole('button', { name: 'Verifikasi yang valid' }).click();
  await page.getByText(/1 sesi diverifikasi/).waitFor({ timeout: 15000 });
  await page.waitForFunction(() => {
    const card = [...document.querySelectorAll('.card')].find((el) => el.innerText.includes('Kelengkapan data'));
    return card && /Sesi belum diverifikasi:\s*0/.test(card.innerText);
  }, null, { timeout: 15000 });
  ok('previous month session verified');

  await page.getByRole('button', { name: 'Finalisasi Bulan' }).click();
  {
    const dlg = await dialog(page);
    const respP = page.waitForResponse((r) => r.url().endsWith('/api/reports/finalize') && r.request().method() === 'POST');
    await dlg.getByRole('button', { name: 'Sahkan Laporan' }).click();
    const resp = await respP;
    assert.equal(resp.status(), 200);
    await page.getByText(`Bulan ${prevMonth} disahkan.`).waitFor({ timeout: 15000 });
  }
  await page.getByText('Final', { exact: true }).first().waitFor({ timeout: 15000 });
  await page.getByRole('button', { name: 'Buka Kembali' }).waitFor();
  ok('previous month finalization succeeds (version 1)');

  await page.getByRole('button', { name: 'Buka Kembali' }).click();
  {
    const dlg = await dialog(page);
    await dlg.locator('#reopen-reason').fill('Koreksi uji E2E bulan sebelumnya');
    const respP = page.waitForResponse((r) => r.url().endsWith('/api/reports/finalize') && r.request().method() === 'POST');
    await dlg.getByRole('button', { name: 'Buka Kembali' }).click();
    const resp = await respP;
    assert.equal(resp.status(), 200);
    await page.getByText(`Bulan ${prevMonth} dibuka kembali.`).waitFor({ timeout: 15000 });
  }
  await page.getByRole('button', { name: 'Finalisasi Bulan' }).waitFor({ timeout: 15000 });
  ok('previous month reopen works');

  await page.getByRole('button', { name: 'Finalisasi Bulan' }).click();
  {
    const dlg = await dialog(page);
    const respP = page.waitForResponse((r) => r.url().endsWith('/api/reports/finalize') && r.request().method() === 'POST');
    await dlg.getByRole('button', { name: 'Sahkan Laporan' }).click();
    const resp = await respP;
    assert.equal(resp.status(), 200);
    await page.getByText(`Bulan ${prevMonth} disahkan.`).waitFor({ timeout: 15000 });
  }
  await page.getByRole('button', { name: 'Buka Kembali' }).waitFor({ timeout: 15000 });
  ok('previous month re-finalized (version 2)');

  // locked previous month: correction API returns MONTH_FINAL and UI shows final badge
  {
    const sessionsRes = await page.request.get(`/api/admin/sessions?month=${prevMonth}`);
    assert.equal(sessionsRes.status(), 200);
    const prevSessions = (await sessionsRes.json()).data.sessions;
    const prevSession = prevSessions.find((s) => s.studioId === studio.id && s.source === 'manual');
    assert.ok(prevSession, 'missed previous-month session is listed');
    const detailRes = await page.request.get(`/api/admin/sessions/${prevSession.id}`);
    assert.equal(detailRes.status(), 200);
    const detail = (await detailRes.json()).data;
    assert.equal(detail.monthFinal, true);
    const corrRes = await page.request.post(`/api/admin/sessions/${prevSession.id}/correction`, {
      data: { patch: { viewers: 8 }, reason: 'uji kunci', expectedVersion: detail.session.version, preview: false },
    });
    assert.equal(corrRes.status(), 409);
    assert.equal((await corrRes.json()).error.code, 'MONTH_FINAL');
    await page.goto(`/admin/studio?month=${prevMonth}&tab=history&session=${prevSession.id}`, { waitUntil: 'networkidle' });
    const dlg = await dialog(page);
    await dlg.getByText('Bulan final').first().waitFor({ timeout: 15000 });
    await page.keyboard.press('Escape');
    await dlg.waitFor({ state: 'detached' });
  }
  ok('finalized month rejects corrections and UI marks the session as final month');

  // ------------------------------------------------------------ Host history / performance / profile
  await hpage.goto('/host/riwayat', { waitUntil: 'networkidle' });
  await hpage.getByRole('heading', { name: 'Riwayat Live' }).waitFor({ timeout: 15000 });
  await hpage.getByText('Rp220.000').waitFor({ timeout: 15000 });
  const historyText = await hpage.locator('body').innerText();
  assert.ok(historyText.includes('Terverifikasi'));
  assert.ok(historyText.includes('TMS (evaluasi): 1 order'));
  assert.ok(historyText.includes('Rp50.000'));
  ok('host history shows actual GMV, TMS evaluation, and verified status');

  await hpage.goto('/host/performa', { waitUntil: 'networkidle' });
  await hpage.getByRole('heading', { name: 'Performa Saya' }).waitFor({ timeout: 15000 });
  await hpage.getByText('22% tercapai').waitFor({ timeout: 15000 });
  const perfText = await hpage.locator('body').innerText();
  assert.ok(perfText.includes('Rp1.000.000'));
  assert.ok(perfText.includes('Produk E2E Satu'));
  assert.ok(perfText.includes('Rp150.000'));
  ok('host performance shows 22% target progress and product GMV');

  await hpage.goto('/host/profil', { waitUntil: 'networkidle' });
  await hpage.getByRole('heading', { name: 'Profil Saya' }).waitFor({ timeout: 15000 });
  const pngPath = path.join(TMP, `e2e-avatar-${ts}.png`);
  fs.writeFileSync(pngPath, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64'));
  await hpage.locator('input[type=file]').setInputFiles(pngPath);
  await hpage.getByText('Foto berhasil disimpan.').waitFor({ timeout: 15000 });
  const avatarRes = await hpage.request.get('/api/profile/avatar');
  assert.equal(avatarRes.status(), 200);
  assert.equal(avatarRes.headers()['content-type'], 'image/png');
  ok('profile avatar upload and serve works');
  await hpage.getByRole('button', { name: 'Hapus foto' }).click();
  await hpage.getByText('Foto dihapus.').waitFor({ timeout: 15000 });
  ok('profile avatar delete works');

  // ------------------------------------------------------------ New user login & single studio access
  {
    const extra = await makePage(browser, 'e2ehost', { width: 390, height: 844 });
    await login(extra.page, 'e2ehost');
    await extra.page.getByRole('heading', { name: 'Pilih studio' }).waitFor({ timeout: 15000 });
    await extra.page.getByText('1 studio diizinkan').waitFor();
    await extra.page.getByRole('button', { name: new RegExp(studioName) }).waitFor();
    ok('new user can log in and sees only the assigned studio');
    await extra.ctx.close();
  }

  await page.goto(`/admin/dashboard?month=${month}`, { waitUntil: 'networkidle' });
  await page.getByText('GMV aktual ·').waitFor({ timeout: 15000 });
  await page.getByText('Rp220.000').first().waitFor({ timeout: 15000 });
  await page.screenshot({ path: `${SHOTS}/e2e-04-dashboard-final.png`, fullPage: true });

  assert.equal(errors.length, 0, `browser errors:\n${errors.join('\n')}`);
  console.log(`E2E FULL OK (${checks} checks)`);
} catch (err) {
  console.error('E2E FULL FAILED:', err?.stack || err);
  console.error('browser errors so far:', errors.length ? errors.join('\n') : '(none)');
  try {
    if (adminCtxHolder.page) await adminCtxHolder.page.screenshot({ path: `${SHOTS}/e2e-failure-admin.png`, fullPage: true });
    if (hostCtxHolder.page) await hostCtxHolder.page.screenshot({ path: `${SHOTS}/e2e-failure-host.png`, fullPage: true });
  } catch { /* ignore */ }
  process.exitCode = 1;
} finally {
  await anon.dispose();
  await browser.close();
}
