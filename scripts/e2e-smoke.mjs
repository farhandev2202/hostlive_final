/**
 * Browser smoke test with two accounts at the same time (admin + host):
 * host starts Fulltime -> admin sees it and starts a backup -> admin stops backup ->
 * host stops live and fills viewers. Run while `npm run start` is up.
 */
import { chromium } from 'playwright-core';

const BASE = process.env.BASE_URL || 'http://127.0.0.1:3000';
const OUT = '.taste-skill/shots';
const browser = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true });
const errors = [];

async function makePage(viewport) {
  const ctx = await browser.newContext({ viewport });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`console: ${m.text()}`); });
  return { ctx, page };
}

async function login(page, username) {
  await page.goto(`${BASE}/login`, { waitUntil: 'networkidle' });
  await page.fill('#username', username);
  await page.fill('#password', process.env.DEMO_PASSWORD || 'hostlive2026');
  await page.click('button[type=submit]');
  await page.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 15000 });
  await page.waitForLoadState('networkidle');
}

const admin = await makePage({ width: 1440, height: 900 });
const host = await makePage({ width: 390, height: 844 });

await login(admin.page, 'risa');
await admin.page.goto(`${BASE}/admin/studio`, { waitUntil: 'networkidle' });
await admin.page.waitForSelector('text=Monitoring', { timeout: 15000 });

await login(host.page, 'frisya');
await host.page.waitForSelector('text=Pilih studio', { timeout: 15000 });
const fulltime = host.page.getByRole('radio', { name: /Fulltime/ });
if (await fulltime.isEnabled()) await fulltime.click();
const perSession = host.page.getByRole('radio', { name: /Per Sesi/ });
if (await perSession.isEnabled()) await perSession.click();
const startBtn = host.page.getByRole('button', { name: 'Mulai Live' });
if (!(await startBtn.isEnabled())) throw new Error('Tombol Mulai Live tidak aktif pada jam ini; jalankan smoke test saat studio buka.');
await startBtn.click();
await host.page.waitForSelector('text=Live fulltime, text=Live Per Sesi', { timeout: 15000 }).catch(async () => {
  await host.page.waitForSelector('text=Selesai Live', { timeout: 15000 });
});
await host.page.waitForSelector('text=Selesai Live', { timeout: 15000 });
await host.page.screenshot({ path: `${OUT}/20-host-live.png`, fullPage: true });
console.log('host started live');

await admin.page.waitForSelector('text=Buka Detail', { timeout: 20000 });
const backupBtn = admin.page.getByRole('button', { name: 'Mulai Backup' });
await backupBtn.waitFor({ timeout: 20000 });
await backupBtn.click();
await admin.page.waitForSelector('text=Backup aktif', { timeout: 20000 });
await admin.page.screenshot({ path: `${OUT}/21-admin-monitoring-backup.png`, fullPage: true });
console.log('admin started backup');

await host.page.waitForSelector('text=Backup aktif:', { timeout: 20000 });
await host.page.screenshot({ path: `${OUT}/22-host-live-with-backup.png`, fullPage: true });

await admin.page.getByRole('button', { name: 'Hentikan Backup' }).click();
await admin.page.waitForFunction(() => !document.body.innerText.includes('Backup aktif'), null, { timeout: 20000 });
console.log('admin stopped backup');

await host.page.waitForFunction(() => !document.body.innerText.includes('Backup aktif:'), null, { timeout: 20000 });
await host.page.getByRole('button', { name: 'Selesai Live' }).click();
await host.page.waitForSelector('#viewers-after-stop', { timeout: 15000 });
await host.page.fill('#viewers-after-stop', '15');
await host.page.getByRole('button', { name: 'Simpan Viewers' }).click();
await host.page.waitForSelector('text=Pilih studio', { timeout: 15000 });
await host.page.screenshot({ path: `${OUT}/23-host-after-finish.png`, fullPage: true });
console.log('host finished and submitted viewers');

await admin.page.waitForFunction(() => document.body.innerText.includes('Studio bebas'), null, { timeout: 20000 });
console.log('admin sees studio free again');

await browser.close();
console.log('E2E OK; console errors:', errors.length);
for (const e of errors) console.log(e);
if (errors.length > 0) process.exit(1);
