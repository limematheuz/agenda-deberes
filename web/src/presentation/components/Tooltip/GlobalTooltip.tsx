import { useEffect, useId, useRef, type CSSProperties } from "react";
import "./GlobalTooltip.css";

function buscarElementoConTip(nodo: EventTarget | null): HTMLElement | null {
  if (!(nodo instanceof Element)) return null;
  const encontrado = nodo.closest("[data-tip]");
  return encontrado instanceof HTMLElement ? encontrado : null;
}

/**
 * Tooltip global ligero montado en la capa superior (`popover="manual"`) para que nunca se recorte
 * ni dentro de `<dialog>` modales ni en contenedores con `overflow: hidden`.
 * Cumple WCAG 1.4.13: descartable con `Escape`, hoverable con el puntero y accesible por teclado.
 */
export function GlobalTooltip() {
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const activoRef = useRef<HTMLElement | null>(null);
  const timerAbrirRef = useRef<number | null>(null);
  const timerCerrarRef = useRef<number | null>(null);
  const sobreTooltipRef = useRef(false);
  const tipId = useId();

  useEffect(() => {
    const pop = popoverRef.current;
    if (!pop) return;

    const limpiarTimers = (): void => {
      if (timerAbrirRef.current !== null) {
        window.clearTimeout(timerAbrirRef.current);
        timerAbrirRef.current = null;
      }
      if (timerCerrarRef.current !== null) {
        window.clearTimeout(timerCerrarRef.current);
        timerCerrarRef.current = null;
      }
    };

    const ocultar = (): void => {
      limpiarTimers();
      const previo = activoRef.current;
      if (previo && previo.getAttribute("aria-describedby") === tipId) {
        previo.removeAttribute("aria-describedby");
      }
      activoRef.current = null;
      try {
        if (pop.matches(":popover-open")) {
          pop.hidePopover();
        } else {
          pop.classList.remove("is-visible");
        }
      } catch {
        pop.classList.remove("is-visible");
      }
    };

    const posicionarYMostrar = (el: HTMLElement): void => {
      const texto = el.getAttribute("data-tip")?.trim();
      if (!texto || !el.isConnected) {
        ocultar();
        return;
      }

      // Evita el doble tooltip nativo amarillo del navegador si existiera `title`
      if (el.hasAttribute("title")) {
        el.removeAttribute("title");
      }

      pop.textContent = texto;

      // Si está dentro de un `<dialog>` modal abierto, mover el popover dentro de ese `<dialog>`
      // asegura que su capa superior quede por encima del modal actual en todos los navegadores.
      const hostDialog = el.closest("dialog[open]");
      const contenedorDestino = hostDialog ?? document.body;
      if (pop.parentElement !== contenedorDestino) {
        contenedorDestino.appendChild(pop);
      }

      try {
        if (!pop.matches(":popover-open")) {
          pop.showPopover();
        }
      } catch {
        pop.classList.add("is-visible");
      }

      const prev = activoRef.current;
      if (prev && prev !== el && prev.getAttribute("aria-describedby") === tipId) {
        prev.removeAttribute("aria-describedby");
      }
      activoRef.current = el;
      const nombreVisible = (el.getAttribute("aria-label") ?? el.textContent ?? "").trim();
      if (!el.hasAttribute("aria-describedby") && nombreVisible.toLowerCase() !== texto.toLowerCase()) {
        el.setAttribute("aria-describedby", tipId);
      }

      const rect = el.getBoundingClientRect();
      const tipRect = pop.getBoundingClientRect();
      const margen = 8;
      const separacion = 7;

      const preferirAbajo = el.getAttribute("data-tip-pos") === "bottom" || rect.top < tipRect.height + separacion + margen;
      const top = preferirAbajo
        ? Math.min(window.innerHeight - tipRect.height - margen, rect.bottom + separacion)
        : Math.max(margen, rect.top - tipRect.height - separacion);

      let left = rect.left + rect.width / 2 - tipRect.width / 2;
      left = Math.max(margen, Math.min(window.innerWidth - tipRect.width - margen, left));

      pop.style.top = `${Math.round(top)}px`;
      pop.style.left = `${Math.round(left)}px`;
      pop.dataset.placement = preferirAbajo ? "bottom" : "top";
    };

    const programarApertura = (el: HTMLElement, inmediato = false): void => {
      if (timerCerrarRef.current !== null) {
        window.clearTimeout(timerCerrarRef.current);
        timerCerrarRef.current = null;
      }
      if (activoRef.current === el) {
        posicionarYMostrar(el);
        return;
      }
      if (timerAbrirRef.current !== null) {
        window.clearTimeout(timerAbrirRef.current);
      }
      const yaAbierto = activoRef.current !== null;
      const demora = inmediato || yaAbierto ? 40 : 190;
      timerAbrirRef.current = window.setTimeout(() => {
        timerAbrirRef.current = null;
        posicionarYMostrar(el);
      }, demora);
    };

    const programarCierre = (): void => {
      if (timerAbrirRef.current !== null) {
        window.clearTimeout(timerAbrirRef.current);
        timerAbrirRef.current = null;
      }
      if (timerCerrarRef.current !== null) {
        window.clearTimeout(timerCerrarRef.current);
      }
      timerCerrarRef.current = window.setTimeout(() => {
        timerCerrarRef.current = null;
        if (!sobreTooltipRef.current) {
          ocultar();
        }
      }, 110);
    };

    const onPointerOver = (e: PointerEvent): void => {
      if (e.pointerType === "touch") return;
      if (pop.contains(e.target as Node)) {
        sobreTooltipRef.current = true;
        if (timerCerrarRef.current !== null) {
          window.clearTimeout(timerCerrarRef.current);
          timerCerrarRef.current = null;
        }
        return;
      }
      sobreTooltipRef.current = false;
      const destino = buscarElementoConTip(e.target);
      if (destino) {
        programarApertura(destino, false);
      } else if (activoRef.current) {
        programarCierre();
      }
    };

    const onPointerDown = (): void => {
      sobreTooltipRef.current = false;
      ocultar();
    };

    const onFocusIn = (e: FocusEvent): void => {
      const destino = buscarElementoConTip(e.target);
      if (destino && destino.matches(":focus-visible")) {
        programarApertura(destino, true);
      }
    };

    const onFocusOut = (): void => {
      if (!sobreTooltipRef.current) {
        programarCierre();
      }
    };

    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key === "Escape" && activoRef.current) {
        ocultar();
      }
    };

    const onScrollOrResize = (): void => {
      if (activoRef.current) ocultar();
    };

    document.addEventListener("pointerover", onPointerOver, { passive: true });
    document.addEventListener("pointerdown", onPointerDown, { passive: true });
    document.addEventListener("focusin", onFocusIn);
    document.addEventListener("focusout", onFocusOut);
    document.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("scroll", onScrollOrResize, { capture: true, passive: true });
    window.addEventListener("resize", onScrollOrResize, { passive: true });

    return () => {
      ocultar();
      document.removeEventListener("pointerover", onPointerOver);
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("focusin", onFocusIn);
      document.removeEventListener("focusout", onFocusOut);
      document.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("scroll", onScrollOrResize, true);
      window.removeEventListener("resize", onScrollOrResize);
    };
  }, [tipId]);

  return (
    <div
      ref={popoverRef}
      id={tipId}
      role="tooltip"
      className="app-tooltip"
      style={{ "--tip-max": "270px" } as CSSProperties}
      {...({ popover: "manual" } as Record<string, string>)}
    />
  );
}
