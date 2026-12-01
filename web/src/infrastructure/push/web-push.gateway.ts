import { supabase } from "../supabase/client";
import type { EstadoPush, PushGateway } from "../../domain/ports";
import { mostrarNotificacionDispositivo } from "./local-notifier";

const VAPID_PUBLICA = import.meta.env.VITE_VAPID_PUBLIC_KEY;
const vapidValida = (): boolean => /^[A-Za-z0-9_-]{80,}$/.test(VAPID_PUBLICA ?? "");

/**
 * Algunos navegadores Chromium sin servicios de Google (p. ej. visor integrado, Brave sin Google Services
 * o Chromium puro) exponen `window.PushManager`, pero rechazan `subscribe()` con
 * `AbortError: Registration failed - push service not available`. En ese caso activamos limpiamente
 * las notificaciones nativas locales sin lanzar error al usuario.
 */
let pushServicioRemotoNoDisponible = false;

function esErrorServicioPushNoDisponible(e: unknown): boolean {
  const msg = e instanceof Error ? e.message.toLowerCase() : String(e ?? "").toLowerCase();
  return (
    msg.includes("push service not available") ||
    msg.includes("push service error") ||
    msg.includes("registration failed")
  );
}

const soportadoLocal = (): boolean => typeof window !== "undefined" && "Notification" in window;
const soportadoPushRemoto = (): boolean =>
  !pushServicioRemotoNoDisponible &&
  typeof window !== "undefined" &&
  "serviceWorker" in navigator &&
  "PushManager" in window &&
  "Notification" in window &&
  vapidValida();

const esMacOS = (): boolean =>
  typeof navigator !== "undefined" && /Macintosh|Mac OS X/i.test(navigator.userAgent) && navigator.maxTouchPoints <= 1;

const esIOS = (): boolean =>
  typeof navigator !== "undefined" &&
  (/iPhone|iPad|iPod/i.test(navigator.userAgent) ||
    (/Macintosh/i.test(navigator.userAgent) && navigator.maxTouchPoints > 1));

function base64UrlABytes(s: string): Uint8Array<ArrayBuffer> {
  const raw = atob(s.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(s.length / 4) * 4, "="));
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

function mismaClaveVapid(sub: PushSubscription, clavePublica: string): boolean {
  const actual = sub.options?.applicationServerKey;
  if (!actual) return true;
  const a = new Uint8Array(actual);
  const b = base64UrlABytes(clavePublica);
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

async function esperarServiceWorker(timeoutMs = 2500): Promise<ServiceWorkerRegistration | null> {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return null;
  try {
    void navigator.serviceWorker.register("/sw.js").catch(() => undefined);
    return await Promise.race([
      navigator.serviceWorker.ready,
      new Promise<null>((resolve) => window.setTimeout(() => resolve(null), timeoutMs)),
    ]);
  } catch {
    return null;
  }
}

export function registrarServiceWorker(): void {
  if (typeof navigator !== "undefined" && "serviceWorker" in navigator) {
    if (import.meta.env.DEV && typeof caches !== "undefined") {
      void caches.keys().then((ks) => Promise.all(ks.map((k) => caches.delete(k)))).catch(() => undefined);
    }
    void navigator.serviceWorker
      .register("/sw.js", { updateViaCache: "none" })
      .then((reg) => reg.update().catch(() => undefined))
      .catch(() => undefined);
  }
}

async function guardarSuscripcionUsuario(userId: string, sub: PushSubscription): Promise<boolean> {
  const { endpoint, keys } = sub.toJSON();
  if (!endpoint || !keys?.p256dh || !keys.auth) return false;

  const { error } = await supabase
    .from("push_subscriptions")
    .upsert(
      { user_id: userId, endpoint, p256dh: keys.p256dh, auth: keys.auth },
      { onConflict: "user_id,endpoint" },
    );

  return !error;
}

export async function estadoPush(): Promise<EstadoPush> {
  if (!soportadoLocal()) return "no-soportado";
  if (Notification.permission === "denied") return "bloqueado";
  if (Notification.permission === "granted") {
    if (soportadoPushRemoto()) {
      const reg = await esperarServiceWorker();
      if (!reg) return "activo";
      try {
        const sub = await reg.pushManager.getSubscription();
        if (sub && mismaClaveVapid(sub, VAPID_PUBLICA)) return "activo";
        return "inactivo";
      } catch {
        return "activo";
      }
    }
    return "activo";
  }
  return "inactivo";
}

/**
 * Sincroniza silenciosamente en segundo plano una suscripción existente con Supabase cuando ya hay permiso concedido,
 * sin invocar `requestPermission()` fuera de un gesto del usuario.
 */
export async function sincronizarSuscripcionPush(): Promise<EstadoPush> {
  if (!soportadoLocal()) return "no-soportado";
  if (Notification.permission === "denied") return "bloqueado";
  if (Notification.permission !== "granted") return "inactivo";
  if (!soportadoPushRemoto()) return "activo";

  const reg = await esperarServiceWorker();
  if (!reg) return "activo";

  try {
    let sub = await reg.pushManager.getSubscription();
    if (sub && !mismaClaveVapid(sub, VAPID_PUBLICA)) {
      try {
        await supabase.from("push_subscriptions").delete().eq("endpoint", sub.endpoint);
      } catch {
        /* ignore */
      }
      await sub.unsubscribe().catch(() => false);
      sub = null;
    }

    if (!sub) {
      try {
        sub = await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: base64UrlABytes(VAPID_PUBLICA),
        });
      } catch (err) {
        if (esErrorServicioPushNoDisponible(err)) {
          pushServicioRemotoNoDisponible = true;
          return "activo";
        }
        return "inactivo";
      }
    }

    if (typeof navigator === "undefined" || navigator.onLine) {
      const { data: { session } } = await supabase.auth.getSession();
      if (session?.user?.id) {
        await guardarSuscripcionUsuario(session.user.id, sub);
      }
    }
    return "activo";
  } catch {
    return "activo";
  }
}

