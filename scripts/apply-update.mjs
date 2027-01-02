/**
 * Detached local updater for Hostlive on Windows.
 * Started by POST /api/app-update: git pull --ff-only, npm install, npm run build,
 * preflight the new build on a temporary port, then kills the old server on the
 * real port and starts the new build.
 * Status is written to .hostlive-backups/update-status.json and logs to update-log.txt.
 */
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIR = path.join(ROOT, '.hostlive-backups');
const STATUS_FILE = path.join(DIR, 'update-status.json');
const LOG_FILE = path.join(DIR, 'update-log.txt');
const SERVER_LOG = path.join(DIR, 'server.log');
const [portArg, fromVersion = '', toVersion = ''] = process.argv.slice(2);
const READY_TIMEOUT_MS = 60_000;

fs.mkdirSync(DIR, { recursive: true });
fs.writeFileSync(LOG_FILE, '');

function parsePort(raw) {
  if (typeof raw !== 'string' || !/^\d+$/.test(raw)) return null;
  const value = Number(raw);
  return Number.isInteger(value) && value >= 1 && value <= 65535 ? value : null;
}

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
    ? spawnSync(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', `${command} ${args.join(' ')}`], { cwd: ROOT, encoding: 'utf8', env: process.env })
    : spawnSync(command, args, { cwd: ROOT, encoding: 'utf8', env: process.env });
  if (result.stdout) fs.appendFileSync(LOG_FILE, result.stdout);
  if (result.stderr) fs.appendFileSync(LOG_FILE, result.stderr);
  if (result.status !== 0) {
    const detail = tail(`${result.stdout || ''}\n${result.stderr || ''}`);
    throw new Error(`${label} gagal.${detail ? ` ${detail}` : ''}`);
  }
}

function findListenerPid(listenPort) {
  if (process.platform !== 'win32') return null;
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

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function killProcessTree(pid) {
  if (!pid) return;
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { encoding: 'utf8' });
    return;
  }
  try {
    process.kill(-pid, 'SIGTERM');
  } catch {
    try {
      process.kill(pid, 'SIGTERM');
    } catch {
      /* already exited */
    }
  }
}

function killProcess(pid) {
  if (!Number.isInteger(pid) || pid <= 0 || pid === process.pid) return;
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/PID', String(pid), '/F'], { encoding: 'utf8' });
    return;
  }
  try {
    process.kill(pid, 'SIGTERM');
  } catch {
    /* already exited */
  }
}

async function waitForPortFree(listenPort, timeoutMs = 10_000) {
  if (process.platform !== 'win32') {
    await sleep(300);
    return true;
  }
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (!findListenerPid(listenPort)) return true;
    await sleep(200);
  }
  return !findListenerPid(listenPort);
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const value = address && typeof address === 'object' ? address.port : 0;
      server.close((err) => {
        if (err) reject(err);
        else if (!value) reject(new Error('Tidak dapat menentukan port sementara.'));
        else resolve(value);
      });
    });
  });
}

async function getTemporaryPort(excludePort) {
  for (let i = 0; i < 5; i += 1) {
    const candidate = await getFreePort();
    if (candidate !== excludePort) return candidate;
  }
  throw new Error('Tidak dapat menemukan port sementara yang tersedia.');
}

function spawnServer(listenPort) {
  // listenPort is always a validated integer; never interpolate arbitrary text into the shell command.
  const isWindows = process.platform === 'win32';
  const command = isWindows ? process.env.ComSpec || 'cmd.exe' : 'npm';
  const args = isWindows
    ? ['/d', '/s', '/c', `npm run start -- -p ${listenPort}`]
    : ['run', 'start', '--', '-p', String(listenPort)];
  const fd = fs.openSync(SERVER_LOG, 'a');
  try {
    const child = spawn(command, args, {
      cwd: ROOT,
      detached: true,
      stdio: ['ignore', fd, fd],
      windowsHide: true,
      env: { ...process.env, PORT: String(listenPort) },
    });
    let spawnError = null;
    child.once('error', (err) => {
      spawnError = err;
    });
    child.unref();
    child.spawnError = () => spawnError;
    return child;
  } finally {
    fs.closeSync(fd);
  }
}

async function waitForReady(listenPort, child) {
  const deadline = Date.now() + READY_TIMEOUT_MS;
  while (Date.now() < deadline) {
    if (child?.spawnError?.()) return false;
    await sleep(1000);
    try {
      const res = await fetch(`http://127.0.0.1:${listenPort}/login`, { signal: AbortSignal.timeout(2000) });
      if (res.ok) return true;
    } catch {
      /* server still starting */
    }
  }
  return false;
}

