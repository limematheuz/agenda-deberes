// Caso de uso. Depende solo de dominio y de puertos; no sabe nada de Supabase ni de web-push.
import { fechaMadrid, minutosMadrid, sumarDias } from "../domain/tiempo.ts";
import type {
  Aviso,
  AvisoRecordatorio,
  Candidata,
  CandidatoRecordatorio,
  Mensaje,
  RecordatorioPendiente,
  Suscripcion,
  Tarea,
} from "../domain/types.ts";
import { candidatasProgresivas, candidatosRecordatoriosProgresivos } from "../domain/urgency.ts";

export type ResultadoEnvio = "ok" | "caducada" | "error";

export interface AvisosStore {
  tareasPendientes(hasta: string, userId?: string): Promise<Tarea[]>;
  avisosEnviados(tareaIds: string[]): Promise<Aviso[]>;
  suscripciones(userId: string): Promise<Suscripcion[]>;
  marcarEnviados(avisos: Aviso[]): Promise<void>;
  borrarSuscripcion(id: string): Promise<void>;
  recordatoriosPendientes?(hasta: string, userId?: string): Promise<RecordatorioPendiente[]>;
  avisosRecordatoriosEnviados?(userIds: string[]): Promise<AvisoRecordatorio[]>;
  marcarRecordatoriosEnviados?(avisos: AvisoRecordatorio[]): Promise<void>;
}

export interface PushSender {
  enviar(s: Suscripcion, m: Mensaje): Promise<ResultadoEnvio>;
}

export interface Resultado {
  usuarios: number;
  avisos: number;
}

export interface ResultadoPrueba {
  ok: boolean;
  enviadas: number;
  suscripciones: number;
  caducadas: number;
  errores: number;
  esteDispositivoRegistrado?: boolean;
  enviadoAEsteDispositivo?: boolean;
}

async function despacharTareasIndividuales(
  deps: { store: AvisosStore; sender: PushSender },
  items: readonly Candidata[],
  hechos: Set<string>,
): Promise<{ usuarios: Set<string>; avisos: number }> {
  const nuevas = items.filter((c) => !hechos.has(`${c.tarea.id}|${c.clave}`));
  if (!nuevas.length) return { usuarios: new Set(), avisos: 0 };

  const porUsuario = new Map<string, Candidata[]>();
  for (const c of nuevas) {
    porUsuario.set(c.tarea.user_id, [...(porUsuario.get(c.tarea.user_id) ?? []), c]);
  }

  const usuariosNotificados = new Set<string>();
  let avisos = 0;

  for (const [uid, lista] of porUsuario) {
    const subs = await deps.store.suscripciones(uid);
    if (!subs.length) continue;

    const enviadosUsuario: Aviso[] = [];
    const subsVivas = [...subs];

    for (const item of lista) {
      let entregado = false;
      for (let i = subsVivas.length - 1; i >= 0; i--) {
        const s = subsVivas[i];
        const r = await deps.sender.enviar(s, item.mensaje);
        if (r === "ok") {
          entregado = true;
        } else if (r === "caducada") {
          await deps.store.borrarSuscripcion(s.id);
          subsVivas.splice(i, 1);
        }
      }
      if (entregado) {
        enviadosUsuario.push({ tareaId: item.tarea.id, clave: item.clave });
        hechos.add(`${item.tarea.id}|${item.clave}`);
        avisos++;
      }
    }

    if (enviadosUsuario.length) {
      usuariosNotificados.add(uid);
      await deps.store.marcarEnviados(enviadosUsuario);
    }
  }

  return { usuarios: usuariosNotificados, avisos };
}

async function despacharRecordatoriosIndividuales(
  deps: { store: AvisosStore; sender: PushSender },
  items: readonly CandidatoRecordatorio[],
): Promise<{ usuarios: Set<string>; avisos: number }> {
  if (!items.length || !deps.store.avisosRecordatoriosEnviados || !deps.store.marcarRecordatoriosEnviados) {
    return { usuarios: new Set(), avisos: 0 };
  }

  const userIds = [...new Set(items.map((i) => i.recordatorio.user_id))];
  const previos = await deps.store.avisosRecordatoriosEnviados(userIds);
  const hechos = new Set(previos.map((a) => `${a.userId}|${a.recordatorioId}|${a.clave}`));

  const nuevos = items.filter((c) => !hechos.has(`${c.recordatorio.user_id}|${c.recordatorio.id}|${c.clave}`));
  if (!nuevos.length) return { usuarios: new Set(), avisos: 0 };

  const porUsuario = new Map<string, CandidatoRecordatorio[]>();
  for (const c of nuevos) {
    porUsuario.set(c.recordatorio.user_id, [...(porUsuario.get(c.recordatorio.user_id) ?? []), c]);
  }

  const usuariosNotificados = new Set<string>();
  let avisos = 0;

  for (const [uid, lista] of porUsuario) {
    const subs = await deps.store.suscripciones(uid);
    if (!subs.length) continue;

    const enviadosUsuario: AvisoRecordatorio[] = [];
    const subsVivas = [...subs];

    for (const item of lista) {
      let entregado = false;
      for (let i = subsVivas.length - 1; i >= 0; i--) {
        const s = subsVivas[i];
        const r = await deps.sender.enviar(s, item.mensaje);
        if (r === "ok") {
          entregado = true;
        } else if (r === "caducada") {
          await deps.store.borrarSuscripcion(s.id);
          subsVivas.splice(i, 1);
        }
      }
      if (entregado) {
        enviadosUsuario.push({ userId: uid, recordatorioId: item.recordatorio.id, clave: item.clave });
        avisos++;
      }
    }

    if (enviadosUsuario.length) {
      usuariosNotificados.add(uid);
      await deps.store.marcarRecordatoriosEnviados(enviadosUsuario);
    }
  }

  return { usuarios: usuariosNotificados, avisos };
}

