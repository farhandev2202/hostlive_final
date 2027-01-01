import { describe, expect, it } from 'vitest';
import type { AppUpdateJob } from '@/lib/app-update';
import { reconcileUpdateJob, UPDATE_STALE_MS } from '@/lib/app-update-runner';

const runningJob: AppUpdateJob = {
  status: 'running',
  phase: 'membangun aplikasi',
  message: 'Sedang membangun aplikasi...',
  fromVersion: '1.0.0',
  toVersion: '1.0.1',
  startedAt: 1_000_000,
  finishedAt: null,
  logPath: null,
};

describe('status pembaruan yang macet', () => {
  it('menandai job running yang basi sebagai gagal', () => {
    const mtimeMs = 5_000_000;
    const nowMs = mtimeMs + UPDATE_STALE_MS + 1;
    const job = reconcileUpdateJob({ ...runningJob }, mtimeMs, nowMs);
    expect(job?.status).toBe('failed');
    expect(job?.message).toBe('Pembaruan terputus atau tidak selesai.');
    expect(job?.finishedAt).toBe(mtimeMs + UPDATE_STALE_MS);
  });

  it('membiarkan job running yang masih baru tetap berjalan', () => {
    const mtimeMs = 5_000_000;
    const nowMs = mtimeMs + UPDATE_STALE_MS;
    const job = reconcileUpdateJob({ ...runningJob }, mtimeMs, nowMs);
    expect(job?.status).toBe('running');
    expect(job?.message).toBe(runningJob.message);
    expect(job?.finishedAt).toBeNull();
  });

  it('tidak mengubah job yang sudah selesai atau gagal', () => {
    const done: AppUpdateJob = { ...runningJob, status: 'success', message: 'Berhasil.', finishedAt: 123 };
    expect(reconcileUpdateJob(done, 0, Number.MAX_SAFE_INTEGER)).toEqual(done);
  });

  it('mengembalikan null untuk job kosong', () => {
    expect(reconcileUpdateJob(null, 0, Date.now())).toBeNull();
  });
});
