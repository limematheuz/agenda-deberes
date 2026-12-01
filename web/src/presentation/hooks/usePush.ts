import { useEffect, useState } from "react";
import type { EstadoPush } from "../../domain/ports";
import { sincronizarSuscripcionPush } from "../../infrastructure/push/web-push.gateway";
import { supabase } from "../../infrastructure/supabase/client";
import { useServices } from "../ServicesContext";

export function usePush() {
  const { push } = useServices();
  const [estado, setEstado] = useState<EstadoPush>("inactivo");
  const [error, setError] = useState<string | null>(null);
  const fallo = (e: unknown): void => setError(e instanceof Error ? e.message : "Error desconocido");

  useEffect(() => {
    let cancelado = false;

    const sincronizar = (): void => {
      void push
        .estado()
        .then(async (s) => {
          if (s === "activo" || (typeof Notification !== "undefined" && Notification.permission === "granted")) {
            return sincronizarSuscripcionPush().catch(() => s);
          }
          return s;
        })
        .then((siguiente) => {
          if (!cancelado) setEstado(siguiente);
        })
        .catch(() => undefined);
    };

    sincronizar();
    const { data: authSub } = supabase.auth.onAuthStateChange((_event, session) => {
      if (session?.user?.id) sincronizar();
    });
    window.addEventListener("online", sincronizar);
    window.addEventListener("focus", sincronizar);

    return () => {
      cancelado = true;
      authSub.subscription.unsubscribe();
      window.removeEventListener("online", sincronizar);
      window.removeEventListener("focus", sincronizar);
    };
  }, [push]);

  const activar = async (): Promise<EstadoPush> => {
    try {
      setError(null);
      const siguiente = await push.activar();
      setEstado(siguiente);
      return siguiente;
    } catch (e) {
      fallo(e);
      return estado;
    }
  };
  return { estado, error, activar };
}
