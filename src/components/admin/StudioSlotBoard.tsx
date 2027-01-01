import { fmtWibDate, fmtWibTime, minutesToHhmm, wibParts, wibToEpoch } from '@/lib/time';

type Studio = {
  id: string;
  name: string;
  openMinute: number;
  closeMinute: number;
  perSessionMinutes: number;
};

type Session = {
  id: number;
  studioId: string;
  hostName: string;
  type: 'per_session' | 'fulltime';
  slotStartMinute: number | null;
  actualStartMs: number;
  actualEndMs: number | null;
  status: 'running' | 'awaiting_viewers' | 'done';
  backups: Array<{ hostName: string }>;
};

type Props = {
  studios: Studio[];
  sessions: Session[];
  date: string;
  todayDate: string;
  now: number;
  loading: boolean;
  error: string | null;
  onDateChange: (date: string) => void;
  onOpenSession: (id: number) => void;
  onOpenHistory: () => void;
  onAddMissingSlot: (studioId: string, startMs: number, endMs: number) => void;
};

export function isFullSlot(studio: Pick<Studio, 'openMinute' | 'closeMinute' | 'perSessionMinutes'>, start: number): boolean {
  return start >= studio.openMinute && start + studio.perSessionMinutes <= studio.closeMinute;
}

export function boardSlotStart(studio: Studio, session: Session): number | null {
  const step = Math.max(1, studio.perSessionMinutes);
  const nominal = session.slotStartMinute;
  if (session.type === 'per_session' && nominal !== null && isFullSlot(studio, nominal) && (nominal - studio.openMinute) % step === 0) return nominal;
  const actual = wibParts(session.actualStartMs).minuteOfDay;
  if (actual < studio.openMinute || actual >= studio.closeMinute) return null;
  return studio.openMinute + Math.floor((actual - studio.openMinute) / step) * step;
}

