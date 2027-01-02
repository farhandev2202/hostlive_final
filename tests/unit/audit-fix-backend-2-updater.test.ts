import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { afterEach, describe, expect, it } from 'vitest';

const SCRIPT = path.resolve(process.cwd(), 'scripts', 'apply-update.mjs');
const tempRoots: string[] = [];

afterEach(() => {
  for (const dir of tempRoots.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

function stripComments(source: string): string {
  return source.replace(/\/\/.*$/gm, '');
}

describe('local updater argument validation', () => {
  it('rejects a non-numeric port before running any command and records a failed status', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hostlive-updater-'));
    tempRoots.push(root);
    const scriptsDir = path.join(root, 'scripts');
    fs.mkdirSync(scriptsDir);
    const copied = path.join(scriptsDir, 'apply-update.mjs');
    fs.copyFileSync(SCRIPT, copied);

    const result = spawnSync(process.execPath, [copied, '3000;whoami'], { cwd: root, encoding: 'utf8' });

    expect(result.status).toBe(1);
    const status = JSON.parse(fs.readFileSync(path.join(root, '.hostlive-backups', 'update-status.json'), 'utf8'));
    expect(status).toMatchObject({ status: 'failed', phase: 'gagal' });
    expect(status.message).toContain('Port server tidak valid');
    const log = fs.readFileSync(path.join(root, '.hostlive-backups', 'update-log.txt'), 'utf8');
    expect(log).toContain('GAGAL');
    expect(fs.existsSync(path.join(root, 'package.json'))).toBe(false);
  });
});

describe('local updater old-server shutdown safety', () => {
  it('kills only the listener PID without /T so the updater does not kill itself', () => {
    const source = fs.readFileSync(SCRIPT, 'utf8');
    const stopBlock = stripComments(source.match(/async function stopOldServer\([\s\S]*?\n\}/)?.[0] ?? '');
    const killProcessBlock = stripComments(source.match(/function killProcess\(pid\) \{[\s\S]*?\n\}/)?.[0] ?? '');
    const preflightBlock = stripComments(source.match(/async function preflightNewServer\([\s\S]*?\n\}/)?.[0] ?? '');

    expect(stopBlock).toContain('killProcess(pid)');
    expect(stopBlock).not.toContain('killProcessTree');
    expect(stopBlock).not.toContain('/T');
    expect(killProcessBlock).toContain("'/PID', String(pid), '/F'");
    expect(killProcessBlock).not.toContain('/T');
    expect(preflightBlock).toContain('killProcessTree(child.pid)');
  });
});
