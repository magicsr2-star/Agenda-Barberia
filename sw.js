/* Agenda Barbería — service worker
   Red primero para el HTML y los archivos de la app (así una versión
   nueva publicada se ve al momento), con la caché como respaldo sin
   conexión. Todo lo de otro origen (Supabase, fuentes, CDN) va directo
   a la red y nunca se guarda aquí. Sube el número de versión al cambiar
   los archivos base para tirar la caché anterior. */
var CACHE = "agenda-v31";
var CORE = ["./", "./index.html", "./manifest.webmanifest", "./icon-192.png", "./icon-512.png"];

self.addEventListener("install", function (e) {
  e.waitUntil(
    caches.open(CACHE).then(function (c) { return c.addAll(CORE); }).then(function () { return self.skipWaiting(); })
  );
});

self.addEventListener("activate", function (e) {
  e.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.filter(function (k) { return k !== CACHE; }).map(function (k) { return caches.delete(k); }));
    }).then(function () { return self.clients.claim(); })
  );
});

/* Avisos push: el servidor (Supabase) manda el aviso cuando entra una
   solicitud nueva. El payload puede traer title/body ya armados, o los
   datos sueltos (nombre/name, servicio/service, dia/date, hora/time) y
   aquí se arma el texto "Nueva solicitud de cita: …". */
self.addEventListener("push", function (e) {
  var data = {};
  if (e.data) {
    try { data = e.data.json() || {}; }
    catch (err) { try { data = { body: e.data.text() }; } catch (err2) {} }
  }
  var title = data.title || "Nueva solicitud de cita";
  var body = data.body || "";
  if (!body) {
    var nombre = data.nombre || data.name || data.cliente || "";
    var servicio = data.servicio || data.service || "";
    var dia = data.dia || data.date || "";
    var hora = data.hora || data.time || "";
    if (nombre || servicio) {
      body = "Nueva solicitud de cita: " + nombre + (servicio ? " — " + servicio : "") + ((dia || hora) ? ", " + (dia + " " + hora).trim() : "");
    } else {
      body = "Entró una solicitud nueva de cita. Toca para verla.";
    }
  }
  /* Prioridad 6 (A12): cada solicitud lleva su PROPIA etiqueta
     (tag). Con una etiqueta fija, la segunda notificación REEMPLAZABA
     a la primera en la bandeja y la primera solicitud se perdía de
     vista; ahora cada aviso se apila como notificación separada: se
     usa el id de la solicitud si el payload lo trae y, si no, una
     marca única por aviso. */
  var reqTag = data.request_id || data.requestId || data.id || data.solicitud_id || data.tag || "";
  var tag = "nueva-solicitud-" + (reqTag ? String(reqTag) : (Date.now() + "-" + Math.random().toString(36).slice(2, 8)));
  var opts = {
    body: body,
    icon: "./icon-192.png",
    badge: "./icon-192.png",
    tag: tag,
    vibrate: [180, 80, 180],
    /* El aviso siempre abre en Solicitudes, aunque el payload del
       servidor traiga otra URL (p. ej. la pantalla principal). */
    data: { url: "./#solicitudes" }
  };
  e.waitUntil(self.registration.showNotification(title, opts));
});

/* Al tocar el aviso: si la app ya está abierta se le pasa el foco y se
   le pide que muestre Solicitudes; si no, se abre en Solicitudes. */
self.addEventListener("notificationclick", function (e) {
  e.notification.close();
  var target = "./#solicitudes";
  e.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(function (list) {
      for (var i = 0; i < list.length; i++) {
        var c = list[i];
        if (new URL(c.url).origin === self.location.origin && "focus" in c) {
          try { c.postMessage({ type: "agenda-open-solicitudes" }); } catch (err) {}
          return c.focus();
        }
      }
      if (self.clients.openWindow) return self.clients.openWindow(target);
    })
  );
});

self.addEventListener("fetch", function (e) {
  if (e.request.method !== "GET") return;
  var url = new URL(e.request.url);
  if (url.origin !== self.location.origin) return;
  e.respondWith(
    fetch(e.request, { cache: "no-cache" }).then(function (res) {
      /* Solo se guarda una respuesta buena: un error del servidor o un
         404 jamás debe quedar como "la app" en la caché sin conexión. */
      if (res && res.ok) {
        var copy = res.clone();
        caches.open(CACHE).then(function (c) { c.put(e.request, copy); });
      }
      return res;
    }).catch(function () {
      return caches.match(e.request, { ignoreSearch: true });
    })
  );
});
