"use client";

import { useLinkStatus } from "next/link";
import { createPortal } from "react-dom";

/**
 * Señal de "cargando" al filtrar o cambiar de página: una barra arriba de la pantalla. Mientras está, lo marcado con
 * `data-nav-results` se ve atenuado (globals.css). Es para navegaciones que dejan a la vista el contenido anterior;
 * las que cambian de sección muestran su loading.tsx.
 * Va directo en <body>: dentro del header, `position: fixed` quedaría relativo a él por su desenfoque.
 */
export function NavProgress({ active }: { active: boolean }) {
  return active ? createPortal(<div className="nav-progress" aria-hidden />, document.body) : null;
}

/** Lo mismo para un <Link>: se pone adentro. Si el link desaparece al hacer clic (un menú que se cierra), no sirve. */
export function LinkProgress() {
  return <NavProgress active={useLinkStatus().pending} />;
}