async function preflightNewServer(realPort) {
  const tempPort = await getTemporaryPort(realPort);
  logLine(`Preflight: menjalankan build baru di port sementara ${tempPort}`);
  const child = spawnServer(tempPort);
  let ready = false;
  try {
    ready = await waitForReady(tempPort, child);
  } finally {
    killProcessTree(child.pid);
    const freed = await waitForPortFree(tempPort);
    logLine(`Preflight: proses sementara ${child.pid ?? '?'} dihentikan${freed ? '' : ' (port sementara masih terdeteksi)'}.`);
  }
  if (!ready) {
    throw new Error(`Preflight gagal: server baru tidak merespons di port sementara ${tempPort}. Server lama tetap berjalan. Lihat ${SERVER_LOG}.`);
  }
  logLine(`Preflight berhasil di port ${tempPort}.`);
}

async function startNewServer(realPort) {
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    const child = spawnServer(realPort);
    logLine(`Server baru dijalankan (PID ${child.pid ?? '?'}) di port ${realPort}${attempt > 1 ? ` (percobaan ${attempt})` : ''}`);
    const ready = await waitForReady(realPort, child);
    if (ready) return true;
    killProcessTree(child.pid);
    await waitForPortFree(realPort);
    logLine(`Server baru percobaan ${attempt} tidak merespons di port ${realPort}.`);
  }
  return false;
}

async function stopOldServer(realPort) {
  // The updater is spawned by the old server, so on Windows it is a descendant of oldPid.
  // `taskkill /T` would kill the old server's whole tree, including this updater, before
  // startNewServer() can run. Kill only the listener PID (and any replacement listener PID
  // individually) without /T; parent cmd/npm wrappers are left to exit on their own.
  const deadline = Date.now() + 15000;
  let killedPid = null;
  while (Date.now() < deadline) {
    const pid = findListenerPid(realPort);
    if (!pid) return;
    if (pid === process.pid) break;
    if (pid !== killedPid) {
      logLine(`Menghentikan server lama PID ${pid} (proses listener saja)`);
      killProcess(pid);
      killedPid = pid;
    }
    await sleep(300);
  }
  if (findListenerPid(realPort)) {
    throw new Error(`Server lama masih berjalan di port ${realPort}; pembaruan dibatalkan. Lihat ${SERVER_LOG}.`);
  }
}

async function main() {
  const port = parsePort(portArg);
  if (port === null) throw new Error(`Port server tidak valid: ${portArg}`);
  logLine(`Update ${fromVersion} -> ${toVersion} di port ${port} (updater pid ${process.pid})`);

  const steps = [
    ['menarik perubahan', 'git', ['pull', '--ff-only', 'origin', 'main']],
    ['memasang dependensi', 'npm', ['install', '--no-audit', '--no-fund']],
    ['membangun aplikasi', 'npm', ['run', 'build']],
  ];
  for (const [phase, command, args] of steps) {
    writeStatus({ status: 'running', phase, message: `Sedang ${phase}...` });
    runStep(phase, command, args);
  }

  const newVersion = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;
  logLine(`Versi package setelah update: ${newVersion}`);
  if (toVersion && newVersion !== toVersion) throw new Error(`Versi package ${newVersion} tidak sama dengan rilis ${toVersion}.`);

  writeStatus({ status: 'running', phase: 'restart', message: 'Memeriksa server baru di port sementara...' });
  await preflightNewServer(port);

  writeStatus({ status: 'running', phase: 'restart', message: 'Menjalankan ulang server...' });
  await stopOldServer(port);

  const ready = await startNewServer(port);
  if (!ready) {
    throw new Error(`Server baru gagal dijalankan di port ${port} setelah preflight. Coba jalankan ulang aplikasi secara manual atau ulangi pembaruan. Lihat ${SERVER_LOG}.`);
  }

  writeStatus({ status: 'success', phase: 'selesai', message: `Berhasil memperbarui ke v${newVersion}.`, finishedAt: Date.now() });
  logLine('Selesai.');
}

main().catch((err) => {
  logLine(`GAGAL: ${err?.stack || err}`);
  writeStatus({ status: 'failed', phase: readStatus()?.phase ?? 'gagal', message: err?.message || 'Pembaruan gagal.', finishedAt: Date.now() });
  process.exitCode = 1;
});
