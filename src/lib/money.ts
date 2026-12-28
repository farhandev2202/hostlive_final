/** Parse TikTok rupiah text like "1.509.850" (dot thousands, integer rupiah). "" / "-" / "/" are empty, not zero. */
export function parseRupiah(raw: string): { ok: true; value: number | null } | { ok: false } {
  const text = raw.trim();
  if (text === '' || text === '-' || text === '/') return { ok: true, value: null };
  const cleaned = text.replace(/^Rp\.?\s*/i, '').replace(/\s/g, '');
  if (/^-?\d+$/.test(cleaned)) {
    const n = Number(cleaned);
    return Number.isSafeInteger(n) ? { ok: true, value: n } : { ok: false };
  }
  if (/^-?\d{1,3}(\.\d{3})+$/.test(cleaned)) {
    const n = Number(cleaned.replace(/\./g, ''));
    return Number.isSafeInteger(n) ? { ok: true, value: n } : { ok: false };
  }
  return { ok: false };
}

export function formatRupiah(value: number | null | undefined): string {
  if (value === null || value === undefined) return '—';
  const neg = value < 0;
  const digits = String(Math.abs(Math.trunc(value)));
  const grouped = digits.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${neg ? '-' : ''}Rp${grouped}`;
}

export function formatNumber(value: number | null | undefined): string {
  if (value === null || value === undefined) return '—';
  return String(Math.trunc(value)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}
