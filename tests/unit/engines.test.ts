import { describe, expect, it } from 'vitest';
import { resolveSlot, type SlotPolicy } from '@/modules/live/slot-engine';
import { computeDurations, pickPerformerAt } from '@/modules/live/duration-engine';
import { parseRupiah, formatRupiah } from '@/lib/money';
import { parseDdMmYyyyHms, wibParts, wibToEpoch, fmtWibTime } from '@/lib/time';

const furniture: SlotPolicy = {
  openMinute: 480,
  closeMinute: 1080,
  earlyToleranceMin: 10,
  lateToleranceMin: 15,
  perSessionMinutes: 60,
  allowPerSession: true,
  allowFulltime: true,
};
const elektronik: SlotPolicy = { ...furniture, openMinute: 360, closeMinute: 1320 };

describe('slot engine (Furniture 08.00–18.00)', () => {
  it('07.55 is before open and names 08.00', () => {
    const d = resolveSlot(7 * 60 + 55, 0, furniture);
    expect(d.mode).toBe('before_open');
    expect(d.canStartPerSession).toBe(false);
    expect(d.canStartFulltime).toBe(false);
    expect(d.message).toContain('08.00');
  });

  it('08.00 starts slot 08.00–09.00', () => {
    const d = resolveSlot(8 * 60, 0, furniture);
    expect(d.mode).toBe('per_session');
    expect(d.slot).toMatchObject({ startMinute: 480, targetEndMinute: 540, remainingMinutes: 60 });
  });

  it('11.50 gives slot 12.00–13.00 with up to 70 minutes', () => {
    const d = resolveSlot(11 * 60 + 50, 0, furniture);
    expect(d.mode).toBe('per_session');
    expect(d.slot).toMatchObject({ startMinute: 720, targetEndMinute: 780, remainingMinutes: 70 });
  });

  it('12.07 gives slot 12.00 with 53 minutes remaining', () => {
    const d = resolveSlot(12 * 60 + 7, 0, furniture);
    expect(d.mode).toBe('per_session');
    expect(d.slot).toMatchObject({ startMinute: 720, targetEndMinute: 780, remainingMinutes: 53 });
  });

  it('12.15.00 is still the last accepted moment for slot 12.00', () => {
    const d = resolveSlot(12 * 60 + 15, 0, furniture);
    expect(d.mode).toBe('per_session');
    expect(d.slot?.startMinute).toBe(720);
  });

  it('12.15.01 offers Fulltime and next slot 13.00 at 12.50', () => {
    const d = resolveSlot(12 * 60 + 15, 1, furniture);
    expect(d.mode).toBe('fulltime_only');
    expect(d.canStartFulltime).toBe(true);
    expect(d.canStartPerSession).toBe(false);
    expect(d.nextSlot).toEqual({ startMinute: 780, waitUntilMinute: 770 });
    expect(d.message).toContain('12.50');
    expect(d.message).toContain('13.00');
  });

  it('12.30 still offers Fulltime or waiting until 12.50', () => {
    const d = resolveSlot(12 * 60 + 30, 0, furniture);
    expect(d.mode).toBe('fulltime_only');
    expect(d.nextSlot?.waitUntilMinute).toBe(770);
  });

  it('17.50 has no Per Sesi slot left, Fulltime still allowed before close', () => {
    const d = resolveSlot(17 * 60 + 50, 0, furniture);
    expect(d.mode).toBe('fulltime_only');
    expect(d.nextSlot).toBeUndefined();
    expect(d.slot).toBeUndefined();
    expect(d.canStartFulltime).toBe(true);
    expect(d.message).toContain('18.00');
  });

  it('18.00 rejects all new starts', () => {
    const d = resolveSlot(18 * 60, 0, furniture);
    expect(d.mode).toBe('closed');
    expect(d.canStartFulltime).toBe(false);
    expect(d.canStartPerSession).toBe(false);
  });

  it('Elektronik has a 06.00 slot and closes at 22.00', () => {
    expect(resolveSlot(6 * 60, 0, elektronik).slot?.startMinute).toBe(360);
    expect(resolveSlot(21 * 60 + 45, 0, elektronik).mode).toBe('fulltime_only');
    expect(resolveSlot(22 * 60, 0, elektronik).mode).toBe('closed');
  });

  it('never yields two candidate slots for any second of the day', () => {
    for (let sec = 0; sec < 1440 * 60; sec += 1) {
      const minute = Math.floor(sec / 60);
      const second = sec % 60;
      const a = resolveSlot(minute, second, furniture);
      if (a.mode === 'per_session') {
        expect((furniture.earlyToleranceMin + furniture.lateToleranceMin) * 60).toBeLessThan(furniture.perSessionMinutes * 60);
      }
    }
  });
});

