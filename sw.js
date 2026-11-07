// Admin апп-ын service worker. Admin нь PIN-тэй API-аар ажилладаг тул офлайнд
// ажиллахгүй; энд зөвхөн (1) суулгах боломжийг хангах, (2) статик файлуудыг
// (CSS, icon, фонт) хурдан ачаалах зорилготой. API дуудлагыг (/.netlify/functions/*)
// БОЛОН HTML хуудсыг хэзээ ч кэшлэхгүй — шинэчлэл шууд харагдана.
const CACHE = "kidsbook-admin-static-v1";

self.addEventListener("install", () => self.skipWaiting());

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

const OFFLINE_HTML =
  '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
  '<body style="font-family:system-ui;background:#FBF3E7;color:#2E2247;display:flex;min-height:100vh;align-items:center;justify-content:center;text-align:center;padding:24px">' +
  "<div><h2>Интернэт холболт алга</h2><p>Холболтоо шалгаад дахин оролдоно уу.</p>" +
  '<button onclick="location.reload()" style="font-size:16px;padding:12px 22px;border:0;border-radius:999px;background:#E8A93B;color:#fff;font-weight:700">Дахин ачаалах</button></div>';

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return;
  if (url.pathname.startsWith("/.netlify/")) return; // API — үргэлж сүлжээгээр

  // HTML хуудас: сүлжээгээр; холболт тасарвал офлайн мэдэгдэл
  if (req.mode === "navigate") {
    event.respondWith(
      fetch(req).catch(() => new Response(OFFLINE_HTML, { headers: { "Content-Type": "text/html; charset=utf-8" } }))
    );
    return;
  }

  // Статик файл (icon, фонт, css): сүлжээ эхлээд, амжилттай бол кэшэнд шинэчилнэ
  if (/\.(png|jpg|jpeg|webp|svg|ico|ttf|woff2?|css|webmanifest)$/i.test(url.pathname)) {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok && !res.redirected) {
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put(req, copy));
          }
          return res;
        })
        .catch(() => caches.match(req))
    );
  }
});
