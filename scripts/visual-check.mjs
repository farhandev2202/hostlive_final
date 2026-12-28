import { chromium } from 'playwright-core';
import fs from 'node:fs';

const BASE = process.env.BASE_URL || 'http://127.0.0.1:3000';
const OUT = '.taste-skill/shots';
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';

const browser = await chromium.launch({ executablePath: CHROME, headless: true });
const errors = [];

async function shoot(context, name, url, action) {
  const page = await context.newPage();
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`[${name}] console: ${m.text()}`); });
  page.on('pageerror', (e) => errors.push(`[${name}] pageerror: ${e.message}`));
  await page.goto(BASE + url, { waitUntil: 'networkidle' });
  await page.waitForTimeout(700);
  if (action) await action(page);
  await page.screenshot({ path: `${OUT}/${name}.png`, fullPage: true });
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  console.log(name, 'overflowX', overflow);
  await page.close();
}

async function login(page, user) {
  await page.fill('#username', user);
  await page.fill('#password', process.env.DEMO_PASSWORD || 'hostlive2026');
  await page.click('button[type=submit]');
  await page.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 15000 });
  await page.waitForLoadState('networkidle');
}

const desktop = await browser.newContext({ viewport: { width: 1440, height: 900 } });
await shoot(desktop, '01-login', '/login');
{
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errors.push(`[admin login] ${e.message}`));
  await p.goto(BASE + '/login', { waitUntil: 'networkidle' });
  await login(p, 'risa');
  await p.waitForSelector('text=GMV aktual ·', { timeout: 15000 });
  await p.waitForTimeout(500);
  await p.screenshot({ path: `${OUT}/02-dashboard.png`, fullPage: true });
  await p.goto(BASE + '/admin/studio', { waitUntil: 'networkidle' });
  await p.waitForTimeout(800);
  await p.screenshot({ path: `${OUT}/03-studio-monitoring.png`, fullPage: true });
  await p.goto(BASE + '/admin/studio?session=1', { waitUntil: 'networkidle' });
  await p.waitForSelector('[role=dialog]', { timeout: 8000 }).catch(() => {});
  await p.waitForTimeout(700);
  await p.screenshot({ path: `${OUT}/04-session-detail.png`, fullPage: false });
  await p.keyboard.press('Escape');
  await p.goto(BASE + '/admin/studio?tab=review', { waitUntil: 'networkidle' });
  await p.waitForSelector('text=Perlu keputusan admin', { timeout: 15000 });
  await p.waitForTimeout(600);
  await p.screenshot({ path: `${OUT}/05-review.png`, fullPage: true });
  await p.goto(BASE + '/admin/pesanan', { waitUntil: 'networkidle' });
  await p.waitForSelector('table', { timeout: 15000 });
  await p.waitForTimeout(700);
  await p.screenshot({ path: `${OUT}/06-pesanan.png`, fullPage: true });
  await p.goto(BASE + '/admin/laporan', { waitUntil: 'networkidle' });
  await p.waitForTimeout(400);
  await p.waitForSelector('text=Kelengkapan data', { timeout: 15000 });
  await p.waitForTimeout(700);
  await p.screenshot({ path: `${OUT}/07-laporan.png`, fullPage: true });
  await p.goto(BASE + '/admin/keuangan', { waitUntil: 'networkidle' });
  await p.waitForTimeout(400);
  await p.waitForSelector('text=Kas Bank', { timeout: 15000 });
  await p.waitForTimeout(600);
  await p.screenshot({ path: `${OUT}/08-keuangan.png`, fullPage: true });
  await p.goto(BASE + '/admin/pengaturan', { waitUntil: 'networkidle' });
  await p.waitForSelector('text=Target GMV per host', { timeout: 15000 });
  await p.waitForTimeout(500);
  await p.screenshot({ path: `${OUT}/09-pengaturan.png`, fullPage: true });
  await ctx.close();
}

const mobile = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
{
  const p = await mobile.newPage();
  p.on('pageerror', (e) => errors.push(`[host] ${e.message}`));
  await p.goto(BASE + '/login', { waitUntil: 'networkidle' });
  await p.screenshot({ path: `${OUT}/10-login-mobile.png`, fullPage: true });
  await login(p, 'sofa');
  await p.waitForSelector('text=Pilih studio', { timeout: 15000 });
  await p.waitForTimeout(600);
  await p.screenshot({ path: `${OUT}/11-host-home.png`, fullPage: true });
  await p.goto(BASE + '/host/riwayat', { waitUntil: 'networkidle' });
  await p.waitForTimeout(500);
  await p.screenshot({ path: `${OUT}/12-host-riwayat.png`, fullPage: true });
  await p.goto(BASE + '/host/performa', { waitUntil: 'networkidle' });
  await p.waitForTimeout(500);
  await p.screenshot({ path: `${OUT}/13-host-performa.png`, fullPage: true });
  await p.close();
}

await browser.close();
fs.writeFileSync(`${OUT}/errors.txt`, errors.join('\n'));
console.log('errors:', errors.length);
for (const e of errors) console.log(e);
