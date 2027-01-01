import { APP_REPO, APP_REPO_URL, APP_VERSION, isNewerVersion } from '@/lib/app-version';

export type AppUpdateInfo = {
  currentVersion: string;
  latestVersion: string | null;
  updateAvailable: boolean;
  releaseName: string | null;
  releaseUrl: string;
  releaseNotes: string | null;
  publishedAt: string | null;
  checkedAt: number;
  error: string | null;
};

export type AppUpdateJob = {
  status: 'running' | 'success' | 'failed';
  phase: string;
  message: string;
  fromVersion: string;
  toVersion: string;
  startedAt: number;
  finishedAt: number | null;
  logPath: string | null;
};

const CACHE_MS = 10 * 60 * 1000;
let cache: { at: number; data: AppUpdateInfo } | null = null;

export async function getAppUpdateInfo(force = false): Promise<AppUpdateInfo> {
  const now = Date.now();
  if (!force && cache && now - cache.at < CACHE_MS) return cache.data;

  const repo = process.env.APP_UPDATE_REPO || APP_REPO;
  const releasesUrl = `${APP_REPO_URL}/releases`;
  try {
    const headers: Record<string, string> = { Accept: 'application/vnd.github+json', 'User-Agent': 'Hostlive-App' };
    if (process.env.GITHUB_TOKEN) headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
    const res = await fetch(`https://api.github.com/repos/${repo}/releases/latest`, {
      headers,
      cache: 'no-store',
      signal: AbortSignal.timeout(8000),
    });
    if (res.status === 404) {
      const data: AppUpdateInfo = {
        currentVersion: APP_VERSION,
        latestVersion: null,
        updateAvailable: false,
        releaseName: null,
        releaseUrl: releasesUrl,
        releaseNotes: null,
        publishedAt: null,
        checkedAt: now,
        error: null,
      };
      cache = { at: now, data };
      return data;
    }
    if (!res.ok) {
      return {
        currentVersion: APP_VERSION,
        latestVersion: null,
        updateAvailable: false,
        releaseName: null,
        releaseUrl: releasesUrl,
        releaseNotes: null,
        publishedAt: null,
        checkedAt: now,
        error: `GitHub API membalas status ${res.status}.`,
      };
    }
    const release = (await res.json()) as Record<string, unknown>;
    const latestVersion = typeof release.tag_name === 'string' ? release.tag_name.trim().replace(/^v/i, '') || null : null;
    const data: AppUpdateInfo = {
      currentVersion: APP_VERSION,
      latestVersion,
      updateAvailable: latestVersion ? isNewerVersion(latestVersion, APP_VERSION) : false,
      releaseName: typeof release.name === 'string' && release.name.trim() ? release.name.trim() : (typeof release.tag_name === 'string' ? release.tag_name : null),
      releaseUrl: typeof release.html_url === 'string' ? release.html_url : releasesUrl,
      releaseNotes: typeof release.body === 'string' && release.body.trim() ? release.body.trim().slice(0, 4000) : null,
      publishedAt: typeof release.published_at === 'string' ? release.published_at : null,
      checkedAt: now,
      error: null,
    };
    cache = { at: now, data };
    return data;
  } catch {
    return {
      currentVersion: APP_VERSION,
      latestVersion: null,
      updateAvailable: false,
      releaseName: null,
      releaseUrl: releasesUrl,
      releaseNotes: null,
      publishedAt: null,
      checkedAt: now,
      error: 'Gagal menghubungi GitHub untuk memeriksa pembaruan.',
    };
  }
}
