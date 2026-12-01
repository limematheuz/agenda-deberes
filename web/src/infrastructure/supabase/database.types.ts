// Refleja supabase/migrations/0001_init.sql .. 0010_calendario_externo_ics.sql.
export type Database = {
  public: {
    Tables: {
      asignaturas: {
        Row: { id: string; user_id: string; nombre: string; color: string; orden: number; created_at: string };
        Insert: { id?: string; user_id?: string; nombre: string; color?: string; orden?: number; created_at?: string };
        Update: { id?: string; user_id?: string; nombre?: string; color?: string; orden?: number; created_at?: string };
        Relationships: [];
      };
      tareas: {
        Row: {
          id: string;
          user_id: string;
          asignatura_id: string | null;
          titulo: string;
          descripcion: string | null;
          tipo: string;
          fecha: string;
          hora: string | null;
          hecha: boolean;
          external_uid?: string | null;
          external_data?: unknown;
          created_at: string;
        };
        Insert: {
          id?: string;
          user_id?: string;
          asignatura_id?: string | null;
          titulo: string;
          descripcion?: string | null;
          tipo?: string;
          fecha: string;
          hora?: string | null;
          hecha?: boolean;
          external_uid?: string | null;
          external_data?: unknown;
          created_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          asignatura_id?: string | null;
          titulo?: string;
          descripcion?: string | null;
          tipo?: string;
          fecha?: string;
          hora?: string | null;
          hecha?: boolean;
          external_uid?: string | null;
          external_data?: unknown;
          created_at?: string;
        };
        Relationships: [];
      };
      push_subscriptions: {
        Row: { id: string; user_id: string; endpoint: string; p256dh: string; auth: string; created_at: string };
        Insert: { id?: string; user_id?: string; endpoint: string; p256dh: string; auth: string; created_at?: string };
        Update: { id?: string; user_id?: string; endpoint?: string; p256dh?: string; auth?: string; created_at?: string };
        Relationships: [];
      };
    };
    Views: Record<string, never>;
    Functions: Record<string, never>;
    Enums: { tipo_tarea: string };
    CompositeTypes: Record<string, never>;
  };
};
