import { wibParts } from '@/lib/time';

export function currentWibMonth(now = Date.now()): string {
  return wibParts(now).monthStr;
}

export function currentWibDate(now = Date.now()): string {
  return wibParts(now).dateStr;
}
