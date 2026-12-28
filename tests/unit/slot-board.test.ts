import { describe, expect, it } from 'vitest';
import { boardSlotStart } from '@/components/admin/StudioSlotBoard';

const studio = { id: 's', name: 'Studio', openMinute: 360, closeMinute: 1320, perSessionMinutes: 60 };
const session = (time: string, slotStartMinute: number | null, type: 'per_session' | 'fulltime' = 'per_session') => ({
  id: 1, studioId: 's', hostName: 'Host', type, slotStartMinute,
  actualStartMs: Date.parse(`2026-12-12T${time}:00+07:00`), actualEndMs: null,
  status: 'done' as const, backups: [],
});

describe('papan slot studio', () => {
  it('menempatkan sesi tepat satu kali pada slot nominal yang valid', () => {
    expect(boardSlotStart(studio, session('08:12', 480))).toBe(480);
  });
  it('menempatkan slot lama yang meleset menurut jam mulai aktual', () => {
    expect(boardSlotStart(studio, session('08:10', 490))).toBe(480);
    expect(boardSlotStart(studio, session('10:45', null, 'fulltime'))).toBe(600);
  });
  it('memisahkan sesi yang mulai di luar jam studio', () => {
    expect(boardSlotStart(studio, session('03:30', 210))).toBeNull();
  });
});
