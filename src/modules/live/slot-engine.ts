import { minutesToHhmm } from '@/lib/time';

export type SlotPolicy = {
  openMinute: number;
  closeMinute: number;
  earlyToleranceMin: number;
  lateToleranceMin: number;
  perSessionMinutes: number;
  allowPerSession: boolean;
  allowFulltime: boolean;
};

export type SlotDecision = {
  mode: 'per_session' | 'fulltime_only' | 'closed' | 'before_open' | 'unavailable';
  slot?: { startMinute: number; targetEndMinute: number; remainingMinutes: number };
  nextSlot?: { startMinute: number; waitUntilMinute: number };
  canStartPerSession: boolean;
  canStartFulltime: boolean;
  message: string;
};

/**
 * Decide which live type a host may start at a given WIB minute of day.
 * Per Sesi accepts clicks in [S - early, S + late] (both inclusive), capped to operating hours.
 * early + late must stay below the slot length so at most one slot is ever a candidate.
 */
export function resolveSlot(nowMinuteOfDay: number, secondInMinute: number, policy: SlotPolicy): SlotDecision {
  const nowSec = nowMinuteOfDay * 60 + Math.max(0, Math.min(59, secondInMinute));
  const openSec = policy.openMinute * 60;
  const closeSec = policy.closeMinute * 60;
  const per = policy.perSessionMinutes * 60;

  if (nowSec < openSec) {
    return {
      mode: 'before_open',
      canStartPerSession: false,
      canStartFulltime: false,
      message: `Belum buka. Studio buka pukul ${minutesToHhmm(policy.openMinute)}.`,
    };
  }
  if (nowSec >= closeSec) {
    return {
      mode: 'closed',
      canStartPerSession: false,
      canStartFulltime: false,
      message: `Studio sudah tutup pukul ${minutesToHhmm(policy.closeMinute)}.`,
    };
  }

  const slotStarts: number[] = [];
  for (let s = openSec; s + per <= closeSec; s += per) slotStarts.push(s);

  const earlySec = policy.earlyToleranceMin * 60;
  const lateSec = policy.lateToleranceMin * 60;
  const currentSlot = slotStarts.find((s) => nowSec >= s - earlySec && nowSec <= s + lateSec);

  if (currentSlot !== undefined) {
    const startMinute = currentSlot / 60;
    const targetEndMinute = (currentSlot + per) / 60;
    const remainingMinutes = Math.ceil((currentSlot + per - nowSec) / 60);
    if (policy.allowPerSession) {
      return {
        mode: 'per_session',
        slot: { startMinute, targetEndMinute, remainingMinutes },
        canStartPerSession: true,
        canStartFulltime: policy.allowFulltime,
        message: `Slot ${minutesToHhmm(startMinute)}–${minutesToHhmm(targetEndMinute)}. Target selesai ${minutesToHhmm(targetEndMinute)}, sisa ${remainingMinutes} menit.`,
      };
    }
    return {
      mode: policy.allowFulltime ? 'fulltime_only' : 'unavailable',
      canStartPerSession: false,
      canStartFulltime: policy.allowFulltime,
      message: policy.allowFulltime ? 'Per Sesi tidak aktif di studio ini.' : 'Tidak ada tipe live yang aktif di studio ini.',
    };
  }

  const nextStart = slotStarts.find((s) => s - earlySec > nowSec);
  const nextSlot =
    nextStart !== undefined
      ? { startMinute: nextStart / 60, waitUntilMinute: (nextStart - earlySec) / 60 }
      : undefined;

  if (policy.allowFulltime) {
    const tail = nextSlot
      ? `Slot berikutnya pukul ${minutesToHhmm(nextSlot.startMinute)}. Fulltime bisa dimulai sekarang, atau tunggu hingga ${minutesToHhmm(nextSlot.waitUntilMinute)}.`
      : `Tidak ada slot Per Sesi tersisa hari ini. Fulltime masih bisa dimulai sebelum pukul ${minutesToHhmm(policy.closeMinute)}.`;
    return {
      mode: 'fulltime_only',
      nextSlot,
      canStartPerSession: false,
      canStartFulltime: true,
      message: tail,
    };
  }

  return {
    mode: 'unavailable',
    nextSlot,
    canStartPerSession: false,
    canStartFulltime: false,
    message: nextSlot
      ? `Slot berikutnya pukul ${minutesToHhmm(nextSlot.startMinute)}, dapat dimulai mulai ${minutesToHhmm(nextSlot.waitUntilMinute)}.`
      : 'Tidak ada slot tersisa hari ini.',
  };
}

/** Slot keys of every nominal Per Sesi slot that fits inside operating hours. */
export function validSlotStarts(policy: Pick<SlotPolicy, 'openMinute' | 'closeMinute' | 'perSessionMinutes'>): number[] {
  const out: number[] = [];
  for (let s = policy.openMinute; s + policy.perSessionMinutes <= policy.closeMinute; s += policy.perSessionMinutes) out.push(s);
  return out;
}