export async function enviarPruebaPush(
  deps: { store: AvisosStore; sender: PushSender },
  userId: string,
  endpointActual?: string,
): Promise<ResultadoPrueba> {
  const subs = await deps.store.suscripciones(userId);
  if (!subs.length) {
    return {
      ok: false,
      enviadas: 0,
      suscripciones: 0,
      caducadas: 0,
      errores: 0,
      esteDispositivoRegistrado: false,
      enviadoAEsteDispositivo: false,
    };
  }

  // Si se proporciona el endpoint del dispositivo actual, probamos primero ese dispositivo
  // (y también el resto de sus dispositivos activos) con un tag único para que macOS muestre banner nuevo.
  const mensaje: Mensaje = {
    title: "CalendarAppio · Aviso de prueba",
    body: "Las notificaciones funcionan correctamente y avisarán a medida que se acerque cada evento.",
    tag: `calendarappio-push-test-${Date.now()}`,
    url: "/",
  };

  let enviadas = 0;
  let caducadas = 0;
  let errores = 0;
  const esteDispositivoRegistrado = endpointActual
    ? subs.some((s) => s.endpoint === endpointActual)
    : undefined;
  let enviadoAEsteDispositivo = endpointActual ? false : undefined;

  for (const s of subs) {
    const r = await deps.sender.enviar(s, mensaje);
    if (r === "ok") {
      enviadas++;
      if (endpointActual && s.endpoint === endpointActual) {
        enviadoAEsteDispositivo = true;
      }
    } else if (r === "caducada") {
      caducadas++;
      await deps.store.borrarSuscripcion(s.id);
    } else {
      errores++;
    }
  }

  const ok = endpointActual ? Boolean(enviadoAEsteDispositivo) : enviadas > 0;
  return {
    ok,
    enviadas,
    suscripciones: subs.length,
    caducadas,
    errores,
    esteDispositivoRegistrado,
    enviadoAEsteDispositivo,
  };
}

export async function enviarAvisos(deps: {
  store: AvisosStore;
  sender: PushSender;
  ahora: Date;
  userId?: string;
}): Promise<Resultado> {
  const { store, sender, ahora, userId } = deps;
  const hoy = fechaMadrid(ahora);
  const ahoraMin = minutosMadrid(ahora);

  const usuariosTotales = new Set<string>();
  let avisosTotales = 0;

  const pendientes = await store.tareasPendientes(sumarDias(hoy, 8), userId);
  if (pendientes.length) {
    const cands = candidatasProgresivas(pendientes, hoy, ahoraMin);
    if (cands.length) {
      const previos = await store.avisosEnviados([...new Set(cands.map((c) => c.tarea.id))]);
      const hechos = new Set(previos.map((a) => `${a.tareaId}|${a.clave}`));
      const rTareas = await despacharTareasIndividuales({ store, sender }, cands, hechos);
      rTareas.usuarios.forEach((u) => usuariosTotales.add(u));
      avisosTotales += rTareas.avisos;
    }
  }

  if (store.recordatoriosPendientes) {
    const recs = await store.recordatoriosPendientes(sumarDias(hoy, 8), userId);
    if (recs.length) {
      const candsRec = candidatosRecordatoriosProgresivos(recs, hoy, ahoraMin);
      if (candsRec.length) {
        const rRecs = await despacharRecordatoriosIndividuales({ store, sender }, candsRec);
        rRecs.usuarios.forEach((u) => usuariosTotales.add(u));
        avisosTotales += rRecs.avisos;
      }
    }
  }

  return {
    usuarios: usuariosTotales.size,
    avisos: avisosTotales,
  };
}
