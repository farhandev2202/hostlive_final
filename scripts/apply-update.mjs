/**
 * Detached local updater for Hostlive on Windows.
 * Started by POST /api/app-update: git pull --ff-only, npm install, npm run build,
 * then kills the old server on the same port and starts the new build.
 * Status is written to .hostlive-backups/update-status.json and logs to update-log.txt.
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIR = path.join(ROOT, '.hostlive-backups');
const STATUS_FILE = path.join(DIR, 'update-status.json');
const LOG_FILE = path.join(DIR, 'update-log.txt');
const SERVER_LOG = path.join(DIR, 'server.log');
const NEXT_DIR = path.join(ROOT, '.next');
const NEXT_BACKUP = path.join(DIR, 'next-backup');
const STEP_TIMEOUT_MS = 10 * 60 * 1000;
const [portArg, fromVersion = '', toVersion = ''] = process.argv.slice(2);
const port = Number(portArg);
let pendingRollback = null;

fs.mkdirSync(DIR, { recursive: true });
fs.writeFileSync(LOG_FILE, '');

function readStatus() {
  try {
    return JSON.parse(fs.readFileSync(STATUS_FILE, 'utf8'));
  } catch {
    return null;
  }
}

function writeStatus(patch) {
  const base = readStatus() ?? {
    status: 'running',
    phase: 'menyiapkan',
    message: '',
    fromVersion,
    toVersion,
    startedAt: Date.now(),
    finishedAt: null,
    logPath: LOG_FILE,
  };
  fs.writeFileSync(STATUS_FILE, JSON.stringify({ ...base, ...patch }, null, 2));
}

function logLine(line) {
  fs.appendFileSync(LOG_FILE, `${new Date().toISOString()} ${line}\n`);
}

function tail(text, max = 500) {
  const clean = String(text || '').trim();
  return clean.length > max ? `...${clean.slice(-max)}` : clean;
}

function runStep(label, command, args) {
  logLine(`> ${command} ${args.join(' ')}`);
  const result = process.platform === 'win32'
    ? spawnSync(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', `${command} ${args.join(' ')}`], { cwd: ROOT, encoding: 'utf8', env: process.env, timeout: STEP_TIMEOUT_MS })
    : spawnSync(command, args, { cwd: ROOT, encoding: 'utf8', env: process.env, timeout: STEP_TIMEOUT_MS });
  if (result.stdout) fs.appendFileSync(LOG_FILE, result.stdout);
  if (result.stderr) fs.appendFileSync(LOG_FILE, result.stderr);
  if (result.error || result.status !== 0) {
    const detail = tail(`${result.error?.message || ''}\n${result.stdout || ''}\n${result.stderr || ''}`);
    throw new Error(`${label} gagal.${detail ? ` ${detail}` : ''}`);
  }
}

function findListenerPid(listenPort) {
  const result = spawnSync('netstat', ['-ano', '-p', 'tcp'], { encoding: 'utf8' });
  if (result.status !== 0) return null;
  for (const line of String(result.stdout || '').split(/\r?\n/)) {
    if (!line.includes('LISTENING')) continue;
    const parts = line.trim().split(/\s+/);
    const local = parts[1] || '';
    const pid = Number(parts[parts.length - 1]);
    if (local.endsWith(`:${listenPort}`) && Number.isInteger(pid) && pid > 0) return pid;
  }
  return null;
}

async function main() {
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error(`Port server tidak valid: ${portArg}`);
  logLine(`Update ${fromVersion} -> ${toVersion} di port ${port} (updater pid ${process.pid})`);

  const steps = [
    ['menarik perubahan', 'git', ['pull', '--ff-only', 'origin', 'main']],
    ['memasang dependensi', 'npm', ['install', '--no-audit', '--no-fund']],
    ['membangun aplikasi', 'npm', ['run', 'build']],
  ];
  let hadBackup = false;
  const backupBuild = () => {
    if (!fs.existsSync(NEXT_DIR)) return;
    fs.rmSync(NEXT_BACKUP, { recursive: true, force: true });
    fs.cpSync(NEXT_DIR, NEXT_BACKUP, { recursive: true });
    hadBackup = true;
    logLine(`Build sebelumnya dicadangkan ke ${NEXT_BACKUP}`);
  };
  const restoreBuild = () => {
    if (!hadBackup) return false;
    fs.rmSync(NEXT_DIR, { recursive: true, force: true });
    fs.cpSync(NEXT_BACKUP, NEXT_DIR, { recursive: true });
    logLine('Build sebelumnya dipulihkan.');
    return true;
  };
  let oldServerStopped = false;
  pendingRollback = () => {
    if (oldServerStopped) return;
    if (restoreBuild()) fs.rmSync(NEXT_BACKUP, { recursive: true, force: true });
  };
  const startServer = () => {
    const fd = fs.openSync(SERVER_LOG, 'a');
    const child = spawn(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', `npm run start -- -p ${port}`], {
      cwd: ROOT,
      detached: true,
      stdio: ['ignore', fd, fd],
      windowsHide: true,
      env: { ...process.env, PORT: String(port) },
    });
    fs.closeSync(fd);
    child.unref();
    return child;
  };
  const waitForServer = async () => {
    for (let i = 0; i < 60; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 1000));
      try {
        const res = await fetch(`http://127.0.0.1:${port}/login`, { signal: AbortSignal.timeout(2000) });
        if (res.ok) return true;
      } catch {
        /* server still starting */
      }
    }
    return false;
  };

  for (const [phase, command, args] of steps) {
    if (command === 'npm' && args[1] === 'build') backupBuild();
    writeStatus({ status: 'running', phase, message: `Sedang ${phase}...` });
    runStep(phase, command, args);
  }

  const newVersion = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;
  logLine(`Versi package setelah update: ${newVersion}`);
  if (toVersion && newVersion !== toVersion) throw new Error(`Versi package ${newVersion} tidak sama dengan rilis ${toVersion}.`);

  writeStatus({ status: 'running', phase: 'restart', message: 'Menjalankan ulang server...' });
  const oldPid = findListenerPid(port);
  if (oldPid && oldPid !== process.pid) {
    oldServerStopped = true;
    logLine(`Menghentikan server lama PID ${oldPid}`);
    // Tanpa /T: server lama adalah induk proses updater, /T akan membunuh updater juga.
    spawnSync('taskkill', ['/PID', String(oldPid), '/F'], { encoding: 'utf8' });
  }
  const stopDeadline = Date.now() + 15000;
  while (Date.now() < stopDeadline && findListenerPid(port)) {
    await new Promise((resolve) => setTimeout(resolve, 300));
  }

  const child = startServer();
  logLine(`Server baru dijalankan (PID ${child.pid ?? '?'}) di port ${port}`);

  if (!(await waitForServer())) {
    logLine('Server baru tidak merespons, memulai rollback.');
    if (child.pid) spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { encoding: 'utf8' });
    const killDeadline = Date.now() + 15000;
    while (Date.now() < killDeadline && findListenerPid(port)) {
      await new Promise((resolve) => setTimeout(resolve, 300));
    }
    const restored = restoreBuild();
    const fallback = startServer();
    logLine(`Server cadangan dijalankan (PID ${fallback.pid ?? '?'}) di port ${port}`);
    throw new Error(
      restored
        ? `Server baru tidak merespons di port ${port}. Build sebelumnya dipulihkan dan server dijalankan ulang di port ${port}. Lihat ${SERVER_LOG}.`
        : `Server baru tidak merespons di port ${port}. Tidak ada cadangan build sebelumnya untuk dipulihkan. Lihat ${SERVER_LOG}.`,
    );
  }

  if (hadBackup) fs.rmSync(NEXT_BACKUP, { recursive: true, force: true });
  writeStatus({ status: 'success', phase: 'selesai', message: `Berhasil memperbarui ke v${newVersion}.`, finishedAt: Date.now() });
  logLine('Selesai.');
}

main().catch((err) => {
  try {
    pendingRollback?.();
  } catch (rollbackErr) {
    logLine(`Rollback build gagal: ${rollbackErr?.message || rollbackErr}`);
  }
  logLine(`GAGAL: ${err?.stack || err}`);
  writeStatus({ status: 'failed', phase: readStatus()?.phase ?? 'gagal', message: err?.message || 'Pembaruan gagal.', finishedAt: Date.now() });
  process.exitCode = 1;
});
