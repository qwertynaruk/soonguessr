'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import type { MapBoard } from '@/lib/board.ts';
import { MAPS, MAP_IDS, ROUNDS, type MapId } from '@/lib/geo.ts';
import { ApiError, api, fmt, savedToken, type Board } from './client.ts';
import Game, { type Mode } from './Game.tsx';

type Screen = 'loading' | 'login' | 'home' | 'game';
const DAYS = ['จ.', 'อ.', 'พ.', 'พฤ.', 'ศ.', 'ส.', 'อา.'];
const MAX = ROUNDS * 5000;

export default function App() {
  const [screen, setScreen] = useState<Screen>('loading');
  const [board, setBoard] = useState<Board | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [map, setMap] = useState<MapId>('world');
  const [mode, setMode] = useState<Mode>('daily');

  const loadBoard = useCallback(async () => {
    setLoadError(null);
    try {
      setBoard(await api<Board>('/api/board'));
      setScreen('home');
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) setScreen('login');
      else setLoadError(e instanceof Error ? e.message : 'โหลดข้อมูลไม่สำเร็จ');
    }
  }, []);

  useEffect(() => {
    void loadBoard();
  }, [loadBoard]);

  if (screen === 'game' && board) {
    return (
      <Game
        mode={mode}
        map={map}
        today={board.today}
        onExit={() => {
          setScreen('loading');
          void loadBoard();
        }}
      />
    );
  }
  if (screen === 'login') return <Login onDone={loadBoard} />;
  if (screen === 'home' && board) {
    return (
      <Home
        board={board}
        map={map}
        setMap={setMap}
        onPlay={(m) => {
          setMode(m);
          setScreen('game');
        }}
        onLogout={async () => {
          await api('/api/auth', undefined, 'DELETE').catch(() => undefined);
          setBoard(null);
          setScreen('login');
        }}
      />
    );
  }
  return (
    <main className="page center">
      {loadError ? (
        <div className="card">
          <p>{loadError}</p>
          <button className="primary" onClick={() => void loadBoard()}>
            ลองใหม่
          </button>
        </div>
      ) : (
        <p className="status-text">กำลังโหลดข้อมูลอันดับ…</p>
      )}
    </main>
  );
}

function Login({ onDone }: { onDone: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setBusy(true);
    setError(null);
    try {
      await api('/api/auth', { code: f.get('code'), name: f.get('name'), pin: f.get('pin') });
      await onDone();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'เข้าสู่ระบบไม่สำเร็จ');
      setBusy(false);
    }
  }

  return (
    <main className="page center">
      <form className="card login" onSubmit={submit}>
        <h1>BB Geo</h1>
        <p className="meta">ทายว่าภาพ Street View อยู่ที่ไหน ครั้งแรกที่ใช้ชื่อใหม่จะสมัครให้อัตโนมัติ</p>
        <label>
          รหัสกลุ่ม
          <input name="code" type="password" required autoComplete="off" />
        </label>
        <label>
          ชื่อที่แสดง
          <input name="name" required maxLength={20} autoComplete="nickname" />
        </label>
        <label>
          PIN (ตัวเลข 4–8 หลัก)
          <input name="pin" type="password" inputMode="numeric" pattern="\d{4,8}" required autoComplete="current-password" />
        </label>
        {error && <p className="error">{error}</p>}
        <button className="primary" disabled={busy}>
          {busy ? 'กำลังเข้าสู่ระบบ…' : 'เข้าเล่น'}
        </button>
      </form>
    </main>
  );
}

