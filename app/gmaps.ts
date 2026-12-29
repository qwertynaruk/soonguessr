const KEY = process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY;
// Advanced markers need a Map ID; DEMO_MAP_ID works until you create your own.
export const MAP_ID = process.env.NEXT_PUBLIC_GOOGLE_MAP_ID || "DEMO_MAP_ID";
export const AUTH_FAILURE_EVENT = "bbgeo:maps-auth-failure";

let loading: Promise<void> | null = null;

export function loadGoogleMaps(): Promise<void> {
  if (!KEY)
    return Promise.reject(
      new Error(
        "ยังไม่ได้ตั้งค่า NEXT_PUBLIC_GOOGLE_MAPS_API_KEY (ใส่ใน .env.local แล้วรัน npm run dev ใหม่)",
      ),
    );
  loading ??= new Promise<void>((resolve, reject) => {
    const w = window as unknown as Record<string, () => void>;
    w.__bbgeoMapsReady = () => resolve();
    // Google calls this when the key is rejected (billing, referrer or API restrictions).
    w.gm_authFailure = () =>
      window.dispatchEvent(new Event(AUTH_FAILURE_EVENT));
    const s = document.createElement("script");
    s.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(KEY)}&v=weekly&loading=async&language=th&callback=__bbgeoMapsReady`;
    s.async = true;
    s.onerror = () => {
      loading = null;
      s.remove();
      reject(
        new Error("โหลด Google Maps ไม่สำเร็จ ตรวจอินเทอร์เน็ตแล้วลองใหม่"),
      );
    };
    document.head.append(s);
  });
  return loading;
}
