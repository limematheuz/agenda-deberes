import { supabase } from "../supabase/client";

export interface EstadoExtensionAutoSync {
  conectada: boolean;
  version: string | null;
  ultimaRevision: string | null;
  estado: "idle" | "ok" | "attention" | "error";
  mensaje: string | null;
}

export function detectarExtensionInstaladaDOM(): boolean {
  return typeof document !== "undefined" && Boolean(document.documentElement.dataset.calendarappioExt);
}

export function solicitarEstadoExtension(): void {
  if (typeof window === "undefined") return;
  window.postMessage(
    {
      source: "calendarappio-web",
      type: "WEB_PING",
    },
    window.location.origin,
  );
}

export function forzarSincronizacionExtension(): void {
  if (typeof window === "undefined") return;
  window.postMessage(
    {
      source: "calendarappio-web",
      type: "WEB_FORCE_SYNC",
    },
    window.location.origin,
  );
}

/** Envía de forma automática la URL .ics, el intervalo (1–2 min) y la sesión privada del usuario a la extensión. */
export async function enviarConfiguracionAExtension(opciones: {
  icsUrl: string;
  intervalMinutes: number;
  excluirDamAsix: boolean;
  forceNow?: boolean;
}): Promise<void> {
  if (typeof window === "undefined") return;

  let supabaseAuth: {
    supabaseUrl: string;
    anonKey: string;
    accessToken: string;
    refreshToken: string;
    expiresAt: number | null;
    userId: string;
  } | null = null;

  try {
    const { data } = await supabase.auth.getSession();
    const s = data.session;
    if (s?.access_token && s.user?.id) {
      supabaseAuth = {
        supabaseUrl: import.meta.env.VITE_SUPABASE_URL,
        anonKey: import.meta.env.VITE_SUPABASE_ANON_KEY,
        accessToken: s.access_token,
        refreshToken: s.refresh_token,
        expiresAt: s.expires_at ?? null,
        userId: s.user.id,
      };
    }
  } catch {
    // Continuar sin token si aún no cargó la sesión
  }

  window.postMessage(
    {
      source: "calendarappio-web",
      type: "WEB_SYNC_CONFIG",
      icsUrl: opciones.icsUrl,
      intervalMinutes: opciones.intervalMinutes,
      excluirDamAsix: opciones.excluirDamAsix,
      supabaseAuth,
      forceNow: Boolean(opciones.forceNow),
    },
    window.location.origin,
  );
}
