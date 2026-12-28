import packageJson from '../../package.json';

export const APP_VERSION: string = packageJson.version;
export const APP_REPO = 'farhandev2202/hostlive_final';
export const APP_REPO_URL = `https://github.com/${APP_REPO}`;

function parseVersion(value: string): number[] | null {
  const clean = value.trim().replace(/^v/i, '').split(/[-+]/)[0];
  if (!/^\d+(\.\d+){0,2}$/.test(clean)) return null;
  return clean.split('.').map((part) => Number(part));
}

export function isNewerVersion(latest: string, current: string): boolean {
  const a = parseVersion(latest);
  const b = parseVersion(current);
  if (!a || !b) return false;
  for (let i = 0; i < 3; i++) {
    const x = a[i] ?? 0;
    const y = b[i] ?? 0;
    if (x !== y) return x > y;
  }
  return false;
}
