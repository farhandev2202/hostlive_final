import { chromium } from 'playwright-core';

const browser = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true });
const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const sizes = [390, 768, 1024, 1440];
const pages = ['/host', '/host/riwayat', '/host/performa'];
try {
  for (const width of sizes) {
    const context = await browser.newContext({ viewport: { width, height: 900 } });
    const page = await context.newPage();
    page.on('pageerror', error => console.error('pageerror', error.message));
    page.on('console', message => { if (message.type() === 'error') console.error('console', message.text()); });
    const login = await context.request.post(`${base}/api/auth/login`, {
      data: { username: process.env.HOST_USER || 'frisya', password: process.env.HOST_PASSWORD || '' },
    });
    if (!login.ok()) throw new Error(`Login pemeriksaan gagal: HTTP ${login.status()}`);
    for (const path of pages) {
      await page.goto(`${base}${path}`, { waitUntil: 'networkidle' });
      await page.waitForFunction(() => !document.body.innerText.includes('Memuat studio') && !document.body.innerText.includes('Memuat data'), null, { timeout: 15000 });
      const result = await page.evaluate(() => ({
        overflow: Math.max(0, document.documentElement.scrollWidth - innerWidth),
        sidebarTransform: getComputedStyle(document.querySelector('#host-sidebar')).transform,
        menuToggle: getComputedStyle(document.querySelector('.host-menu-toggle')).display,
      }));
      console.log(width, path, result);
      if (result.overflow > 0) console.log('wide elements', await page.evaluate(() => [...document.querySelectorAll('body *')].filter(el => el.getBoundingClientRect().right > innerWidth + 1 && getComputedStyle(el).position !== 'fixed').slice(0, 12).map(el => ({ tag: el.tagName, className: String(el.className).slice(0, 90), left: Math.round(el.getBoundingClientRect().left), right: Math.round(el.getBoundingClientRect().right), marginLeft: getComputedStyle(el).marginLeft, width: getComputedStyle(el).width }))));
      if (result.overflow > 0) throw new Error(`Horizontal overflow: ${width} ${path}`);
      if (path === '/host' && width < 1200) {
        await page.getByRole('button', { name: 'Buka navigasi host' }).click();
        await page.locator('#host-sidebar').waitFor({ state: 'visible' });
        if (!(await page.getByRole('link', { name: 'Riwayat Live' }).isVisible())) throw new Error('Menu host tidak terbuka.');
        await page.keyboard.press('Escape');
        if (await page.getByRole('button', { name: 'Tutup navigasi host' }).count()) throw new Error('Menu host tidak tertutup dengan Escape.');
      }
      if ([390, 768, 1440].includes(width)) {
        await page.screenshot({ path: `.taste-skill/shots/host-${width}-${path.replaceAll('/', '-') || 'home'}.png`, fullPage: true });
      }
    }
    await context.close();
  }
} finally {
  await browser.close();
}
