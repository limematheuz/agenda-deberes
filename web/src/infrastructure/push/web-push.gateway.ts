import { supabase } from "../supabase/client";
import type { EstadoPush, PushGateway } from "../../domain/ports";
import { mostrarNotificacionDispositivo } from "./local-notifier";

const VAPID_PUBLICA = import.meta.env.VITE_VAPID_PUBLIC_KEY;
const vapidValida = (): boolean => /^[A-Za-z0-9_-]{80,}$/.test(VAPID_PUBLICA ?? "");

const soportadoLocal = (): boolean => "Notification" in window;
const soportadoPushRemoto = (): boolean =>
  "serviceWorker" in navigator && "PushManager" in window && "Notification" in window && vapidValida();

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

export function registrarServiceWorker(): void {
  if ("serviceWorker" in navigator) void navigator.serviceWorker.register("/sw.js");
}

export async function estadoPush(): Promise<EstadoPush> {
  if (!soportadoLocal()) return "no-soportado";
  if (Notification.permission === "denied") return "bloqueado";
  if (Notification.permission === "granted") {
    if (soportadoPushRemoto()) {
      try {
        const reg = await navigator.serviceWorker.ready;
        const sub = await reg.pushManager.getSubscription();
        if (sub) return "activo";
        return "inactivo";
      } catch {
        return "inactivo";
      }
    }
    return "activo";
  }
  return "inactivo";
}

async function guardarSuscripcionUsuario(userId: string, sub: PushSubscription): Promise<boolean> {
  const { endpoint, keys } = sub.toJSON();
  if (!endpoint || !keys?.p256dh || !keys.auth) return false;

  const { data: propia } = await supabase
    .from("push_subscriptions")
    .select("id")
    .eq("endpoint", endpoint)
    .maybeSingle();

  if (propia?.id) {
    const { error } = await supabase
      .from("push_subscriptions")
      .update({ p256dh: keys.p256dh, auth: keys.auth })
      .eq("id", propia.id);
    return !error;
  }

  const { error } = await supabase
    .from("push_subscriptions")
    .insert({ user_id: userId, endpoint, p256dh: keys.p256dh, auth: keys.auth });

  return !error;
}

/** Pide permiso, muestra confirmación nativa en el dispositivo y registra Web Push en la BD. */
export async function activarPush(): Promise<EstadoPush> {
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
  if (permiso !== "granted") return estadoPush();

  if (!yaTeniaPermiso) {
    void mostrarNotificacionDispositivo(
      "CalendarAppio · Avisos activados",
      "Recibirás alertas en este dispositivo para tus tareas y recordatorios.",
      "calendarappio-welcome",
    );
  }

  if (soportadoPushRemoto() && (typeof navigator === "undefined" || navigator.onLine)) {
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const userId = session?.user?.id;
      if (userId) {
        const reg = await navigator.serviceWorker.ready;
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
          sub = await reg.pushManager.subscribe({
            userVisibleOnly: true,
            applicationServerKey: base64UrlABytes(VAPID_PUBLICA),
          });
        }

        const guardado = await guardarSuscripcionUsuario(userId, sub);
        if (!guardado) {
          try {
            await sub.unsubscribe();
            const nuevaSub = await reg.pushManager.subscribe({
              userVisibleOnly: true,
              applicationServerKey: base64UrlABytes(VAPID_PUBLICA),
            });
            await guardarSuscripcionUsuario(userId, nuevaSub);
          } catch {
            // Mantenemos el permiso local si el push remoto falló temporalmente
          }
        }
      }
    } catch {
      // Si falla la suscripción remota (ej. offline), el permiso local ya queda activo
    }
  }

  return "activo";
}

let ultimoDisparoInmediato = 0;

/**
 * Envía de inmediato las notificaciones pendientes del usuario a sus demás dispositivos
 * (p. ej. móvil con la app cerrada) llamando a la Edge Function autenticada con su sesión.
 */
export async function dispararPushInmediato(): Promise<void> {
  if (typeof navigator !== "undefined" && !navigator.onLine) return;
  const ahora = Date.now();
  if (ahora - ultimoDisparoInmediato < 1500) return;
  ultimoDisparoInmediato = ahora;
  try {
    const { data: { session } } = await supabase.auth.getSession();
    if (!session?.access_token) return;
    await supabase.functions.invoke("enviar-avisos", { body: { modo: "inmediato" } });
  } catch {
    // Si falla (sin red o función no desplegada), no interrumpe la UX local
  }
}

export interface ResultadoPruebaPush {
  ok: boolean;
  detalle: string;
}

/** Envía una notificación Web Push real desde el servidor para verificar recepción con la app cerrada. */
export async function probarPushRemoto(): Promise<ResultadoPruebaPush> {
  if (typeof navigator !== "undefined" && !navigator.onLine) {
    return { ok: false, detalle: "Sin conexión a internet para probar el envío push remoto." };
  }
  try {
    await activarPush();
    const { data: { session } } = await supabase.auth.getSession();
    if (!session?.access_token) {
      return { ok: false, detalle: "Inicia sesión para probar el envío push." };
    }
    const { data, error } = await supabase.functions.invoke("enviar-avisos", {
      body: { modo: "prueba" },
    });
    if (error) {
      const msg = error.message ?? "";
      if (msg.includes("404") || msg.toLowerCase().includes("not found") || msg.includes("Failed to send a request")) {
        return {
          ok: false,
          detalle: "La función 'enviar-avisos' aún no está desplegada en Supabase (404).",
        };
      }
      return { ok: false, detalle: `Error al contactar con el servidor push: ${msg}` };
    }
    const res = data as { ok?: boolean; enviadas?: number; suscripciones?: number; error?: string } | null;
    if (res?.ok && (res.enviadas ?? 0) > 0) {
      return {
        ok: true,
        detalle: `Push real enviado a ${res.enviadas} dispositivo${res.enviadas === 1 ? "" : "s"}.`,
      };
    }
    if (res && res.suscripciones === 0) {
      return {
        ok: false,
        detalle: "No hay ningún dispositivo suscrito en push_subscriptions. Pulsa «Activar avisos» en este dispositivo.",
      };
    }
    return {
      ok: false,
      detalle: res?.error || "El servidor no pudo entregar el push (revisa claves VAPID en Supabase).",
    };
  } catch (e) {
    return {
      ok: false,
      detalle: e instanceof Error ? e.message : "Error desconocido al probar push remoto.",
    };
  }
}

export const webPushGateway: PushGateway = { estado: estadoPush, activar: activarPush };
