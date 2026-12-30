"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useId, useRef, useState, useTransition } from "react";
import { CaretDown, List, MagnifyingGlass, ShoppingCartSimple, X } from "@phosphor-icons/react";
import { NavProgress } from "@/front/shared/ui/nav-progress";
import { useCart } from "../cart/cart-provider";
import { Logo } from "./logo";
import { SearchPanel } from "./search-panel";

/** Link del menú. Con `children` se muestra como desplegable (ej. "Categorías"). */
export type NavLink = { href: string; label: string; children?: { href: string; label: string }[] };

export function SiteHeader({ storeName, logo, links }: { storeName: string; logo: string | null; links: NavLink[] }) {
  const pathname = usePathname();
  const cart = useCart();
  const [menuOpen, setMenuOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const menuId = useId();
  // Los menús se cierran al elegir y el link desaparece: la navegación (y su señal de carga) la lleva el header
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const navigate = (href: string) => (e: { preventDefault: () => void }) => {
    e.preventDefault();
    startTransition(() => router.push(href));
  };
  const closeSearch = useCallback(() => setSearchOpen(false), []);

  // Al navegar se cierran el menú y el buscador (ajuste en el render, no en un efecto)
  const [lastPath, setLastPath] = useState(pathname);
  if (pathname !== lastPath) {
    setLastPath(pathname);
    setMenuOpen(false);
    setSearchOpen(false);
  }

  const iconBtn =
    "relative grid size-11 cursor-pointer place-items-center rounded-full text-foreground transition-colors hover:bg-primary-soft";

  return (
    <header className="sticky top-0 z-40 px-3 pt-3 sm:px-6">
      <NavProgress active={pending} />
      <div className="relative mx-auto max-w-[82rem] rounded-[2rem] bg-surface/95 px-4 py-3 shadow-[0_6px_24px_rgb(16_21_28/0.06)] backdrop-blur sm:px-6">
        <div className="flex items-center justify-between gap-4">
          {/* El anillo del logo se completa a medida que se baja por la página */}
          <Logo name={storeName} src={logo} />

          <nav aria-label="Principal" className="hidden lg:block">
            <ul className="flex items-center gap-1">
              {links.map((l) =>
                l.children ? (
                  <li key={l.label}>
                    <NavDropdown link={l} navigate={navigate} key={pathname} />
                  </li>
                ) : (
                  <li key={l.href}>
                    <Link
                      href={l.href}
                      prefetch={l.href.startsWith("/tienda") ? true : undefined}
                      aria-current={pathname === l.href ? "page" : undefined}
                      className="rounded-full px-3 py-2 text-[0.95rem] font-bold text-foreground transition-colors hover:text-primary aria-[current=page]:text-primary xl:px-4"
                    >
                      {l.label}
                    </Link>
                  </li>
                ),
              )}
            </ul>
          </nav>

          <div className="flex items-center gap-1">
            <button
              type="button"
              className={iconBtn}
              aria-label="Buscar productos"
              aria-expanded={searchOpen}
              data-search-toggle
              onClick={() => {
                setMenuOpen(false);
                setSearchOpen((v) => !v);
              }}
            >
              <MagnifyingGlass size={22} aria-hidden />
            </button>
            <button type="button" className={iconBtn} onClick={cart.open} aria-label={`Ver carrito, ${cart.count} productos`}>
              <ShoppingCartSimple size={22} aria-hidden />
              {cart.count > 0 && (
                <span className="absolute right-0.5 top-0.5 grid min-w-5 place-items-center rounded-full bg-accent px-1 text-[0.7rem] font-bold leading-5 text-white" aria-hidden>
                  {cart.count}
                </span>
              )}
            </button>
            <button
              type="button"
              className={`${iconBtn} lg:hidden`}
              aria-label={menuOpen ? "Cerrar menú" : "Abrir menú"}
              aria-expanded={menuOpen}
              aria-controls={menuId}
              onClick={() => {
                setSearchOpen(false);
                setMenuOpen((v) => !v);
              }}
            >
              {menuOpen ? <X size={22} aria-hidden /> : <List size={22} aria-hidden />}
            </button>
          </div>
        </div>

        {/* Buscador y menú del celular flotan debajo del header (no lo estiran) */}
        {searchOpen && <SearchPanel onClose={closeSearch} />}

        {menuOpen && (
          <nav
            id={menuId}
            aria-label="Principal"
            className="search-pop absolute inset-x-0 top-full mt-3 max-h-[calc(100svh-7rem)] overflow-y-auto rounded-[1.75rem] border border-border bg-surface p-2 shadow-[0_24px_60px_rgb(16_21_28/0.16)] lg:hidden"
          >
            <ul className="grid gap-1">
              {links.map((l) => (
                <li key={l.label}>
                  <Link
                    href={l.href}
                    onClick={() => setMenuOpen(false)}
                    onNavigate={navigate(l.href)}
                    className="block rounded-2xl px-4 py-3 font-bold hover:bg-primary-soft hover:text-primary"
                  >
                    {l.label}
                  </Link>
                  {l.children && (
                    <ul className="ml-4 grid grid-cols-2 gap-0.5 border-l-2 border-primary-soft pl-2">
                      {l.children.map((c) => (
                        <li key={c.href}>
                          <Link
                            href={c.href}
                            onClick={() => setMenuOpen(false)}
                            onNavigate={navigate(c.href)}
                            className="block rounded-2xl px-4 py-2.5 font-semibold text-muted hover:bg-primary-soft hover:text-primary"
                          >
                            {c.label}
                          </Link>
                        </li>
                      ))}
                    </ul>
                  )}
                </li>
              ))}
            </ul>
          </nav>
        )}
      </div>
    </header>
  );
}

/** Desplegable de escritorio. Se cierra al elegir, al hacer clic afuera o con Escape. */
function NavDropdown({ link, navigate }: { link: NavLink; navigate: (href: string) => (e: { preventDefault: () => void }) => void }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const listId = useId();
  // Con muchas categorías, dos columnas para que el menú no quede larguísimo
  const twoColumns = (link.children?.length ?? 0) > 6;

  useEffect(() => {
    if (!open) return;
    const onPointer = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        buttonRef.current?.focus();
      }
    };
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div ref={ref} className="relative">
      <button
        ref={buttonRef}
        type="button"
        aria-expanded={open}
        aria-controls={listId}
        onClick={() => setOpen((v) => !v)}
        className="inline-flex cursor-pointer items-center gap-1 rounded-full px-3 py-2 text-[0.95rem] font-bold text-foreground transition-colors hover:text-primary aria-expanded:text-primary xl:px-4"
      >
        {link.label}
        <CaretDown size={14} weight="bold" className={`transition-transform ${open ? "rotate-180" : ""}`} aria-hidden />
      </button>
      {open && (
        <ul
          id={listId}
          className={`absolute left-1/2 top-full z-50 mt-3 grid -translate-x-1/2 gap-x-1 rounded-3xl border border-border bg-surface p-2 shadow-[0_16px_40px_rgb(16_21_28/0.12)] ${
            twoColumns ? "w-[26rem] grid-cols-2" : "w-56"
          }`}
        >
          {link.children?.map((c) => (
            <li key={c.href}>
              <Link
                href={c.href}
                onClick={() => setOpen(false)}
                onNavigate={navigate(c.href)}
                className="block rounded-2xl px-4 py-2.5 font-bold text-foreground transition-colors hover:bg-primary-soft hover:text-primary"
              >
                {c.label}
              </Link>
            </li>
          ))}
          <li className={`mt-1 border-t border-border pt-1 ${twoColumns ? "col-span-2" : ""}`}>
            <Link
              href={link.href}
              onClick={() => setOpen(false)}
              onNavigate={navigate(link.href)}
              className="block rounded-2xl px-4 py-2.5 text-sm font-bold text-primary transition-colors hover:bg-primary-soft"
            >
              Ver todos los productos
            </Link>
          </li>
        </ul>
      )}
    </div>
  );
}
