"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import type { MapBoard, Row } from "@/lib/board.ts";
import { MAPS, MAP_IDS, ROUNDS, type MapId } from "@/lib/geo.ts";
import {
  ApiError,
  api,
  fmt,
  message,
  savedToken,
  type Board,
  type RoomSummary,
} from "./client.ts";
import Game, { type Mode } from "./Game.tsx";
import Room from "./Room.tsx";

type Screen =
  | { s: "loading" }
  | { s: "auth" }
  | { s: "lobby" }
  | { s: "room"; id: string }
  | { s: "single"; mode: Mode; map: MapId };
type Tab = "rooms" | "single" | "rank";

export default function App() {
  const [screen, setScreen] = useState<Screen>({ s: "loading" });
  const [board, setBoard] = useState<Board | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>("rooms");
  const [map, setMap] = useState<MapId>("world");

  const loadBoard = useCallback(async () => {
    setLoadError(null);
    try {
      setBoard(await api<Board>("/api/board"));
      setScreen((s) =>
        s.s === "loading" || s.s === "auth" ? { s: "lobby" } : s,
      );
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) setScreen({ s: "auth" });
      else setLoadError(message(e));
    }
  }, []);

  useEffect(() => {
    void loadBoard();
  }, [loadBoard]);

  const backToLobby = () => {
    setScreen({ s: "lobby" });
    void loadBoard();
  };

  if (screen.s === "auth") return <Auth onDone={loadBoard} />;
  if (screen.s === "room" && board)
    return <Room id={screen.id} me={board.me.id} onExit={backToLobby} />;
  if (screen.s === "single" && board)
    return (
      <Game
        mode={screen.mode}
        map={screen.map}
        today={board.today}
        onExit={backToLobby}
      />
    );
  if (screen.s === "lobby" && board) {
    return (
      <main className="page">
        <header className="top">
          <h1>BB Geo</h1>
          <span className="meta">สวัสดี {board.me.name}</span>
          <button
            onClick={async () => {
              await api("/api/auth", undefined, "DELETE").catch(
                () => undefined,
              );
              setBoard(null);
              setScreen({ s: "auth" });
            }}
          >
            ออกจากระบบ
          </button>
        </header>
        <div className="tabs" role="tablist">
          {(
            [
              ["rooms", "ห้อง"],
              ["single", "เล่นคนเดียว"],
              ["rank", "อันดับ"],
            ] as [Tab, string][]
          ).map(([t, label]) => (
            <button
              key={t}
              role="tab"
              aria-selected={t === tab}
              className={t === tab ? "tab on" : "tab"}
              onClick={() => setTab(t)}
            >
              {label}
            </button>
          ))}
        </div>
        {tab === "rooms" && (
          <Lobby onOpen={(id) => setScreen({ s: "room", id })} />
        )}
        {tab === "single" && (
          <Single
            board={board}
            map={map}
            setMap={setMap}
            onPlay={(mode) => setScreen({ s: "single", mode, map })}
          />
        )}
        {tab === "rank" && <Ranking board={board} map={map} setMap={setMap} />}
        <footer className="meta">
          ภาพจาก Google Street View · ข้อมูลจุดจาก WorldGuessr (PolyForm
          Noncommercial), Copyright Gautam Anand
        </footer>
      </main>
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
        <p className="status-text">กำลังโหลดข้อมูล…</p>
      )}
    </main>
  );
}

