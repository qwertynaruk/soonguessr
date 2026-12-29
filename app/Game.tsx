"use client";

import { useEffect, useRef, useState } from "react";
import {
  MAPS,
  ROUNDS,
  distanceKm,
  points,
  type LatLng,
  type MapId,
} from "@/lib/geo.ts";
import {
  ApiError,
  api,
  fmt,
  km as fmtKm,
  saveToken,
  savedToken,
  type Loc,
} from "./client.ts";
import { AUTH_FAILURE_EVENT, MAP_ID, loadGoogleMaps } from "./gmaps.ts";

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
  guess: LatLng | null;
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
  result: Omit<RoundResult, "guess">;
  token?: string;
  final?: { score: number; rounds: number[] };
};
type Maps = {
  pano: google.maps.StreetViewPanorama;
  map: google.maps.Map;
  Marker: typeof google.maps.marker.AdvancedMarkerElement;
  Pin: typeof google.maps.marker.PinElement;
  Polyline: typeof google.maps.Polyline;
  Bounds: typeof google.maps.LatLngBounds;
  guess?: google.maps.marker.AdvancedMarkerElement;
  answer?: google.maps.marker.AdvancedMarkerElement;
  line?: google.maps.Polyline;
};

const message = (e: unknown) =>
  e instanceof Error ? e.message : "เกิดข้อผิดพลาด";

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
  const svEl = useRef<HTMLDivElement>(null);
  const mapEl = useRef<HTMLDivElement>(null);
  // Google objects and per-round data live in refs: map listeners read them outside React renders.
  const gm = useRef<Maps | null>(null);
  const loc = useRef<Loc | null>(null);
  const guess = useRef<LatLng | null>(null);
  const token = useRef<string | null>(null);
  const date = useRef(today);
  const scoresRef = useRef<number[]>([]);
  const phaseRef = useRef<Phase>("loading");
  const fallbackTried = useRef(false);
  const fitTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const [phase, setPhaseState] = useState<Phase>("loading");
  const [status, setStatus] = useState<string | null>("กำลังโหลด Google Maps…");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [round, setRound] = useState(0);
  const [scores, setScores] = useState<number[]>([]);
  const [last, setLast] = useState<RoundResult | null>(null);
  const [hasGuess, setHasGuess] = useState(false);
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

  function clearMarks() {
    const g = gm.current;
    if (!g) return;
    if (g.guess) g.guess.map = null;
    if (g.answer) g.answer.map = null;
    g.line?.setMap(null);
    g.guess = g.answer = g.line = undefined;
  }

  function show(l: Loc) {
    const g = gm.current;
    if (!g) return;
    loc.current = l;
    fallbackTried.current = false;
    g.map.setCenter(cfg.center);
    g.map.setZoom(cfg.zoom);
    // Same pano twice in a row fires no status change, so don't wait for one.
    setStatus(g.pano.getPano() === l.pano ? null : "กำลังโหลดภาพ Street View…");
    g.pano.setPano(l.pano);
    g.pano.setPov({ heading: l.heading, pitch: 0 });
    g.pano.setZoom(0);
  }

  function onPanoStatus() {
    const g = gm.current;
    const l = loc.current;
    if (!g || !l) return;
    if (String(g.pano.getStatus()) === "OK") return setStatus(null);
    if (!fallbackTried.current) {
      // The saved pano id is gone: look for current imagery at the same spot.
      fallbackTried.current = true;
      g.pano.setPosition({ lat: l.lat, lng: l.lng });
      return;
    }
    setStatus("โหลดภาพจุดนี้ไม่ได้ ทายจากแผนที่ได้เลย");
  }

  function placeGuess(ll: LatLng) {
    const g = gm.current;
    if (!g || phaseRef.current !== "guessing") return;
    guess.current = ll;
    setHasGuess(true);
    if (g.guess) g.guess.position = ll;
    else
      g.guess = new g.Marker({
        map: g.map,
        position: ll,
        content: new g.Pin({
          background: "#3b82f6",
          borderColor: "#1e3a8a",
          glyphColor: "#ffffff",
        }),
      });
  }

  async function nextRound() {
    clearMarks();
    guess.current = null;
    setHasGuess(false);
    setLast(null);
    setNotice(null);
    setDeadline(null);
    setPhase("loading");
    setStatus(`กำลังเตรียมรอบ ${scoresRef.current.length + 1}/${ROUNDS}…`);
    try {
      if (mode === "practice") {
        const { loc: l } = await api<{ loc: Loc }>(`/api/practice?map=${map}`);
        setRound(scoresRef.current.length);
        show(l);
        setPhase("guessing");
        return;
      }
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
      show(r.loc);
      setPhase("guessing");
    } catch (e) {
      if (e instanceof ApiError && e.status === 401)
        return fatal("เซสชันหมดอายุ กลับหน้าหลักแล้วเข้าสู่ระบบใหม่");
      fatal(message(e));
    }
  }

  function reveal(res: RoundResult) {
    const g = gm.current;
    if (!g) return;
    g.answer = new g.Marker({
      map: g.map,
      position: res.answer,
      zIndex: 2,
      content: new g.Pin({
        background: "#22c55e",
        borderColor: "#14532d",
        glyphColor: "#ffffff",
      }),
    });
    const fit = () => {
      if (!res.guess) {
        g.map.setCenter(res.answer);
        g.map.setZoom(Math.max(cfg.zoom, 4));
        return;
      }
      const b = new g.Bounds();
      b.extend(res.guess);
      b.extend(res.answer);
      g.map.fitBounds(b, 60);
    };
    if (res.guess) {
      g.line = new g.Polyline({
        map: g.map,
        path: [res.guess, res.answer],
        geodesic: true,
        strokeColor: "#facc15",
        strokeWeight: 3,
      });
    }
    // The map panel grows for the result view; fit once it has its new size.
    clearTimeout(fitTimer.current);
    fitTimer.current = setTimeout(fit, 150);
  }

  async function submit() {
    const l = loc.current;
    if (phaseRef.current !== "guessing" || !l) return;
    const gs = guess.current;
    setPhase("submitting");
    setNotice(null);
    try {
      let res: RoundResult;
      if (mode === "daily") {
        const r = await api<DailyGuess>("/api/daily/guess", {
          token: token.current,
          guess: gs,
        });
        res = { ...r.result, guess: gs };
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
          guess: gs,
        };
      }
      setScoresBoth([...scoresRef.current, res.points]);
      setLast(res);
      setDeadline(null);
      setStatus(null);
      reveal(res);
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

  useEffect(() => {
    let cancelled = false;
    const onAuthFailure = () =>
      fatal(
        "Google Maps ไม่รับ API key นี้ (ตรวจ billing, HTTP referrer และ API ที่เปิดไว้)",
      );
    window.addEventListener(AUTH_FAILURE_EVENT, onAuthFailure);
    (async () => {
      try {
        await loadGoogleMaps();
        const [sv, maps, marker, core] = await Promise.all([
          google.maps.importLibrary(
            "streetView",
          ) as Promise<google.maps.StreetViewLibrary>,
          google.maps.importLibrary("maps") as Promise<google.maps.MapsLibrary>,
          google.maps.importLibrary(
            "marker",
          ) as Promise<google.maps.MarkerLibrary>,
          google.maps.importLibrary("core") as Promise<google.maps.CoreLibrary>,
        ]);
        if (cancelled || !svEl.current || !mapEl.current) return;
        const pano = new sv.StreetViewPanorama(svEl.current, {
          addressControl: false,
          showRoadLabels: false,
          linksControl: true,
          clickToGo: true,
          fullscreenControl: false,
          enableCloseButton: false,
          imageDateControl: false,
          motionTracking: false,
          motionTrackingControl: false,
          // Bottom-right is under the guess map.
          panControlOptions: { position: core.ControlPosition.LEFT_BOTTOM },
          zoomControlOptions: { position: core.ControlPosition.LEFT_BOTTOM },
        });
        pano.addListener("status_changed", onPanoStatus);
        const gmap = new maps.Map(mapEl.current, {
          center: cfg.center,
          zoom: cfg.zoom,
          mapId: MAP_ID,
          disableDefaultUI: true,
          zoomControl: true,
          clickableIcons: false,
          gestureHandling: "greedy",
        });
        gmap.addListener(
          "click",
          (e: google.maps.MapMouseEvent) =>
            e.latLng && placeGuess(e.latLng.toJSON()),
        );
        gm.current = {
          pano,
          map: gmap,
          Marker: marker.AdvancedMarkerElement,
          Pin: marker.PinElement,
          Polyline: maps.Polyline,
          Bounds: core.LatLngBounds,
        };
        await nextRound();
      } catch (e) {
        if (!cancelled) fatal(message(e));
      }
    })();
    return () => {
      cancelled = true;
      window.removeEventListener(AUTH_FAILURE_EVENT, onAuthFailure);
      clearTimeout(fitTimer.current);
      const g = gm.current;
      if (g) {
        google.maps.event.clearInstanceListeners(g.pano);
        google.maps.event.clearInstanceListeners(g.map);
      }
      gm.current = null;
    };
    // Runs once per mounted game; everything it touches lives in refs.
  }, []);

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
      <div ref={svEl} className="sv" />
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

      <div className={phase === "result" ? "guess big" : "guess"}>
        <div ref={mapEl} className="gmap" />
        {playing && (
          <div className="guess-bar">
            {notice && <div className="notice">{notice}</div>}
            <button
              className="primary"
              disabled={!hasGuess || phase === "submitting"}
              onClick={() => void submit()}
            >
              {phase === "submitting"
                ? "กำลังส่งคำตอบ…"
                : hasGuess
                  ? "ทาย"
                  : "คลิกแผนที่เพื่อปักหมุด"}
            </button>
          </div>
        )}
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
