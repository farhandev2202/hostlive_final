export const WIB_OFFSET_MS = 7 * 60 * 60 * 1000;
export const DAY_MS = 24 * 60 * 60 * 1000;
export const MINUTE_MS = 60 * 1000;

const MONTHS_ID = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
const DAYS_ID = ['Min', 'Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab'];

const pad2 = (n: number) => String(n).padStart(2, '0');

export function wibParts(ms: number) {
  const d = new Date(ms + WIB_OFFSET_MS);
  const year = d.getUTCFullYear();
  const month = d.getUTCMonth() + 1;
  const day = d.getUTCDate();
  const hour = d.getUTCHours();
  const minute = d.getUTCMinutes();
  const second = d.getUTCSeconds();
  return {
    year,
    month,
    day,
    hour,
    minute,
    second,
    weekday: d.getUTCDay(),
    minuteOfDay: hour * 60 + minute,
    secondOfMinute: second,
    dateStr: `${year}-${pad2(month)}-${pad2(day)}`,
    monthStr: `${year}-${pad2(month)}`,
  };
}

export function wibToEpoch(dateStr: string, minuteOfDay: number, second = 0): number {
  const [y, m, d] = dateStr.split('-').map(Number);
  return Date.UTC(y, m - 1, d, 0, 0, 0) + minuteOfDay * MINUTE_MS + second * 1000 - WIB_OFFSET_MS;
}

export function businessDateOf(ms: number): string {
  return wibParts(ms).dateStr;
}

/** Split [startMs, endMs) into WIB calendar-day slices. */
export function splitByWibDay(startMs: number, endMs: number): Array<{ dateStr: string; startMs: number; endMs: number }> {
  const out: Array<{ dateStr: string; startMs: number; endMs: number }> = [];
  let cur = startMs;
  while (cur < endMs) {
    const dateStr = wibParts(cur).dateStr;
    const next = wibToEpoch(dateStr, 0) + DAY_MS;
    const stop = Math.min(endMs, next);
    out.push({ dateStr, startMs: cur, endMs: stop });
    cur = stop;
  }
  return out;
}

export function monthOf(ms: number): string {
  return wibParts(ms).monthStr;
}

export function minutesToHhmm(total: number): string {
  const normalized = ((total % 1440) + 1440) % 1440;
  return `${pad2(Math.floor(normalized / 60))}.${pad2(normalized % 60)}`;
}

export function fmtWibTime(ms: number, withSeconds = false): string {
  const p = wibParts(ms);
  return withSeconds ? `${pad2(p.hour)}.${pad2(p.minute)}.${pad2(p.second)}` : `${pad2(p.hour)}.${pad2(p.minute)}`;
}

export function fmtWibDate(ms: number, opts: { weekday?: boolean; year?: boolean } = {}): string {
  const p = wibParts(ms);
  const base = `${p.day} ${MONTHS_ID[p.month - 1]}${opts.year ? ` ${p.year}` : ''}`;
  return opts.weekday ? `${DAYS_ID[p.weekday]}, ${base}` : base;
}

export function fmtWibDateTime(ms: number): string {
  return `${fmtWibDate(ms, { year: true })} ${fmtWibTime(ms)}`;
}

export function fmtDuration(ms: number): string {
  const totalMin = Math.floor(Math.max(0, ms) / MINUTE_MS);
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  if (h === 0) return `${m} mnt`;
  return m === 0 ? `${h} jam` : `${h} jam ${m} mnt`;
}

/** HTML datetime-local value in WIB wall time. */
export function toWibInputValue(ms: number): string {
  const p = wibParts(ms);
  return `${p.dateStr}T${pad2(p.hour)}:${pad2(p.minute)}:${pad2(p.second)}`;
}

/** Parse an HTML datetime-local string as WIB wall time. Returns NaN when invalid. */
export function fromWibInputValue(value: string): number {
  const m = value.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/);
  if (!m) return NaN;
  const [, y, mo, d, h, mi, s] = m;
  const dateStr = `${y}-${mo}-${d}`;
  const minuteOfDay = Number(h) * 60 + Number(mi);
  if (minuteOfDay >= 1440) return NaN;
  return wibToEpoch(dateStr, minuteOfDay, Number(s ?? 0));
}

/** TikTok export format: DD/MM/YYYY HH:mm:ss in WIB. Returns NaN when invalid. */
export function parseDdMmYyyyHms(raw: string): number {
  const m = raw.trim().match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})[ T](\d{1,2}):(\d{2})(?::(\d{2}))?$/);
  if (!m) return NaN;
  const day = Number(m[1]);
  const month = Number(m[2]);
  const year = Number(m[3]);
  const hour = Number(m[4]);
  const minute = Number(m[5]);
  const second = Number(m[6] ?? 0);
  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59 || second > 59) return NaN;
  const probe = new Date(Date.UTC(year, month - 1, day));
  if (probe.getUTCFullYear() !== year || probe.getUTCMonth() !== month - 1 || probe.getUTCDate() !== day) return NaN;
  return wibToEpoch(`${year}-${pad2(month)}-${pad2(day)}`, hour * 60 + minute, second);
}
