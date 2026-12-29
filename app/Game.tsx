"use client";

import { useEffect, useRef, useState } from "react";
import {
  MAPS,
  ROUNDS,
  distanceKm,
  points,
  type LatLng,
  type Loc,
  type MapId,
} from "@/lib/geo.ts";
import {
  ApiError,
  api,
  fmt,
  km as fmtKm,
  message,
  saveToken,
  savedToken,
} from "./client.ts";
import Stage, { type StageApi } from "./Stage.tsx";

export type Mode = "daily" | "practice";
type Phase =
  | "loading"
  | "guessing"
  | "submitting"
  | "result"
  | "summary"
  | "error";
type RoundResult = {
  points: number;
  km: number | null;
  late: boolean;
  answer: LatLng;
};
type DailyRound =
  | {
      status: "play";
      token: string;
      date: string;
      round: number;
      scores: number[];
      msLeft: number;
      loc: Loc;
    }
  | { status: "done"; score: number };
type DailyGuess = {
  result: RoundResult;
  token?: string;
  final?: { score: number; rounds: number[] };
};

/** Single play: today's challenge (server-scored, timed) or practice (scored here, untimed). */
export default function Game({
  mode,
  map,
  today,
  onExit,
}: {
  mode: Mode;
  map: MapId;
  today: string;
  onExit: () => void;
}) {
  const cfg = MAPS[map];
  const stage = useRef<StageApi | null>(null);
  const loc = useRef<Loc | null>(null);
  const token = useRef<string | null>(null);
  const date = useRef(today);
  const scoresRef = useRef<number[]>([]);
  const phaseRef = useRef<Phase>("loading");

  const [phase, setPhaseState] = useState<Phase>("loading");
  const [status, setStatus] = useState<string | null>("กำลังโหลด Google Maps…");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [round, setRound] = useState(0);
  const [scores, setScores] = useState<number[]>([]);
  const [last, setLast] = useState<RoundResult | null>(null);
  const [hasPin, setHasPin] = useState(false);
  const [deadline, setDeadline] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [final, setFinal] = useState<number | null>(null);

  function setPhase(p: Phase) {
    phaseRef.current = p;
    setPhaseState(p);
  }

  function fatal(text: string) {
    setError(text);
    setStatus(null);
    setPhase("error");
  }

  function setScoresBoth(list: number[]) {
    scoresRef.current = list;
    setScores(list);
  }

  async function nextRound() {
    setLast(null);
    setNotice(null);
    setDeadline(null);
    setPhase("loading");
    setStatus(`กำลังเตรียมรอบ ${scoresRef.current.length + 1}/${ROUNDS}…`);
    try {
      let l: Loc;
      if (mode === "practice") {
        l = (await api<{ loc: Loc }>(`/api/practice?map=${map}`)).loc;
        setRound(scoresRef.current.length);
      } else {
        const saved = token.current ?? savedToken(map, today);
        let r: DailyRound;
        try {
          r = await api<DailyRound>(
            "/api/daily/round",
            saved ? { token: saved } : { map },
          );
        } catch (e) {
          if (
            !(
              saved &&
              !token.current &&
              e instanceof ApiError &&
              e.status === 400
            )
          )
            throw e;
          saveToken(map, today, null); // stale token from an old secret or build
          r = await api<DailyRound>("/api/daily/round", { map });
        }
        if (r.status === "done") {
          setFinal(r.score);
          setStatus(null);
          setPhase("summary");
          return;
        }
        token.current = r.token;
        date.current = r.date;
        saveToken(map, r.date, r.token);
        setScoresBoth(r.scores);
        setRound(r.round);
        setDeadline(Date.now() + r.msLeft);
        l = r.loc;
      }
      loc.current = l;
      stage.current?.show(l);
      setPhase("guessing");
    } catch (e) {
      if (e instanceof ApiError && e.status === 401)
        return fatal("เซสชันหมดอายุ กลับหน้าหลักแล้วเข้าสู่ระบบใหม่");
      fatal(message(e));
    }
  }

  async function submit() {
    const l = loc.current;
    if (phaseRef.current !== "guessing" || !l) return;
    const gs = stage.current?.pin() ?? null;
    setPhase("submitting");
    setNotice(null);
    try {
      let res: RoundResult;
      if (mode === "daily") {
        const r = await api<DailyGuess>("/api/daily/guess", {
          token: token.current,
          guess: gs,
        });
        res = r.result;
        if (r.token) {
          token.current = r.token;
          saveToken(map, date.current, r.token);
        }
        if (r.final) {
          token.current = null;
          saveToken(map, date.current, null);
          setFinal(r.final.score);
        }
      } else {
        const d = gs ? distanceKm(gs, l) : null;
        res = {
          points: d === null ? 0 : points(d, cfg.maxKm),
          km: d,
          late: false,
          answer: { lat: l.lat, lng: l.lng },
        };
      }
      setScoresBoth([...scoresRef.current, res.points]);
      setLast(res);
      setDeadline(null);
      setStatus(null);
      stage.current?.reveal(
        res.answer,
        gs ? [{ pos: gs, color: "#3b82f6" }] : [],
      );
      setPhase("result");
    } catch (e) {
      if (e instanceof ApiError && e.status === 401)
        return fatal("เซสชันหมดอายุ กลับหน้าหลักแล้วเข้าสู่ระบบใหม่");
      // Nothing was saved, so the same guess can be sent again. The pause keeps an
      // expired clock from re-sending in a tight loop while the network is down.
      setNotice(`${message(e)} กำลังลองใหม่…`);
      setTimeout(() => setPhase("guessing"), 2000);
    }
  }

  function next() {
    if (scoresRef.current.length >= ROUNDS) setPhase("summary");
    else void nextRound();
  }

  function playAgain() {
    setScoresBoth([]);
    setFinal(null);
    void nextRound();
  }

  function exit() {
    if (
      mode === "daily" &&
      phaseRef.current === "guessing" &&
      !confirm("ออกตอนนี้ได้ แต่เวลาของรอบนี้ยังเดินต่อ ออกเลยไหม?")
    )
      return;
    onExit();
  }

  // Round clock (daily only). At zero the current pin is sent, or "no guess".
  useEffect(() => {
    if (phase !== "guessing" || deadline === null) return;
    const id = setInterval(() => {
      const t = Date.now();
      setNow(t);
      if (t >= deadline) {
        clearInterval(id);
        void submit();
      }
    }, 250);
    return () => clearInterval(id);
  }, [phase, deadline]);

  const total = scores.reduce((a, b) => a + b, 0);
  const secondsLeft =
    deadline === null ? null : Math.max(0, Math.ceil((deadline - now) / 1000));
  const playing = phase === "guessing" || phase === "submitting";

  return (
    <div className="game">
      <Stage
        map={map}
        canGuess={phase === "guessing"}
        big={phase === "result"}
        onReady={(a) => {
          stage.current = a;
          void nextRound();
        }}
        onPin={setHasPin}
        onStatus={setStatus}
        onFatal={fatal}
      >
        {playing && (
          <div className="guess-bar">
            {notice && <div className="notice">{notice}</div>}
            <button
              className="primary"
              disabled={!hasPin || phase === "submitting"}
              onClick={() => void submit()}
            >
              {phase === "submitting"
                ? "กำลังส่งคำตอบ…"
                : hasPin
                  ? "ทาย"
                  : "คลิกแผนที่เพื่อปักหมุด"}
            </button>
          </div>
        )}
      </Stage>
      {status && (playing || phase === "loading") && (
        <div className="status">{status}</div>
      )}

      <div className="hud">
        <span>
          {cfg.label} · {mode === "daily" ? "โจทย์ประจำวัน" : "โหมดฝึก"}
        </span>
        <span>
          รอบ {Math.min(round + 1, ROUNDS)}/{ROUNDS}
        </span>
        <span>{fmt(total)} คะแนน</span>
        {secondsLeft !== null && playing && (
          <span className={secondsLeft <= 10 ? "timer low" : "timer"}>
            ⏱ {secondsLeft} วิ
          </span>
        )}
        <button onClick={exit}>ออก</button>
      </div>

      {phase === "result" && last && (
        <div className="card result-card">
          <div className="card-head">
            <div>
              <strong>
                รอบ {round + 1}: +{fmt(last.points)} คะแนน
              </strong>
              <div className="meta">
                {last.late
                  ? "หมดเวลา รอบนี้ไม่ได้คะแนน"
                  : last.km === null
                    ? "ไม่ได้ปักหมุด"
                    : `ห่างจากจุดจริง ${fmtKm(last.km)}`}
              </div>
            </div>
            <div className="actions">
              <button className="primary" onClick={next}>
                {scores.length >= ROUNDS ? "ดูสรุป" : "รอบถัดไป"}
              </button>
            </div>
          </div>
        </div>
      )}

      {phase === "summary" && (
        <div className="overlay">
          <div className="card summary">
            <h2>{mode === "daily" ? "จบโจทย์ประจำวัน" : "จบโหมดฝึก"}</h2>
            <p className="big-score">
              {fmt(final ?? total)} / {fmt(ROUNDS * 5000)}
            </p>
            {scores.length > 0 ? (
              <ol>
                {scores.map((s, i) => (
                  <li key={i}>
                    รอบ {i + 1}: {fmt(s)}
                  </li>
                ))}
              </ol>
            ) : (
              <p className="meta">
                วันนี้เล่นแผนที่นี้ไปแล้ว พรุ่งนี้ 00:00 น. มีโจทย์ใหม่
              </p>
            )}
            {mode === "daily" && scores.length > 0 && (
              <p className="meta">บันทึกคะแนนแล้ว</p>
            )}
            <div className="actions">
              {mode === "practice" && (
                <button onClick={playAgain}>เล่นอีกรอบ</button>
              )}
              <button className="primary" onClick={onExit}>
                กลับหน้าหลัก
              </button>
            </div>
          </div>
        </div>
      )}

      {phase === "error" && (
        <div className="overlay">
          <div className="card summary">
            <h2>มีปัญหา</h2>
            <p>{error}</p>
            <div className="actions">
              <button className="primary" onClick={onExit}>
                กลับหน้าหลัก
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
