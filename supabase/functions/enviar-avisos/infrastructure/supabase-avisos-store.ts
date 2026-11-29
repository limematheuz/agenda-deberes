import type { SupabaseClient } from "jsr:@supabase/supabase-js@2.118.0";
import type { AvisosStore } from "../application/enviar-avisos.ts";
import type { Aviso, AvisoRecordatorio, RecordatorioPendiente, Suscripcion, Tarea } from "../domain/types.ts";

const ok = (error: { message: string } | null): void => {
  if (error) throw new Error(error.message);
};

interface RecordatorioRaw {
  id?: string;
  titulo?: string;
  fechaAviso?: string | null;
  horaAviso?: string | null;
  hecho?: boolean;
}

function extraerRecordatoriosActivos(
  userId: string,
  lista: unknown,
  hasta: string,
): RecordatorioPendiente[] {
  if (!Array.isArray(lista)) return [];
  const salida: RecordatorioPendiente[] = [];
  for (const item of lista as RecordatorioRaw[]) {
    if (!item?.id || !item.titulo || item.hecho || !item.fechaAviso) continue;
    if (item.fechaAviso <= hasta) {
      salida.push({
        id: item.id,
        user_id: userId,
        titulo: item.titulo,
        fechaAviso: item.fechaAviso,
        horaAviso: item.horaAviso ?? null,
      });
    }
  }
  return salida;
}

/** Adaptador del puerto AvisosStore sobre Supabase (con la service role). */
export class SupabaseAvisosStore implements AvisosStore {
  constructor(private readonly db: SupabaseClient) {}

  async tareasPendientes(hasta: string, userId?: string): Promise<Tarea[]> {
    let query = this.db
      .from("tareas")
      .select("id,user_id,titulo,tipo,fecha,hora")
      .eq("hecha", false)
      .lte("fecha", hasta);
    if (userId) query = query.eq("user_id", userId);
    const { data, error } = await query;
    ok(error);
    return (data ?? []) as Tarea[];
  }
  async avisosEnviados(tareaIds: string[]): Promise<Aviso[]> {
    const { data, error } = await this.db.from("avisos_enviados").select("tarea_id,clave").in("tarea_id", tareaIds);
    ok(error);
    return (data ?? []).map((r: { tarea_id: string; clave: string }) => ({ tareaId: r.tarea_id, clave: r.clave }));
  }
  async suscripciones(userId: string): Promise<Suscripcion[]> {
    const { data, error } = await this.db.from("push_subscriptions").select("id,endpoint,p256dh,auth").eq("user_id", userId);
    ok(error);
    return (data ?? []) as Suscripcion[];
  }
  async marcarEnviados(avisos: Aviso[]): Promise<void> {
    ok((await this.db.from("avisos_enviados").upsert(avisos.map((a) => ({ tarea_id: a.tareaId, clave: a.clave })))).error);
  }
  async borrarSuscripcion(id: string): Promise<void> {
    ok((await this.db.from("push_subscriptions").delete().eq("id", id)).error);
  }

  async recordatoriosPendientes(hasta: string, userId?: string): Promise<RecordatorioPendiente[]> {
    const resultado: RecordatorioPendiente[] = [];
    const usuariosConSuscripcion = new Set<string>();

    if (userId) {
      usuariosConSuscripcion.add(userId);
    } else {
      const { data: subs } = await this.db.from("push_subscriptions").select("user_id");
      for (const s of (subs ?? []) as Array<{ user_id: string }>) {
        if (s.user_id) usuariosConSuscripcion.add(s.user_id);
      }
    }

    for (const uid of usuariosConSuscripcion) {
      try {
        const { data: userRes } = await this.db.auth.admin.getUserById(uid);
        const metaSync = userRes?.user?.user_metadata?.agenda_cloud_sync as { recordatorios?: unknown } | undefined;
        if (metaSync?.recordatorios) {
          resultado.push(...extraerRecordatoriosActivos(uid, metaSync.recordatorios, hasta));
        }
      } catch {
        // Ignorar usuarios inaccesibles
      }
    }

    return resultado;
  }

  async avisosRecordatoriosEnviados(userIds: string[]): Promise<AvisoRecordatorio[]> {
    if (!userIds.length) return [];
    const { data, error } = await this.db
      .from("avisos_recordatorios_enviados")
      .select("user_id,recordatorio_id,clave")
      .in("user_id", userIds);
    if (error) return [];
    return (data ?? []).map((r: { user_id: string; recordatorio_id: string; clave: string }) => ({
      userId: r.user_id,
      recordatorioId: r.recordatorio_id,
      clave: r.clave,
    }));
  }

  async marcarRecordatoriosEnviados(avisos: AvisoRecordatorio[]): Promise<void> {
    if (!avisos.length) return;
    await this.db
      .from("avisos_recordatorios_enviados")
      .upsert(avisos.map((a) => ({ user_id: a.userId, recordatorio_id: a.recordatorioId, clave: a.clave })));
  }
}