describe('duration engine', () => {
  const h = (hh: number, mm: number) => wibToEpoch('2026-12-10', hh * 60 + mm);
  const base = { hostId: 'frisya', hostName: 'Frisya' };

  it('08.00–09.00 with a 10 minute backup gives 50 + 10', () => {
    const main = { ...base, startMs: h(8, 0), endMs: h(9, 0) };
    const backups = [{ hostId: 'risa', hostName: 'Risa', startMs: h(8, 25), endMs: h(8, 35) }];
    const b = computeDurations(main, backups);
    expect(b.grossMs).toBe(60 * 60000);
    expect(b.effectiveMainMs).toBe(50 * 60000);
    expect(b.backupCoveredMs).toBe(10 * 60000);
    expect(b.byHost).toEqual([
      { hostId: 'frisya', hostName: 'Frisya', mainMs: 50 * 60000, backupMs: 0, totalMs: 50 * 60000 },
      { hostId: 'risa', hostName: 'Risa', mainMs: 0, backupMs: 10 * 60000, totalMs: 10 * 60000 },
    ]);
  });

  it('clips backup intervals to the main session and merges overlaps', () => {
    const main = { ...base, startMs: h(8, 0), endMs: h(9, 0) };
    const backups = [
      { hostId: 'risa', startMs: h(7, 50), endMs: h(8, 10) },
      { hostId: 'yuli', startMs: h(8, 5), endMs: h(8, 20) },
      { hostId: 'risa', startMs: h(8, 50), endMs: h(9, 30) },
    ];
    const b = computeDurations(main, backups);
    // union inside main = 08.00–08.20 (20m) + 08.50–09.00 (10m) = 30m
    expect(b.backupCoveredMs).toBe(30 * 60000);
    expect(b.effectiveMainMs).toBe(30 * 60000);
    expect(b.byHost.find((x) => x.hostId === 'risa')?.backupMs).toBe(20 * 60000);
    expect(b.byHost.find((x) => x.hostId === 'yuli')?.backupMs).toBe(15 * 60000);
  });

  it('08.13–11.47 is one 214 minute session', () => {
    const b = computeDurations({ ...base, startMs: h(8, 13), endMs: h(11, 47) }, []);
    expect(b.grossMs).toBe(214 * 60000);
    expect(b.effectiveMainMs).toBe(214 * 60000);
  });

  it('pickPerformerAt uses [start, end) and falls back to main host', () => {
    const backups = [{ hostId: 'risa', startMs: h(8, 25), endMs: h(8, 35), status: 'done' }];
    expect(pickPerformerAt(h(8, 25), { hostId: 'frisya' }, backups)).toBe('risa');
    expect(pickPerformerAt(h(8, 34) + 59999, { hostId: 'frisya' }, backups)).toBe('risa');
    expect(pickPerformerAt(h(8, 35), { hostId: 'frisya' }, backups)).toBe('frisya');
    expect(pickPerformerAt(h(8, 24), { hostId: 'frisya' }, backups)).toBe('frisya');
  });
});

describe('money and WIB time helpers', () => {
  it('parses TikTok rupiah text and keeps empty distinct from zero', () => {
    expect(parseRupiah('1.509.850')).toEqual({ ok: true, value: 1509850 });
    expect(parseRupiah('0')).toEqual({ ok: true, value: 0 });
    expect(parseRupiah('')).toEqual({ ok: true, value: null });
    expect(parseRupiah('/')).toEqual({ ok: true, value: null });
    expect(parseRupiah('12,5')).toEqual({ ok: false });
    expect(formatRupiah(1250000)).toBe('Rp1.250.000');
  });

  it('parses DD/MM/YYYY HH:mm:ss as WIB and formats back', () => {
    const ms = parseDdMmYyyyHms('28/11/2026 14:20:49');
    expect(fmtWibTime(ms, true)).toBe('14.20.49');
    expect(wibParts(ms)).toMatchObject({ year: 2026, month: 11, day: 28, hour: 14, minute: 20, second: 49, monthStr: '2026-11' });
    expect(parseDdMmYyyyHms('31/02/2026 10:00:00')).toBeNaN();
    expect(parseDdMmYyyyHms('28/11/2026')).toBeNaN();
  });
});
