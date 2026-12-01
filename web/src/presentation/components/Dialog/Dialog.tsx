import { useEffect, useId, useRef, type PointerEvent, type ReactNode } from "react";
import { Icon } from "../Icon/Icon";
import "./Dialog.css";

interface Props {
  abierto: boolean;
  titulo: string;
  onCerrar: () => void;
  children: ReactNode;
  compacto?: boolean;
}

function fueFueraDelDialogo(e: PointerEvent<HTMLDialogElement>, dialog: HTMLDialogElement): boolean {
  const r = dialog.getBoundingClientRect();
  return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
}

export function Dialog({ abierto, titulo, onCerrar, children, compacto = false }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const pulsadoFueraRef = useRef(false);
  const tituloId = useId();

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (abierto && !d.open) d.showModal();
    if (!abierto && d.open) d.close();
  }, [abierto]);

  return (
    <dialog
      ref={ref}
      className={`dialog${compacto ? " dialog-sm" : ""}`}
      aria-labelledby={tituloId}
      onClose={() => {
        if (ref.current) ref.current.returnValue = "";
        onCerrar();
      }}
      onPointerDown={(e) => {
        const d = ref.current;
        pulsadoFueraRef.current = Boolean(d && e.target === d && fueFueraDelDialogo(e, d));
      }}
      onPointerUp={(e) => {
        const d = ref.current;
        if (pulsadoFueraRef.current && d && e.target === d && fueFueraDelDialogo(e, d)) {
          onCerrar();
        }
        pulsadoFueraRef.current = false;
      }}
    >
      {abierto && (
        <div className="dialog-body">
          <header className="dialog-header">
            <h1 id={tituloId} className="dialog-title cap">{titulo}</h1>
            <button
              type="button"
              className="icon-btn dialog-close-btn"
              onClick={onCerrar}
              aria-label="Cerrar"
              data-tip="Cerrar ventana (Esc)"
            >
              <Icon name="x" size={16} />
            </button>
          </header>
          <div className="dialog-content">{children}</div>
        </div>
      )}
    </dialog>
  );
}