export function StudioSlotBoard({ studios, sessions, date, todayDate, now, loading, error, onDateChange, onOpenSession, onOpenHistory, onAddMissingSlot }: Props) {
  const isToday = date === todayDate;
  const occupiedCount = sessions.filter((session) => studios.some((studio) => studio.id === session.studioId)).length;
  const liveCount = sessions.filter((session) => session.status === 'running').length;

  return (
    <section className="card overflow-hidden" aria-labelledby="slot-board-title">
      <div className="card-header d-flex flex-wrap align-items-end justify-content-between gap-2">
        <div>
          <h2 id="slot-board-title" className="h6 fw-bold mb-1">Papan slot studio</h2>
          <p className="small text-muted mb-0">Riwayat sesi dan live menurut jam operasional studio · WIB</p>
        </div>
        <div className="d-flex flex-wrap align-items-end gap-2">
          <div>
            <label htmlFor="slot-board-date" className="form-label small fw-semibold mb-1">Tanggal bisnis</label>
            <input
              id="slot-board-date"
              type="date"
              value={date}
              max={todayDate}
              onChange={(event) => onDateChange(event.target.value || todayDate)}
              className="form-control form-control-sm num"
            />
          </div>
          {!isToday ? <button type="button" className="btn btn-light btn-sm" onClick={() => onDateChange(todayDate)}>Hari ini</button> : null}
          <button type="button" className="btn btn-light btn-sm" onClick={onOpenHistory}>Riwayat lengkap</button>
        </div>
      </div>

      <div className="d-flex flex-wrap align-items-center gap-3 border-bottom bg-body-tertiary px-3 py-2 small text-muted">
        <span className="num fw-semibold text-body">{fmtWibDate(wibToEpoch(date, 0), { weekday: true, year: true })}</span>
        <span>{occupiedCount} sesi tercatat</span>
        {isToday ? <span className="fw-semibold text-primary">{liveCount} sedang live</span> : null}
        <span className="ms-auto">{loading ? 'Memuat…' : 'Klik sesi untuk edit, koreksi, atau hapus'}</span>
      </div>

      <div className="d-flex flex-wrap gap-3 border-bottom px-3 py-2 small text-muted" aria-label="Arti warna papan slot">
        <span className="d-inline-flex align-items-center gap-1"><i className="rounded-circle bg-primary d-inline-block" style={{ width: 10, height: 10 }} aria-hidden="true" />Biru: sedang live</span>
        <span className="d-inline-flex align-items-center gap-1"><i className="rounded-circle bg-warning d-inline-block" style={{ width: 10, height: 10 }} aria-hidden="true" />Kuning: perlu viewers</span>
        <span className="d-inline-flex align-items-center gap-1"><i className="rounded-circle bg-success d-inline-block" style={{ width: 10, height: 10 }} aria-hidden="true" />Hijau: selesai</span>
        <span className="d-inline-flex align-items-center gap-1"><i className="rounded-circle bg-secondary d-inline-block" style={{ width: 10, height: 10 }} aria-hidden="true" />Abu-abu: tanpa sesi</span>
      </div>

      {error ? <p role="alert" className="border-bottom px-3 py-2 mb-0 small text-danger">Papan slot gagal diperbarui: {error}</p> : null}

      {studios.map((studio) => {
        const step = Math.max(1, studio.perSessionMinutes);
        const slotStarts: number[] = [];
        for (let minute = studio.openMinute; minute < studio.closeMinute; minute += step) slotStarts.push(minute);
        const studioSessions = sessions.filter((session) => session.studioId === studio.id);
        const outside = studioSessions.filter((session) => boardSlotStart(studio, session) === null);
        return (
          <div key={studio.id} className="border-bottom p-3">
            <div className="d-flex flex-wrap align-items-baseline justify-content-between gap-2 mb-2">
              <h3 className="h6 fw-bold mb-0">{studio.name}</h3>
              <p className="num small text-muted mb-0">{minutesToHhmm(studio.openMinute)}–{minutesToHhmm(studio.closeMinute)} · {step} menit/slot</p>
            </div>
            <div className="row g-2">
              {slotStarts.map((start) => {
                const end = Math.min(start + step, studio.closeMinute);
                const toMs = wibToEpoch(date, end);
                const matches = studioSessions.filter((session) => boardSlotStart(studio, session) === start);
                const pending = toMs > now;
                const tone = matches.some((session) => session.status === 'running')
                  ? 'border-primary bg-primary-subtle'
                  : matches.some((session) => session.status === 'awaiting_viewers')
                    ? 'border-warning bg-warning-subtle'
                    : matches.length
                      ? 'border-success bg-success-subtle'
                      : 'border-light-subtle bg-body-tertiary';
                return (
                  <div key={start} className="col-6 col-md-4 col-lg-3 col-xl-2">
                    <div className={`h-100 rounded border p-2 ${tone}`}>
                      <div className="d-flex align-items-center justify-content-between gap-1 mb-2">
                        <span className="num fw-bold" style={{ fontSize: 12 }}>{minutesToHhmm(start)}–{minutesToHhmm(end)}</span>
                        {end - start < step ? <span className="small text-muted">sisa jam</span> : null}
                      </div>
                      {matches.length ? (
                        <div className="d-grid gap-1">
                          {matches.map((session) => (
                            <button
                              key={session.id}
                              type="button"
                              onClick={() => onOpenSession(session.id)}
                              className="btn btn-light text-start p-2 w-100"
                              aria-label={`Detail sesi ${session.hostName}, ${session.status === 'running' ? 'sedang live' : 'riwayat'}, mulai ${fmtWibTime(session.actualStartMs)}`}
                            >
                              <span className="d-flex align-items-center justify-content-between gap-1">
                                <span className="text-truncate small fw-semibold">{session.hostName}</span>
                                <span className={`badge ${session.status === 'running' ? 'bg-primary-subtle text-primary' : session.status === 'awaiting_viewers' ? 'bg-warning-subtle text-warning' : 'bg-success-subtle text-success'}`}>
                                  {session.status === 'running' ? 'LIVE' : session.status === 'awaiting_viewers' ? 'Viewers' : 'Selesai'}
                                </span>
                              </span>
                              <span className="num d-block text-muted mt-1" style={{ fontSize: 11 }}>
                                {session.type === 'fulltime' ? 'Fulltime · ' : 'Per Sesi · '}
                                {fmtWibTime(session.actualStartMs)}–{session.actualEndMs ? fmtWibTime(session.actualEndMs) : 'sekarang'}
                              </span>
                              {session.backups.length ? <span className="d-block text-truncate text-warning mt-1" style={{ fontSize: 11 }}>Backup: {session.backups.map((backup) => backup.hostName).join(', ')}</span> : null}
                            </button>
                          ))}
                        </div>
                      ) : loading ? (
                        <p className="small text-muted mb-0">Memuat sesi…</p>
                      ) : pending || !isFullSlot(studio, start) ? (
                        <p className="small text-muted mb-0">{pending ? 'Belum dimulai' : 'Tidak ada slot penuh'}</p>
                      ) : (
                        <button
                          type="button"
                          className="btn btn-soft-primary btn-sm w-100"
                          onClick={() => onAddMissingSlot(studio.id, wibToEpoch(date, start), toMs)}
                          aria-label={`Tambah sesi terlewat ${studio.name} pukul ${minutesToHhmm(start)} sampai ${minutesToHhmm(end)}`}
                        >
                          + Tambah sesi
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
            {outside.length > 0 ? (
              <div className="alert alert-warning mt-3 mb-0 py-2">
                <p className="small fw-semibold mb-2">Sesi di luar jam operasional saat ini</p>
                <div className="d-flex flex-wrap gap-2">
                  {outside.map((session) => (
                    <button key={session.id} type="button" className="btn btn-light btn-sm" onClick={() => onOpenSession(session.id)}>
                      {session.hostName} · {fmtWibTime(session.actualStartMs)}
                    </button>
                  ))}
                </div>
              </div>
            ) : null}
          </div>
        );
      })}
    </section>
  );
}
