import { badRequest, conflict } from '@/lib/db';
import { fail, ok, requireAdmin } from '@/lib/http';
import { getAppUpdateInfo } from '@/lib/app-update';
import { getUpdateJob, startLocalUpdate } from '@/lib/app-update-runner';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  try {
    await requireAdmin();
    const force = new URL(req.url).searchParams.get('refresh') === '1';
    const info = await getAppUpdateInfo(force);
    return ok({ ...info, job: getUpdateJob() });
  } catch (err) {
    return fail(err);
  }
}

export async function POST(req: Request) {
  try {
    await requireAdmin();
    if (process.env.NODE_ENV !== 'production') {
      throw conflict('UPDATE_DEV_MODE', 'Pembaruan langsung hanya tersedia saat aplikasi dijalankan dalam mode build (run-build.bat).');
    }
    if (process.platform !== 'win32') {
      throw conflict('UPDATE_PLATFORM_UNSUPPORTED', 'Pembaruan langsung otomatis saat ini hanya untuk server Windows lokal.');
    }
    const info = await getAppUpdateInfo(true);
    if (info.error) throw conflict('UPDATE_CHECK_FAILED', info.error);
    if (!info.updateAvailable || !info.latestVersion) throw conflict('NO_UPDATE', 'Aplikasi sudah memakai versi terbaru.');
    const url = new URL(req.url);
    const hostPort = (req.headers.get('host') ?? '').match(/:(\d+)$/)?.[1];
    const port = Number(url.port || hostPort || process.env.PORT || 3000);
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw badRequest('INVALID_PORT', 'Port server tidak valid.');
    const job = startLocalUpdate({ port, fromVersion: info.currentVersion, toVersion: info.latestVersion });
    return ok({ started: true, job }, 202);
  } catch (err) {
    return fail(err);
  }
}
