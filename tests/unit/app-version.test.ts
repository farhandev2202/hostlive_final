import { describe, expect, it } from 'vitest';
import { APP_VERSION, isNewerVersion } from '@/lib/app-version';

describe('perbandingan versi aplikasi', () => {
  it('memakai versi package.json sebagai versi awal', () => {
    expect(APP_VERSION).toBe('1.0.1');
  });

  it('mendeteksi rilis yang lebih baru', () => {
    expect(isNewerVersion('v1.0.1', '1.0.0')).toBe(true);
    expect(isNewerVersion('1.1.0', '1.0.9')).toBe(true);
    expect(isNewerVersion('2.0.0', '1.99.99')).toBe(true);
    expect(isNewerVersion('1.0.10', '1.0.2')).toBe(true);
  });

  it('tidak menganggap versi sama atau lebih lama sebagai pembaruan', () => {
    expect(isNewerVersion('v1.0.0', '1.0.0')).toBe(false);
    expect(isNewerVersion('1.0', '1.0.0')).toBe(false);
    expect(isNewerVersion('0.9.9', '1.0.0')).toBe(false);
    expect(isNewerVersion('1.0.0-rc.1', '1.0.0')).toBe(false);
    expect(isNewerVersion('bukan-versi', '1.0.0')).toBe(false);
  });
});
