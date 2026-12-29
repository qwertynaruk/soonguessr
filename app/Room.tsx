'use client';

import { useEffect, useRef, useState } from 'react';
import { MAPS, MAP_IDS } from '@/lib/geo.ts';
import { MAX_PLAYERS, ROUND_OPTIONS, SECOND_OPTIONS } from '@/lib/rooms.ts';
import { ApiError, api, fmt, km as fmtKm, message, type RoomView } from './client.ts';
import Stage, { type StageApi } from './Stage.tsx';

const POLL_MS = 1500;
const COLORS = ['#3b82f6', '#ef4444', '#f59e0b', '#a855f7', '#ec4899', '#14b8a6', '#f97316', '#84cc16', '#06b6d4', '#e11d48'];

function Choice<T extends string | number>({ label, value, options, disabled, onPick }: {
  label: string;
  value: T;
  options: [T, string][];
  disabled: boolean;
  onPick: (v: T) => void;
}) {
  return (
    <div className="choice">
      <span className="meta">{label}</span>
      <div className="tabs">
        {options.map(([v, text]) => (
          <button key={v} className={v === value ? 'tab on' : 'tab'} disabled={disabled} aria-pressed={v === value} onClick={() => v !== value && onPick(v)}>
            {text}
          </button>
        ))}
      </div>
    </div>
  );
}