/**
 * Pide permiso directamente dentro del clic del usuario, crea la suscripción Web Push si el navegador
 * dispone de servicio Push (o degrada limpiamente a notificaciones nativas locales si no lo incluye)
 * y la guarda en Supabase.
 */
export async function activarPush(silencioso = false): Promise<EstadoPush> {
  if (!soportadoLocal()) return "no-soportado";

  const yaTeniaPermiso = Notification.permission === "granted";
  const permiso = yaTeniaPermiso
    ? "granted"
    : await new Promise<NotificationPermission>((resolve) => {
        try {
          const maybePromise = Notification.requestPermission(resolve);
          if (maybePromise && typeof (maybePromise as Promise<NotificationPermission>).then === "function") {
            void (maybePromise as Promise<NotificationPermission>).then(resolve);
          }
        } catch {
          resolve(Notification.permission);
        }
      });

  if (permiso !== "granted") {
    return permiso === "denied" ? "bloqueado" : "inactivo";
  }

  let subActiva: PushSubscription | null = null;

  if (soportadoPushRemoto()) {
    const reg = await esperarServiceWorker(3500);
    if (reg) {
      try {
        let sub = await reg.pushManager.getSubscription();
        if (sub && !mismaClaveVapid(sub, VAPID_PUBLICA)) {
          const viejoEndpoint = sub.endpoint;
          await sub.unsubscribe().catch(() => false);
          sub = null;
          void supabase.from("push_subscriptions").delete().eq("endpoint", viejoEndpoint);
        }
        if (!sub) {
          sub = await reg.pushManager.subscribe({
            userVisibleOnly: true,
            applicationServerKey: base64UrlABytes(VAPID_PUBLICA),
          });
        }
        subActiva = sub;

        if ((typeof navigator === "undefined" || navigator.onLine) && subActiva) {
          const { data: { session } } = await supabase.auth.getSession();
          const userId = session?.user?.id;
          if (userId) {
            const guardado = await guardarSuscripcionUsuario(userId, subActiva);
            if (!guardado) {
              await subActiva.unsubscribe().catch(() => false);
              subActiva = await reg.pushManager.subscribe({
                userVisibleOnly: true,
                applicationServerKey: base64UrlABytes(VAPID_PUBLICA),
              });
              await guardarSuscripcionUsuario(userId, subActiva);
            }
          }
        }
      } catch (err) {
        if (esErrorServicioPushNoDisponible(err)) {
          pushServicioRemotoNoDisponible = true;
        }
      }
    }
  }

  if (!silencioso) {
    void mostrarNotificacionDispositivo(
      "CalendarAppio · Avisos activados",
      "Recibirás avisos individuales 1 semana antes, 3 días antes, 24 h antes, 30 min antes y a la hora.",
      `calendarappio-welcome-${Date.now()}`,
    );
  }

  if (!pushServicioRemotoNoDisponible && soportadoPushRemoto() && !subActiva) {
    return "activo";
  }
  return "activo";
}

let ultimoDisparoInmediato = 0;

/**
 * Solicita al servidor evaluar si algún evento acaba de entrar en su ventana progresiva de aviso.
 */
