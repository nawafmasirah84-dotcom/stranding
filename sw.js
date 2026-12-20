/* Service Worker — يجعل الاستمارة تعمل بدون إنترنت بعد أول فتح
   الإصدار 9: الصفحة تُجلب من الشبكة أولاً (حتى تصل التحديثات فوراً)،
   والصور والأيقونات من الذاكرة أولاً (لأنها ثابتة لا تتغير).            */
var CACHE = "stranding-om-v10";
var SHELL = ["./", "./index.html", "./manifest.webmanifest", "./icon-192.png", "./icon-512.png"];

self.addEventListener("install", function (e) {
  e.waitUntil(
    caches.open(CACHE)
      .then(function (c) { return c.addAll(SHELL); })
      .catch(function () {})
      .then(function () { return self.skipWaiting(); })
  );
});

self.addEventListener("activate", function (e) {
  e.waitUntil(caches.keys().then(function (ks) {
    return Promise.all(ks.map(function (k) { return k === CACHE ? null : caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});

self.addEventListener("message", function (e) {
  if (e.data === "skipWaiting") self.skipWaiting();
});

function isDoc(req) {
  return req.mode === "navigate" ||
         (req.headers.get("accept") || "").indexOf("text/html") >= 0;
}
function isAsset(url) {
  /* لا بد من إسقاط ?query أولاً، وإلا فشل الفحص مع روابط كسر الذاكرة المؤقتة */
  var p = String(url).split("?")[0].split("#")[0];
  return /\.(jpg|jpeg|png|webp|svg|webmanifest|ico)$/i.test(p);
}

self.addEventListener("fetch", function (e) {
  var req = e.request;
  if (req.method !== "GET") return;
  if (req.url.indexOf("http") !== 0) return;

  /* ١) الصفحة نفسها: الشبكة أولاً — أي رفع جديد يظهر فوراً.
        إن انقطع الإنترنت نرجع للنسخة المحفوظة.                       */
  if (isDoc(req)) {
    e.respondWith(
      fetch(req).then(function (r) {
        if (r && r.ok) {
          var cp = r.clone();
          caches.open(CACHE).then(function (c) { c.put("./index.html", cp); });
        }
        return r;
      }).catch(function () {
        return caches.match("./index.html").then(function (hit) {
          return hit || caches.match("./");
        });
      })
    );
    return;
  }

  /* ٢) الصور والأيقونات: الذاكرة أولاً ثم الشبكة — أسرع وأوفر للبيانات. */
  if (isAsset(req.url)) {
    e.respondWith(
      caches.match(req).then(function (hit) {
        if (hit) return hit;
        return fetch(req).then(function (r) {
          if (r && r.ok) {
            var cp = r.clone();
            caches.open(CACHE).then(function (c) { c.put(req, cp); });
          }
          return r;
        }).catch(function () {
          return new Response("", { status: 504, statusText: "offline" });
        });
      })
    );
    return;
  }

  /* ٣) بقية الطلبات: الشبكة ثم الذاكرة.
        لا نُرجع أبداً صفحة index.html بديلاً عن ملف غير موجود — إرجاع HTML مكان صورة
        يُخفي الخطأ الحقيقي ويجعل التشخيص مستحيلاً.                                   */
  e.respondWith(
    fetch(req).then(function (r) {
      if (r && r.ok) { var cp = r.clone(); caches.open(CACHE).then(function (c) { c.put(req, cp); }); }
      return r;
    }).catch(function () {
      return caches.match(req).then(function (hit) {
        return hit || new Response("", { status: 504, statusText: "offline" });
      });
    })
  );
});