/** One lobby room: the waiting room, then the live game everyone plays together. */
export default function Room({ id, me, onExit }: { id: string; me: string; onExit: () => void }) {
  const [v, setV] = useState<RoomView | null>(null);
  const [receivedAt, setReceivedAt] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  const [gone, setGone] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  // The action in flight, so each button can say what is happening.
  const [busy, setBusy] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [mapsError, setMapsError] = useState<string | null>(null);
  const [hasPin, setHasPin] = useState(false);
  const [stageGen, setStageGen] = useState(0);
  const stage = useRef<{ api: StageApi; game: number } | null>(null);
  const shown = useRef('');
  const revealed = useRef('');
  const autoSent = useRef('');

  function accept(view: RoomView) {
    setV(view);
    setReceivedAt(Date.now());
  }

  // Everyone polls the room: rounds advance on the server clock, so this is all the sync there is.
  useEffect(() => {
    let stop = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      try {
        const view = await api<RoomView>(`/api/rooms/${id}`);
        if (stop) return;
        accept(view);
        setNotice((n) => (n?.startsWith('เชื่อมต่อ') ? null : n));
      } catch (e) {
        if (stop) return;
        if (e instanceof ApiError && (e.status === 404 || e.status === 401)) return setGone(message(e));
        setNotice(message(e));
      }
      timer = setTimeout(tick, POLL_MS);
    };
    void tick();
    return () => {
      stop = true;
      clearTimeout(timer);
    };
  }, [id]);

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(t);
  }, []);

  async function act(body: Record<string, unknown>) {
    setBusy(String(body.action));
    setNotice(null);
    try {
      const out = await api<RoomView | { gone: true }>(`/api/rooms/${id}`, body);
      if ('gone' in out) onExit();
      else accept(out);
    } catch (e) {
      setNotice(message(e));
    } finally {
      setBusy(null);
    }
  }

  async function leave() {
    const midGame = v?.status === 'playing';
    if (midGame && !confirm('ออกจากเกมนี้? คะแนนที่ได้ไปแล้วยังนับ')) return;
    await api(`/api/rooms/${id}`, { action: 'leave' }).catch(() => undefined);
    onExit();
  }

  const roundKey = v ? `${v.game}:${v.round}` : '';
  const msLeft = v ? Math.max(0, v.msLeft - (now - receivedAt)) : 0;
  const secs = Math.ceil(msLeft / 1000);

  // Drive the Street View stage from the polled state: new round -> show, round over -> reveal.
  useEffect(() => {
    const s = stage.current;
    if (!v || !v.loc || v.status === 'waiting' || !s || s.game !== v.game) return;
    if (shown.current !== roundKey) {
      shown.current = roundKey;
      revealed.current = '';
      s.api.show(v.loc);
    }
    if (v.reveal && revealed.current !== roundKey) {
      revealed.current = roundKey;
      const color = (pid: string) => COLORS[Math.max(0, v.players.findIndex((p) => p.id === pid)) % COLORS.length];
      s.api.reveal(
        v.reveal.answer,
        v.reveal.guesses.map((g) => ({ pos: { lat: g.lat, lng: g.lng }, color: color(g.id), label: Array.from(g.name)[0] })),
      );
    }
  }, [v, roundKey, stageGen]);

  async function sendGuess() {
    const pin = stage.current?.api.pin();
    if (pin) await act({ action: 'guess', guess: pin });
  }

  // A placed pin is sent just before the buzzer, like pressing "ทาย".
  useEffect(() => {
    if (v?.phase !== 'guess' || v.myGuess || !hasPin || busy !== null || msLeft > 700 || autoSent.current === roundKey) return;
    autoSent.current = roundKey;
    void sendGuess();
  });

  if (gone) {
    return (
      <main className="page center">
        <div className="card">
          <p>{gone}</p>
          <button className="primary" onClick={onExit}>
            กลับ lobby
          </button>
        </div>
      </main>
    );
  }
  if (!v) {
    return (
      <main className="page center">
        <p className="status-text">กำลังเข้าห้อง…</p>
      </main>
    );
  }

  const isHost = v.host === me;
  const hostName = v.players.find((p) => p.id === v.host)?.name ?? '-';
  const active = v.players.filter((p) => !p.left);

  if (v.status === 'waiting') {
    return (
      <main className="page">
        <header className="top">
          <h1>ห้องของ {hostName}</h1>
          <button onClick={() => void leave()}>ออกจากห้อง</button>
        </header>
        <section className="card settings">
          <h2>ตั้งค่า</h2>
          <Choice label="แผนที่" value={v.map} options={MAP_IDS.map((m) => [m, MAPS[m].label])} disabled={!isHost || busy !== null} onPick={(map) => void act({ action: 'settings', map })} />
          <Choice label="จำนวนรอบ" value={v.rounds} options={ROUND_OPTIONS.map((n) => [n, `${n} รอบ`])} disabled={!isHost || busy !== null} onPick={(rounds) => void act({ action: 'settings', rounds })} />
          <Choice label="เวลาต่อรอบ" value={v.seconds} options={SECOND_OPTIONS.map((s) => [s, `${s} วิ`])} disabled={!isHost || busy !== null} onPick={(seconds) => void act({ action: 'settings', seconds })} />
          {busy === 'settings' && <p className="meta">กำลังบันทึกการตั้งค่า…</p>}
          {!isHost && <p className="meta">เจ้าของห้องเป็นคนตั้งค่า</p>}
        </section>
        <section className="card">
          <h2>
            ผู้เล่น ({active.length}/{MAX_PLAYERS})
          </h2>
          <ul className="players">
            {active.map((p, i) => (
              <li key={p.id}>
                <span className="dot" style={{ background: COLORS[i % COLORS.length] }} />
                {p.name}
                {p.id === v.host && <span className="meta"> · เจ้าของห้อง</span>}
                {p.id === me && <span className="meta"> · คุณ</span>}
              </li>
            ))}
          </ul>
        </section>
        {notice && <p className="error">{notice}</p>}
        {isHost ? (
          <button className="primary big-btn" disabled={busy !== null} onClick={() => void act({ action: 'start' })}>
            {busy === 'start' ? 'กำลังเริ่มเกม…' : 'เริ่มเกม'}
          </button>
        ) : (
          <p className="status-text">รอเจ้าของห้องกดเริ่ม…</p>
        )}
      </main>
    );
  }

  const myTotal = v.players.find((p) => p.id === me)?.total ?? 0;
  const guessedCount = active.filter((p) => p.guessed).length;
  const canGuess = v.phase === 'guess' && !v.myGuess && busy === null;
  const lastRound = v.round + 1 >= v.rounds;
  const byPoints = [...(v.reveal?.guesses ?? [])].sort((a, b) => b.points - a.points);
  const missed = active.filter((p) => !v.reveal?.guesses.some((g) => g.id === p.id));

  return (
    <div className="game">
      <Stage
        key={v.game}
        map={v.map}
        canGuess={canGuess}
        big={v.phase === 'reveal' || v.phase === 'finished'}
        onReady={(apiHandle) => {
          stage.current = { api: apiHandle, game: v.game };
          shown.current = '';
          setStageGen((n) => n + 1);
        }}
        onPin={setHasPin}
        onStatus={setStatus}
        onFatal={setMapsError}
      >
        {v.phase === 'guess' && (
          <div className="guess-bar">
            {notice && <div className="notice">{notice}</div>}
            {v.myGuess ? (
              <button disabled>
                ส่งแล้ว รอคนอื่น ({guessedCount}/{active.length})
              </button>
            ) : (
              <button className="primary" disabled={!hasPin || busy !== null} onClick={() => void sendGuess()}>
                {busy === 'guess' ? 'กำลังส่งคำตอบ…' : hasPin ? 'ทาย' : 'คลิกแผนที่เพื่อปักหมุด'}
              </button>
            )}
          </div>
        )}
      </Stage>

      {v.phase === 'ready' && <div className="status">เกมเริ่มใน {secs}…</div>}
      {v.phase === 'guess' && status && <div className="status">{status}</div>}

      <div className="hud">
        <span>
          {MAPS[v.map].label} · ห้องของ {hostName}
        </span>
        <span>
          รอบ {v.round + 1}/{v.rounds}
        </span>
        <span>{fmt(myTotal)} คะแนน</span>
        {v.phase === 'guess' && <span className={secs <= 10 ? 'timer low' : 'timer'}>⏱ {secs} วิ</span>}
        <span className="chips">
          {active.map((p) => (
            <span key={p.id} className={p.guessed ? 'chip done' : 'chip'} title={p.guessed ? 'ทายแล้ว' : 'ยังไม่ทาย'}>
              {p.guessed ? '✓ ' : ''}
              {p.name}
            </span>
          ))}
        </span>
        <button onClick={() => void leave()}>ออก</button>
      </div>

      {v.phase === 'reveal' && v.reveal && (
        <div className="card result-card">
          <div className="card-head">
            <div>
              <strong>เฉลยรอบ {v.round + 1}</strong>
              <div className="meta">{lastRound ? `สรุปผลใน ${secs} วิ` : `รอบถัดไปใน ${secs} วิ`}</div>
            </div>
            <ol className="round-points">
              {byPoints.map((g) => (
                <li key={g.id} className={g.id === me ? 'me' : undefined}>
                  <span>{g.name}</span>
                  <span>
                    +{fmt(g.points)} · {fmtKm(g.km)}
                  </span>
                </li>
              ))}
              {missed.map((p) => (
                <li key={p.id} className={p.id === me ? 'me' : undefined}>
                  <span>{p.name}</span>
                  <span className="meta">ไม่ได้ทาย</span>
                </li>
              ))}
            </ol>
          </div>
        </div>
      )}

      {v.phase === 'finished' && v.standings && (
        <div className="overlay">
          <div className="card summary wide">
            <h2>จบเกม · {MAPS[v.map].label}</h2>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>#</th>
                    <th className="name">ชื่อ</th>
                    {v.standings[0]?.rounds.map((_, i) => (
                      <th key={i}>ร.{i + 1}</th>
                    ))}
                    <th>รวม</th>
                  </tr>
                </thead>
                <tbody>
                  {v.standings.map((s, i) => (
                    <tr key={s.id} className={s.id === me ? 'me' : undefined}>
                      <td>{i + 1}</td>
                      <td className="name">{s.name}</td>
                      {s.rounds.map((p, r) => (
                        <td key={r}>{fmt(p)}</td>
                      ))}
                      <td>
                        <strong>{fmt(s.total)}</strong>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {notice && <p className="error">{notice}</p>}
            <div className="actions">
              {isHost && (
                <button className="primary" disabled={busy !== null} onClick={() => void act({ action: 'reset' })}>
                  {busy === 'reset' ? 'กำลังเตรียมห้อง…' : 'เล่นอีกครั้ง'}
                </button>
              )}
              <button onClick={() => void leave()}>ออกจากห้อง</button>
            </div>
            {!isHost && <p className="meta">รอเจ้าของห้องกดเล่นอีกครั้ง หรือออกไป lobby ได้เลย</p>}
          </div>
        </div>
      )}

      {mapsError && (
        <div className="overlay">
          <div className="card summary">
            <h2>มีปัญหา</h2>
            <p>{mapsError}</p>
            <div className="actions">
              <button className="primary" onClick={() => void leave()}>
                ออกจากห้อง
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