function Home({
  board,
  map,
  setMap,
  onPlay,
  onLogout,
}: {
  board: Board;
  map: MapId;
  setMap: (m: MapId) => void;
  onPlay: (m: Mode) => void;
  onLogout: () => void;
}) {
  const [period, setPeriod] = useState<'week' | 'all'>('week');
  const b = board.maps[map];

  return (
    <main className="page">
      <header className="top">
        <h1>BB Geo</h1>
        <span className="meta">สวัสดี {board.me.name}</span>
        <button onClick={onLogout}>ออกจากระบบ</button>
      </header>

      <div className="tabs" role="tablist">
        {MAP_IDS.map((m) => (
          <button key={m} role="tab" aria-selected={m === map} className={m === map ? 'tab on' : 'tab'} onClick={() => setMap(m)}>
            {MAPS[m].label}
          </button>
        ))}
      </div>

      <section className="cards">
        <DailyCard today={b.today} map={map} date={board.today} onPlay={() => onPlay('daily')} />
        <div className="card">
          <h2>โหมดฝึก</h2>
          <p className="meta">สุ่มจุดใหม่ทุกรอบ ไม่จับเวลา ไม่นับคะแนน</p>
          <button onClick={() => onPlay('practice')}>ฝึกเล่น</button>
        </div>
      </section>

      <section className="card">
        <div className="board-head">
          <h2>อันดับ · {MAPS[map].label}</h2>
          <div className="tabs small">
            <button className={period === 'week' ? 'tab on' : 'tab'} onClick={() => setPeriod('week')}>
              สัปดาห์นี้
            </button>
            <button className={period === 'all' ? 'tab on' : 'tab'} onClick={() => setPeriod('all')}>
              ทั้งหมด
            </button>
          </div>
        </div>
        {period === 'week' ? <WeekTable board={b} dates={board.weekDates} today={board.today} me={board.me.id} /> : <AllTable board={b} me={board.me.id} />}
        <p className="meta">สัปดาห์นับวันจันทร์ถึงวันอาทิตย์ เวลาไทย · ↻ = เริ่มโจทย์ของวันนั้นใหม่</p>
      </section>

      <footer className="meta">
        ภาพจาก Google Street View · ข้อมูลจุดจาก WorldGuessr (PolyForm Noncommercial), Copyright Gautam Anand
      </footer>
    </main>
  );
}

function DailyCard({ today, map, date, onPlay }: { today: MapBoard['today']; map: MapId; date: string; onPlay: () => void }) {
  const resumable = today.state === 'playing' && savedToken(map, date) !== null;
  return (
    <div className="card">
      <h2>โจทย์ประจำวัน</h2>
      <p className="meta">
        {ROUNDS} จุดเหมือนกันทุกคน · 90 วินาทีต่อรอบ · เล่นได้วันละครั้ง
      </p>
      {today.state === 'done' && (
        <p>
          วันนี้ทำได้ <strong>{fmt(today.score)}</strong> / {fmt(MAX)} คะแนน
        </p>
      )}
      {today.state === 'new' && <button className="primary" onClick={onPlay}>เริ่มโจทย์วันนี้</button>}
      {today.state === 'playing' && resumable && (
        <button className="primary" onClick={onPlay}>
          เล่นต่อ
        </button>
      )}
      {today.state === 'playing' && !resumable && (
        <>
          <p className="meta">เริ่มไว้จากเครื่องหรือเบราว์เซอร์อื่น ถ้าเล่นที่นี่จะเริ่มรอบ 1 ใหม่และมีเครื่องหมาย ↻ ในตารางอันดับ</p>
          <button onClick={onPlay}>เริ่มใหม่ที่เครื่องนี้</button>
        </>
      )}
    </div>
  );
}

function WeekTable({ board, dates, today, me }: { board: MapBoard; dates: string[]; today: string; me: string }) {
  if (board.week.length === 0) return <p className="meta">ยังไม่มีผู้เล่น</p>;
  return (
    <div className="table-wrap">
      <table>
        <thead>
          <tr>
            <th>#</th>
            <th className="name">ชื่อ</th>
            {DAYS.map((d, i) => (
              <th key={d} className={dates[i] === today ? 'today' : undefined}>
                {d}
              </th>
            ))}
            <th>รวม</th>
          </tr>
        </thead>
        <tbody>
          {board.week.map((r) => (
            <tr key={r.id} className={r.id === me ? 'me' : undefined}>
              <td>{r.rank}</td>
              <td className="name">{r.name}</td>
              {r.days.map((c, i) => (
                <td key={dates[i]} className={dates[i] === today ? 'today' : undefined} title={c?.restarts ? `เริ่มใหม่ ${c.restarts} ครั้ง` : undefined}>
                  {c ? `${fmt(c.score)}${c.restarts ? ' ↻' : ''}` : dates[i] <= today ? '–' : ''}
                </td>
              ))}
              <td>
                <strong>{fmt(r.total)}</strong>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function AllTable({ board, me }: { board: MapBoard; me: string }) {
  if (board.all.length === 0) return <p className="meta">ยังไม่มีผู้เล่น</p>;
  return (
    <div className="table-wrap">
      <table>
        <thead>
          <tr>
            <th>#</th>
            <th className="name">ชื่อ</th>
            <th>รวม</th>
            <th>เล่น (วัน)</th>
            <th>เฉลี่ย</th>
            <th>ดีที่สุด</th>
          </tr>
        </thead>
        <tbody>
          {board.all.map((r) => (
            <tr key={r.id} className={r.id === me ? 'me' : undefined}>
              <td>{r.rank}</td>
              <td className="name">{r.name}</td>
              <td>
                <strong>{fmt(r.total)}</strong>
              </td>
              <td>{r.games}</td>
              <td>{fmt(r.avg)}</td>
              <td>{fmt(r.best)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
