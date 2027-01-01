import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { conflict } from '@/lib/db';
import type { AppUpdateJob } from '@/lib/app-update';

const ROOT = process.cwd();
const BACKUP_DIR = path.join(ROOT, '.hostlive-backups');
const STATUS_FILE = path.join(BACKUP_DIR, 'update-status.json');
const LOG_FILE = path.join(BACKUP_DIR, 'update-log.txt');
export const UPDATE_STALE_MS = 15 * 60 * 1000;

export function reconcileUpdateJob(job: AppUpdateJob | null, mtimeMs: number, nowMs: number): AppUpdateJob | null {
  if (!job) return null;
  if (job.status !== 'running' || nowMs - mtimeMs <= UPDATE_STALE_MS) return job;
  return {
    ...job,
    status: 'failed',
    message: 'Pembaruan terputus atau tidak selesai.',
    finishedAt: mtimeMs + UPDATE_STALE_MS,
  };
}

export function getUpdateJob(): AppUpdateJob | null {
  try {
    const raw = JSON.parse(fs.readFileSync(STATUS_FILE, 'utf8')) as AppUpdateJob;
    if (!raw || typeof raw !== 'object' || typeof raw.status !== 'string') return null;
    let mtimeMs = 0;
    try {
      mtimeMs = fs.statSync(STATUS_FILE).mtimeMs;
    } catch {
      /* treat unreadable mtime as stale */
    }
    return reconcileUpdateJob(raw, mtimeMs, Date.now());
  } catch {
    return null;
  }
}

/** Starts the detached Windows updater (git pull, npm install, build, restart server). */
export function startLocalUpdate(input: { port: number; fromVersion: string; toVersion: string }): AppUpdateJob {
  fs.mkdirSync(BACKUP_DIR, { recursive: true });
  const existing = getUpdateJob();
  if (existing?.status === 'running') {
    let ageMs = 0;
    try {
      ageMs = Date.now() - fs.statSync(STATUS_FILE).mtimeMs;
    } catch {
      /* treat unreadable mtime as stale */
    }
    if (ageMs < UPDATE_STALE_MS) {
      throw conflict('UPDATE_RUNNING', 'Pembaruan lain sedang berjalan. Tunggu sampai selesai.');
    }
  }
  const job: AppUpdateJob = {
    status: 'running',
    phase: 'menyiapkan',
    message: 'Memulai pembaruan...',
    fromVersion: input.fromVersion,
    toVersion: input.toVersion,
    startedAt: Date.now(),
    finishedAt: null,
    logPath: LOG_FILE,
  };
  fs.writeFileSync(STATUS_FILE, JSON.stringify(job, null, 2));
  try {
    const child = spawn(process.execPath, [path.join(ROOT, 'scripts', 'apply-update.mjs'), String(input.port), input.fromVersion, input.toVersion], {
      cwd: ROOT,
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
    });
    child.on('error', (err) => {
      fs.writeFileSync(STATUS_FILE, JSON.stringify({ ...job, status: 'failed', phase: 'gagal', message: `Gagal menjalankan skrip pembaruan: ${err.message}`, finishedAt: Date.now() }, null, 2));
    });
    child.unref();
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Tidak diketahui';
    fs.writeFileSync(STATUS_FILE, JSON.stringify({ ...job, status: 'failed', phase: 'gagal', message: `Gagal menjalankan skrip pembaruan: ${message}`, finishedAt: Date.now() }, null, 2));
    throw conflict('UPDATE_SPAWN_FAILED', `Gagal menjalankan skrip pembaruan: ${message}`);
  }
  return job;
}