export async function dispararPushInmediato(): Promise<void> {
  if (typeof navigator !== "undefined" && !navigator.onLine) return;
  const ahora = Date.now();
  if (ahora - ultimoDisparoInmediato < 2000) return;
  ultimoDisparoInmediato = ahora;
  try {
    const { data: { session } } = await supabase.auth.getSession();
    if (!session?.access_token) return;
    await supabase.functions.invoke("enviar-avisos", { body: { modo: "inmediato" } });
  } catch {
    // No interrumpe la UX local si no hay red
  }
}

export interface ResultadoPruebaPush {
  ok: boolean;
  detalle: string;
}

/** Envía una notificación Web Push real verificando específicamente el endpoint de este dispositivo. */
export async function probarPushRemoto(): Promise<ResultadoPruebaPush> {
  if (!soportadoLocal()) {
    if (esIOS()) {
      return {
        ok: false,
        detalle: "En iPhone/iPad pulsa Compartir → «Añadir a pantalla de inicio» y abre la app desde el icono.",
      };
    }
    return {
      ok: false,
      detalle: "Este navegador no soporta notificaciones del sistema. Ábrelo en Safari o Google Chrome.",
    };
  }

  if (typeof navigator !== "undefined" && !navigator.onLine) {
    return { ok: false, detalle: "Sin conexión a internet para probar el envío push remoto." };
  }

  try {
    const estado = await activarPush(true);
    if (estado === "bloqueado") {
      return {
        ok: false,
        detalle: esMacOS()
          ? "Permiso bloqueado. Actívalo en el icono de la barra de direcciones y en Ajustes del Sistema → Notificaciones."
          : "Permiso bloqueado en el navegador. Actívalo en los ajustes del sitio.",
      };
    }

    if (pushServicioRemotoNoDisponible) {
      return {
        ok: false,
        detalle:
          "Este navegador (p. ej. visor integrado o Brave sin Google Services) no incluye servicio Web Push en segundo plano. Ábrelo en Google Chrome o Safari estándar para recibir avisos también con la app cerrada.",
      };
    }

    if (!soportadoPushRemoto()) {
      return {
        ok: false,
        detalle: esMacOS()
          ? "Este navegador solo permite avisos con la pestaña abierta. Usa Safari o Google Chrome para avisos con la app cerrada."
          : "Este navegador no soporta Web Push en segundo plano.",
      };
    }

    const { data: { session } } = await supabase.auth.getSession();
    if (!session?.access_token || !session.user?.id) {
      return { ok: false, detalle: "Inicia sesión para probar el envío push." };
    }

    const reg = await esperarServiceWorker(3000);
    const sub = reg ? await reg.pushManager.getSubscription() : null;
    if (!sub?.endpoint) {
      return {
        ok: false,
        detalle: esMacOS()
          ? "Este navegador no generó suscripción Web Push. Usa Google Chrome o Safari («Archivo → Añadir al Dock») y revisa Ajustes del Sistema → Notificaciones."
          : "No se pudo registrar la suscripción Web Push en este dispositivo.",
      };
    }

    const guardado = await guardarSuscripcionUsuario(session.user.id, sub);
    if (!guardado) {
      return {
        ok: false,
        detalle: "No se pudo guardar la suscripción de este dispositivo en la nube.",
      };
    }

    const { data, error } = await supabase.functions.invoke("enviar-avisos", {
      body: { modo: "prueba", endpoint: sub.endpoint },
    });

    if (error) {
      const msg = error.message ?? "";
      return { ok: false, detalle: `Error al contactar con el servidor push: ${msg}` };
    }

    const res = data as {
      ok?: boolean;
      enviadas?: number;
      suscripciones?: number;
      enviadoAEsteDispositivo?: boolean;
      error?: string;
    } | null;

    if (res?.enviadoAEsteDispositivo || (res?.ok && (res.enviadas ?? 0) > 0 && res.enviadoAEsteDispositivo !== false)) {
      return {
        ok: true,
        detalle: esMacOS()
          ? "Aviso enviado a este Mac. Si no ves el banner arriba a la derecha, activa tu navegador en Ajustes del Sistema → Notificaciones y revisa No molestar."
          : "Notificación de prueba enviada correctamente a este dispositivo.",
      };
    }

    return {
      ok: false,
      detalle:
        res?.error ||
        "El servidor no pudo entregar el push a este dispositivo. Pulsa «Probar» de nuevo en Chrome o Safari.",
    };
  } catch (e) {
    return {
      ok: false,
      detalle: e instanceof Error ? e.message : "Error al probar las notificaciones en este dispositivo.",
    };
  }
}

export const webPushGateway: PushGateway = { estado: estadoPush, activar: activarPush };