function Auth({ onDone }: { onDone: () => Promise<void> }) {
  const [mode, setMode] = useState<"login" | "register">("login");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setBusy(true);
    setError(null);
    try {
      await api("/api/auth", {
        mode,
        username: f.get("username"),
        password: f.get("password"),
        name: f.get("name"),
      });
      await onDone();
    } catch (err) {
      setError(message(err));
      setBusy(false);
    }
  }

  const register = mode === "register";
  return (
    <main className="page center">
      <form className="card login" onSubmit={submit}>
        <h1>BB Geo</h1>
        <div className="tabs">
          <button
            type="button"
            className={!register ? "tab on" : "tab"}
            onClick={() => setMode("login")}
          >
            เข้าสู่ระบบ
          </button>
          <button
            type="button"
            className={register ? "tab on" : "tab"}
            onClick={() => setMode("register")}
          >
            สมัครสมาชิก
          </button>
        </div>
        <label>
          username
          <input
            name="username"
            required
            minLength={3}
            maxLength={20}
            pattern="[A-Za-z0-9_]{3,20}"
            autoComplete="username"
            autoCapitalize="none"
          />
        </label>
        <label>
          password
          <input
            name="password"
            type="password"
            required
            minLength={8}
            autoComplete={register ? "new-password" : "current-password"}
          />
        </label>
        {register && (
          <label>
            ชื่อที่แสดง (เพื่อนจะเห็นชื่อนี้)
            <input
              name="name"
              required
              maxLength={20}
              autoComplete="nickname"
            />
          </label>
        )}
        {error && <p className="error">{error}</p>}
        <button className="primary" disabled={busy}>
          {busy
            ? register
              ? "กำลังสมัคร…"
              : "กำลังเข้าสู่ระบบ…"
            : register
              ? "สมัครและเข้าเล่น"
              : "เข้าเล่น"}
        </button>
      </form>
    </main>
  );
}

