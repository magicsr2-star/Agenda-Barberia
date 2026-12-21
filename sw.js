/* Agenda Barbería — service worker
   FIX-ROBUSTEZ: precaché del index, la librería local de Supabase
   (versión fija) y los íconos. El index va red-primero con espera
   corta: si la red tarda más de 2.5 s y hay copia guardada, se sirve
   la copia al instante y la red actualiza la caché en segundo plano
   (stale-while-revalidate con gracia), así una versión nueva sigue
   entrando sin esperar datos lentos. Los archivos fijos (librería,
   íconos, manifiesto) van caché-primero con revalidación. Todo lo de
   otro origen (Supabase, fuentes) va directo a la red y nunca se
   guarda aquí. Sube el número de versión al cambiar los archivos
   base para tirar la caché anterior.

   FIX-CACHÉ-VIEJA (v35, falla vista en celular real): la v34 se
   publicó y el celular siguió abriendo la versión anterior aunque
   se cerrara y reabriera. Dos raíces: (1) el precaché usaba
   cache.addAll(), que pide los archivos a la caché HTTP del
   navegador; GitHub Pages guarda el index 10 minutos (max-age=600),
   así que el worker NUEVO precargaba el index VIEJO y la caché nueva
   nacía vieja. (2) En el fetch del index, la descarga de fondo que
   actualiza la caché no llevaba e.waitUntil(): al servirse la copia
   guardada tras la gracia, el navegador podía matar al worker antes
   de que la descarga terminara (datos lentos), la caché nunca se
   actualizaba y cada apertura repetía la versión vieja.
   Corrección: el precaché pide todo con cache:"reload" (salta la
   caché HTTP), la descarga de fondo siempre lleva waitUntil, y si
   llegó una versión distinta a la que se sirvió de la copia, se
   avisa a la página para que se recargue sola una vez (la página
   respeta si el cliente está a mitad de agendar). */
/* v37: redes sociales y botón Cómo llegar (Maps) en la vista del
   cliente, configurables por el barbero.
   v41 (app puente, sin publicar): la app usa las funciones seguras
   de la Fase A (perfil por código, huecos, código/nombre y push por
   RPC) en vez de leer shops/slots/push_subscriptions directo, y el
   cliente ya no se suscribe en vivo a slots (sondeo de 30 s).
   v42 (paquete carga 2026-12-21, sin publicar): preconnect a
   Supabase, cancelación real de peticiones en reintentos, una sola
   descarga de horarios en vuelo, semana visible primero y resto en
   segundo plano (sondeo solo de la semana visible) y "Mi cita" en
   paralelo sin esperar la sesión anónima en serie. Sin cambios en
   enlaces, códigos, alias, reserva ni seguridad. */
var CACHE = "agenda-v42";
/* Paquete ligero (vista previa, sin publicar): icon-512.png (91 KB)
   sale del precaché — el cliente que reserva no lo necesita; sigue
   en el manifest y se baja solo si alguien instala la app.
   icon-192.png (20 KB) se queda: es el icono/badge de las
   notificaciones push y el apple-touch-icon. */
var CORE = ["./index.html", "./assets/supabase-2.120.1.min.js", "./manifest.webmanifest", "./icon-192.png"];

self.addEventListener("install", function (e) {
  e.waitUntil(
    caches.open(CACHE).then(function (c) {
      /* cache:"reload" en cada archivo: el precaché jamás debe salir
         de la caché HTTP, o el worker nuevo nace con el index viejo
         (raíz 1 de la falla). Un archivo que falle no tumba la
         instalación: el fetch de abajo lo trae de la red. */
      return Promise.all(CORE.map(function (u) {
        return fetch(u, { cache: "reload" }).then(function (res) {
          if (res && res.ok) return c.put(u, res);
        }).catch(function () {});
      }));
    }).then(function () { return self.skipWaiting(); })
  );
});

self.addEventListener("activate", function (e) {
  e.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.filter(function (k) { return k !== CACHE; }).map(function (k) { return caches.delete(k); }));
    }).then(function () { return self.clients.claim(); })
  );
});

/* Avisos push: el servidor (Supabase) manda dos clases de aviso:
   - Al barbero, cuando entra una solicitud nueva. El payload puede
     traer title/body ya armados, o los datos sueltos
     (nombre/name, servicio/service, dia/date, hora/time) y aquí se
     arma el texto "Nueva solicitud de cita: …". Al tocarlo abre
     Solicitudes.
   - Recordatorio al CLIENTE de su cita (v36): payload con
     kind/type "client" o "reminder", o con una URL que trae su cita
     (?cita= / &cita=). Al tocarlo abre SU cita, jamás Solicitudes
     del barbero. Antes todo aviso caía en Solicitudes: el
     recordatorio del cliente abría la pantalla equivocada. */
