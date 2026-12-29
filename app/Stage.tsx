'use client';

import { useEffect, useRef, type ReactNode } from 'react';
import { MAPS, type LatLng, type Loc, type MapId } from '@/lib/geo.ts';
import { message } from './client.ts';
import { AUTH_FAILURE_EVENT, MAP_ID, loadGoogleMaps } from './gmaps.ts';

export type Pin = { pos: LatLng; color: string; label?: string };

export type StageApi = {
  /** New round: clears every pin and puts the guess map back to its start view. */
  show(loc: Loc): void;
  /** The player's own pin (not sent yet), or null. */
  pin(): LatLng | null;
  /** The answer and everyone's pins, each with a line to the answer. */
  reveal(answer: LatLng, pins: Pin[]): void;
};

type Props = {
  map: MapId;
  canGuess: boolean;
  big: boolean;
  onReady: (api: StageApi) => void;
  onPin: (placed: boolean) => void;
  onStatus: (text: string | null) => void;
  onFatal: (text: string) => void;
  children?: ReactNode;
};

/** Street View on the full screen plus the guess map in the corner; shared by single play and rooms. */
export default function Stage(props: Props) {
  const svEl = useRef<HTMLDivElement>(null);
  const mapEl = useRef<HTMLDivElement>(null);
  // Google listeners outlive renders, so they read the latest props through this ref.
  const latest = useRef(props);
  useEffect(() => {
    latest.current = props;
  });

  useEffect(() => {
    const cfg = MAPS[latest.current.map];
    const status = (text: string | null) => latest.current.onStatus(text);
    let cancelled = false;
    let pano: google.maps.StreetViewPanorama | null = null;
    let gmap: google.maps.Map | null = null;
    let lib: {
      Marker: typeof google.maps.marker.AdvancedMarkerElement;
      Pin: typeof google.maps.marker.PinElement;
      Polyline: typeof google.maps.Polyline;
      Bounds: typeof google.maps.LatLngBounds;
    } | null = null;
    let loc: Loc | null = null;
    let fallbackTried = false;
    let pinPos: LatLng | null = null;
    let mine: google.maps.marker.AdvancedMarkerElement | null = null;
    let marks: google.maps.marker.AdvancedMarkerElement[] = [];
    let lines: google.maps.Polyline[] = [];
    let fitTimer: ReturnType<typeof setTimeout> | undefined;

    const pinEl = (background: string, glyphText?: string) =>
      new lib!.Pin({ background, borderColor: '#0b1220', glyphColor: '#ffffff', ...(glyphText ? { glyphText } : {}) });

    function clear() {
      clearTimeout(fitTimer);
      if (mine) mine.map = null;
      for (const m of marks) m.map = null;
      for (const l of lines) l.setMap(null);
      mine = null;
      pinPos = null;
      marks = [];
      lines = [];
    }

    function onPanoStatus() {
      if (!pano || !loc) return;
      if (String(pano.getStatus()) === 'OK') return status(null);
      if (!fallbackTried) {
        // The saved pano id is gone: look for current imagery at the same spot.
        fallbackTried = true;
        pano.setPosition({ lat: loc.lat, lng: loc.lng });
        return;
      }
      status('โหลดภาพจุดนี้ไม่ได้ ทายจากแผนที่ได้เลย');
    }

    function onMapClick(e: google.maps.MapMouseEvent) {
      if (!latest.current.canGuess || !e.latLng || !gmap || !lib) return;
      pinPos = e.latLng.toJSON();
      if (mine) mine.position = pinPos;
      else mine = new lib.Marker({ map: gmap, position: pinPos, content: pinEl('#3b82f6') });
      latest.current.onPin(true);
    }

    const api: StageApi = {
      show(l) {
        if (!pano || !gmap) return;
        clear();
        latest.current.onPin(false);
        loc = l;
        fallbackTried = false;
        gmap.setCenter(cfg.center);
        gmap.setZoom(cfg.zoom);
        // The same pano twice in a row fires no status change, so don't wait for one.
        status(pano.getPano() === l.pano ? null : 'กำลังโหลดภาพ Street View…');
        pano.setPano(l.pano);
        pano.setPov({ heading: l.heading, pitch: 0 });
        pano.setZoom(0);
      },
      pin: () => pinPos,
      reveal(answer, pins) {
        if (!gmap || !lib) return;
        const map = gmap;
        const { Marker, Polyline, Bounds } = lib;
        clear();
        const bounds = new Bounds();
        bounds.extend(answer);
        marks.push(new Marker({ map, position: answer, zIndex: 1000, content: pinEl('#22c55e', '★') }));
        for (const p of pins) {
          marks.push(new Marker({ map, position: p.pos, content: pinEl(p.color, p.label) }));
          lines.push(new Polyline({ map, path: [p.pos, answer], geodesic: true, strokeColor: p.color, strokeOpacity: 0.85, strokeWeight: 2 }));
          bounds.extend(p.pos);
        }
        // The map panel grows for the reveal; fit once it has its new size.
        fitTimer = setTimeout(() => {
          if (pins.length) map.fitBounds(bounds, 60);
          else {
            map.setCenter(answer);
            map.setZoom(Math.max(cfg.zoom, 4));
          }
        }, 150);
      },
    };

    const onAuthFailure = () => latest.current.onFatal('Google Maps ไม่รับ API key นี้ (ตรวจ billing, HTTP referrer และ API ที่เปิดไว้)');
    window.addEventListener(AUTH_FAILURE_EVENT, onAuthFailure);
    (async () => {
      try {
        status('กำลังโหลด Google Maps…');
        await loadGoogleMaps();
        const [sv, maps, marker, core] = await Promise.all([
          google.maps.importLibrary('streetView') as Promise<google.maps.StreetViewLibrary>,
          google.maps.importLibrary('maps') as Promise<google.maps.MapsLibrary>,
          google.maps.importLibrary('marker') as Promise<google.maps.MarkerLibrary>,
          google.maps.importLibrary('core') as Promise<google.maps.CoreLibrary>,
        ]);
        if (cancelled || !svEl.current || !mapEl.current) return;
        pano = new sv.StreetViewPanorama(svEl.current, {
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
        pano.addListener('status_changed', onPanoStatus);
        gmap = new maps.Map(mapEl.current, {
          center: cfg.center,
          zoom: cfg.zoom,
          mapId: MAP_ID,
          disableDefaultUI: true,
          zoomControl: true,
          clickableIcons: false,
          gestureHandling: 'greedy',
        });
        gmap.addListener('click', onMapClick);
        lib = { Marker: marker.AdvancedMarkerElement, Pin: marker.PinElement, Polyline: maps.Polyline, Bounds: core.LatLngBounds };
        status(null);
        latest.current.onReady(api);
      } catch (e) {
        if (!cancelled) latest.current.onFatal(message(e));
      }
    })();

    return () => {
      cancelled = true;
      window.removeEventListener(AUTH_FAILURE_EVENT, onAuthFailure);
      clearTimeout(fitTimer);
      if (pano) google.maps.event.clearInstanceListeners(pano);
      if (gmap) google.maps.event.clearInstanceListeners(gmap);
    };
  }, []);

  return (
    <>
      <div ref={svEl} className="sv" />
      <div className={props.big ? 'guess big' : 'guess'}>
        <div ref={mapEl} className="gmap" />
        {props.children}
      </div>
    </>
  );
}