function Lobby({ onOpen }: { onOpen: (id: string) => void }) {
  const [rooms, setRooms] = useState<RoomSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    let stop = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      try {
        const out = await api<{ rooms: RoomSummary[] }>("/api/rooms");
        if (!stop) {
          setRooms(out.rooms);
          setError(null);
        }
      } catch (e) {
        if (!stop) setError(message(e));
      }
      if (!stop) timer = setTimeout(tick, 3000);
    };
    void tick();
    return () => {
      stop = true;
      clearTimeout(timer);
    };
  }, []);

  async function create() {
    setBusy("new");
    try {
      onOpen((await api<{ id: string }>("/api/rooms", {})).id);
    } catch (e) {
      setError(message(e));
      setBusy(null);
    }
  }

  async function enter(r: RoomSummary) {
    if (r.mine) return onOpen(r.id);
    setBusy(r.id);
    try {
      await api(`/api/rooms/${r.id}`, { action: "join" });
      onOpen(r.id);
    } catch (e) {
      setError(message(e));
      setBusy(null);
    }
  }

  return (
    <section className="card">
      <div className="board-head">
        <h2>ห้องที่เปิดอยู่</h2>
        <button
          className="primary"
          disabled={busy !== null}
          onClick={() => void create()}
        >
          {busy === "new" ? "กำลังสร้างห้อง…" : "+ สร้างห้อง"}
        </button>
      </div>
      {error && <p className="error">{error}</p>}
      {rooms === null ? (
        <p className="meta">กำลังโหลดรายการห้อง…</p>
      ) : rooms.length === 0 ? (
        <p className="meta">
          ยังไม่มีห้อง กดสร้างห้องแล้วชวนเพื่อนเข้ามาได้เลย
        </p>
      ) : (
        <ul className="rooms">
          {rooms.map((r) => (
            <li key={r.id}>
              <div>
                <strong>ห้องของ {r.hostName}</strong>
                <div className="meta">
                  {MAPS[r.map].label} · {r.rounds} รอบ · {r.seconds} วิ/รอบ ·{" "}
                  {r.players} คน ·{" "}
                  {r.status === "waiting"
                    ? "รอเริ่ม"
                    : r.status === "playing"
                      ? "กำลังเล่น"
                      : "จบแล้ว"}
                </div>
              </div>
              {r.mine ? (
                <button className="primary" onClick={() => onOpen(r.id)}>
                  กลับเข้าห้อง
                </button>
              ) : (
                <button
                  disabled={r.status !== "waiting" || busy !== null}
                  onClick={() => void enter(r)}
                >
                  {busy === r.id
                    ? "กำลังเข้า…"
                    : r.status === "waiting"
                      ? "เข้าร่วม"
                      : "กำลังเล่น"}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function MapTabs({ map, setMap }: { map: MapId; setMap: (m: MapId) => void }) {
  return (
    <div className="tabs">
      {MAP_IDS.map((m) => (
        <button
          key={m}
          className={m === map ? "tab on" : "tab"}
          onClick={() => setMap(m)}
        >
          {MAPS[m].label}
        </button>
      ))}
    </div>
  );
}

function Single({
  board,
  map,
  setMap,
  onPlay,
}: {
  board: Board;
  map: MapId;
  setMap: (m: MapId) => void;
  onPlay: (m: Mode) => void;
}) {
  const today = board.maps[map].today;
  const resumable =
    today.state === "playing" && savedToken(map, board.today) !== null;
  return (
    <>
      <MapTabs map={map} setMap={setMap} />
      <section className="cards">
        <div className="card">
          <h2>โจทย์ประจำวัน</h2>
          <p className="meta">
            {ROUNDS} จุดเหมือนกันทุกคน · 90 วินาทีต่อรอบ · เล่นได้วันละครั้ง ·
            นับเข้าอันดับ
          </p>
          {today.state === "done" && (
            <p>
              วันนี้ทำได้ <strong>{fmt(today.score)}</strong> /{" "}
              {fmt(ROUNDS * 5000)} คะแนน
            </p>
          )}
          {today.state === "new" && (
            <button className="primary" onClick={() => onPlay("daily")}>
              เริ่มโจทย์วันนี้
            </button>
          )}
          {today.state === "playing" &&
            (resumable ? (
              <button className="primary" onClick={() => onPlay("daily")}>
                เล่นต่อ
              </button>
            ) : (
              <>
                <p className="meta">
                  เริ่มไว้จากเครื่องหรือเบราว์เซอร์อื่น ถ้าเล่นที่นี่จะเริ่มรอบ
                  1 ใหม่และมีเครื่องหมาย ↻ ในอันดับ
                </p>
                <button onClick={() => onPlay("daily")}>
                  เริ่มใหม่ที่เครื่องนี้
                </button>
              </>
            ))}
        </div>
        <div className="card">
          <h2>โหมดฝึก</h2>
          <p className="meta">สุ่มจุดใหม่ทุกรอบ ไม่จับเวลา ไม่นับคะแนน</p>
          <button onClick={() => onPlay("practice")}>ฝึกเล่น</button>
        </div>
      </section>
    </>
  );
}

function Ranking({
  board,
  map,
  setMap,
}: {
  board: Board;
  map: MapId;
  setMap: (m: MapId) => void;
}) {
  const [period, setPeriod] = useState<"week" | "all">("week");
  const b: MapBoard = board.maps[map];
  const rows: Row[] = period === "week" ? b.week : b.all;
  return (
    <section className="card">
      <div className="board-head">
        <MapTabs map={map} setMap={setMap} />
        <div className="tabs small">
          <button
            className={period === "week" ? "tab on" : "tab"}
            onClick={() => setPeriod("week")}
          >
            สัปดาห์นี้
          </button>
          <button
            className={period === "all" ? "tab on" : "tab"}
            onClick={() => setPeriod("all")}
          >
            ทั้งหมด
          </button>
        </div>
      </div>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>#</th>
              <th className="name">ชื่อ</th>
              <th>เฉลี่ย/รอบ</th>
              <th>รอบ</th>
              <th>ชนะ</th>
              <th>คะแนนรวม</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr
                key={r.id}
                className={
                  [
                    r.id === board.me.id ? "me" : "",
                    r.rank === null ? "unranked" : "",
                  ]
                    .join(" ")
                    .trim() || undefined
                }
              >
                <td>{r.rank ?? "–"}</td>
                <td
                  className="name"
                  title={
                    r.restarts
                      ? `เริ่มโจทย์ประจำวันใหม่ ${r.restarts} ครั้ง`
                      : undefined
                  }
                >
                  {r.name}
                  {r.restarts ? " ↻" : ""}
                </td>
                <td>
                  <strong>{r.rounds ? fmt(r.avg) : "–"}</strong>
                </td>
                <td>{r.rounds}</td>
                <td>{r.wins}</td>
                <td>{fmt(r.points)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="meta">
        จัดอันดับด้วยคะแนนเฉลี่ยต่อรอบ (เล่นอย่างน้อย {board.minRounds}{" "}
        รอบถึงจะติดอันดับ) นับทั้งเกมในห้องและโจทย์ประจำวัน ·
        สัปดาห์เริ่มวันจันทร์ เวลาไทย · ชนะ = ได้ที่ 1 ในห้องที่มี 2 คนขึ้นไป ·
        ↻ = เริ่มโจทย์ประจำวันใหม่
      </p>
    </section>
  );
}