self.addEventListener("push", function (e) {
  var data = {};
  if (e.data) {
    try { data = e.data.json() || {}; }
    catch (err) { try { data = { body: e.data.text() }; } catch (err2) {} }
  }
  var rawUrl = String(data.url || data.link || "");
  var isClient = data.kind === "client" || data.type === "client" ||
    data.kind === "reminder" || data.type === "reminder" ||
    /[?&]cita=/.test(rawUrl);
  var title = data.title || (isClient ? "Recordatorio de tu cita" : "Nueva solicitud de cita");
  var body = data.body || "";
  if (!body) {
    var nombre = data.nombre || data.name || data.cliente || "";
    var servicio = data.servicio || data.service || "";
    var dia = data.dia || data.date || "";
    var hora = data.hora || data.time || "";
    if (isClient) {
      body = "Tu cita" + (servicio ? " de " + servicio : "") +
        ((dia || hora) ? " es " + (dia + " " + hora).trim() : " es pronto") +
        ". Toca para verla.";
    } else if (nombre || servicio) {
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
  var tag = (isClient ? "recordatorio-cita-" : "nueva-solicitud-") +
    (reqTag ? String(reqTag) : (Date.now() + "-" + Math.random().toString(36).slice(2, 8)));
  /* Destino al tocar: el recordatorio del cliente abre su cita (la
     URL del payload si trae ?cita=; si no, el enlace de la barbería
     si el payload lo trae). El aviso al barbero siempre abre en
     Solicitudes, aunque el payload traiga otra URL. */
  var target = "./#solicitudes";
  if (isClient) {
    target = /[?&]cita=/.test(rawUrl) ? rawUrl : "./";
  }
  var opts = {
    body: body,
    icon: "./icon-192.png",
    badge: "./icon-192.png",
    tag: tag,
    vibrate: [180, 80, 180],
    data: { url: target, client: isClient }
  };
  e.waitUntil(self.registration.showNotification(title, opts));
});

/* Al tocar el aviso: el del barbero enfoca la app y le pide
   Solicitudes (o la abre ahí); el recordatorio del cliente abre su
   cita — si ya hay una ventana en esa misma cita se enfoca, y si no
   se abre el enlace de su cita, sin secuestrar la ventana del
   barbero que pudiera estar abierta en el mismo celular. */
self.addEventListener("notificationclick", function (e) {
  e.notification.close();
  var ndata = (e.notification && e.notification.data) || {};
  var target = ndata.url || "./#solicitudes";
  var isClient = !!ndata.client;
  e.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(function (list) {
      for (var i = 0; i < list.length; i++) {
        var c = list[i];
        if (new URL(c.url).origin !== self.location.origin || !("focus" in c)) continue;
        if (isClient) {
          if (c.url.indexOf("cita=") >= 0 && target.indexOf("cita=") >= 0 &&
              c.url.split("cita=")[1].split("&")[0] === target.split("cita=")[1].split("&")[0]) {
            return c.focus();
          }
          continue;
        }
        try { c.postMessage({ type: "agenda-open-solicitudes" }); } catch (err) {}
        return c.focus();
      }
      if (self.clients.openWindow) return self.clients.openWindow(target);
    })
  );
});

self.addEventListener("fetch", function (e) {
  if (e.request.method !== "GET") return;
  var url = new URL(e.request.url);
  if (url.origin !== self.location.origin) return;
  var isIndex = e.request.mode === "navigate" ||
    url.pathname === "/" || /\/index\.html$/.test(url.pathname) ||
    url.pathname.slice(-1) === "/";
  e.respondWith(
    caches.open(CACHE).then(function (cache) {
      /* El index se guarda bajo una sola llave ("./index.html"): así
         "./", "./?s=CODIGO" y "./index.html" comparten la misma copia
         y no se descarga dos veces en el precaché. */
      var matchReq = isIndex ? "./index.html" : e.request;
      return cache.match(matchReq, { ignoreSearch: true }).then(function (cached) {
        var servedFromCache = false;
        var network = fetch(e.request, { cache: "no-cache" }).then(function (res) {
          /* Solo se guarda una respuesta buena: un error del servidor o un
             404 jamás debe quedar como "la app" en la caché sin conexión. */
          if (!res || !res.ok) return res;
          var put = cache.put(matchReq, res.clone()).catch(function () {});
          if (!isIndex || !cached) return put.then(function () { return res; });
          /* ¿La red trajo una versión distinta a la copia guardada?
             Se comparan ETag (GitHub Pages lo manda siempre) y, si
             falta, Last-Modified. Si la página ya se sirvió desde la
             copia vieja (la gracia se acabó), se le avisa para que se
             recargue sola una vez con la versión nueva, en esta misma
             apertura y sin que el usuario limpie nada. El aviso va
             DESPUÉS de guardar la copia nueva: al recargar, la caché
             ya trae la versión nueva y no hay ciclo de recargas. */
          var tagNew = res.headers.get("etag") || res.headers.get("last-modified") || "";
          var tagOld = cached.headers.get("etag") || cached.headers.get("last-modified") || "";
          return put.then(function () {
            if (servedFromCache && tagNew && tagOld && tagNew !== tagOld) {
              return self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(function (list) {
                list.forEach(function (c) {
                  try { c.postMessage({ type: "agenda-new-version", tag: tagNew }); } catch (err) {}
                });
                return res;
              }).catch(function () { return res; });
            }
            return res;
          });
        });
        /* La descarga de fondo SIEMPRE lleva waitUntil (raíz 2 de la
           falla): aunque ya se haya servido la copia guardada, el
           navegador mantiene vivo al worker hasta que la versión
           nueva quede guardada en la caché. Sin esto, en datos
           lentos la actualización se mataba a mitad y la versión
           vieja se repetía en cada apertura. */
        e.waitUntil(network.catch(function () {}));
        if (!cached) return network;
        if (!isIndex) {
          /* Archivos fijos: caché al instante, revalidación detrás. */
          return cached;
        }
        /* Index: se le da a la red una gracia corta para traer la
           versión nueva; si tarda (datos móviles), entra la copia
           guardada y la red, ya con waitUntil, deja la caché
           actualizada y avisa para recargar sola si cambió. */
        return Promise.race([
          network.catch(function () { return cached; }),
          new Promise(function (resolve) {
            setTimeout(function () { servedFromCache = true; resolve(cached); }, 2500);
          })
        ]).catch(function () { return cached; });
      });
    })
  );
});
