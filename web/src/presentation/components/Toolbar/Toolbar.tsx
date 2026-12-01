import type { Filtro } from "../../../domain/agenda";
import type { Asignatura } from "../../../domain/entities";
import { Tabs, type FilterEditorControls } from "../Tabs/Tabs";
import "./Toolbar.css";

interface Props {
  tipo: Filtro;
  onTipo: (f: Filtro) => void;
  editorFiltros: FilterEditorControls;
  asignatura: string;
  onAsignatura: (id: string) => void;
  asignaturas: readonly Asignatura[];
}

export function Toolbar({ tipo, onTipo, editorFiltros, asignatura, onAsignatura, asignaturas }: Props) {
  return (
    <div className="toolbar">
      <Tabs value={tipo} onChange={onTipo} editor={editorFiltros} />
      <select
        className="mfilter"
        value={asignatura}
        onChange={(e) => onAsignatura(e.target.value)}
        aria-label="Categoría"
        data-tip="Filtrar el calendario por una asignatura o categoría concreta"
      >
        <option value="todas">Todas las categorías</option>
        {asignaturas.map((a) => (
          <option key={a.id} value={a.id}>
            {a.nombre}
          </option>
        ))}
        <option value="ninguna">Sin categoría</option>
      </select>
    </div>
  );
}
