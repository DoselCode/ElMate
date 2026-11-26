import { beforeEach, describe, expect, it } from "vitest";
import { checkLogin, ipFrom, rateLimit, recordLoginFailure, recordLoginSuccess, resetRateLimits } from "./rate-limit";

beforeEach(resetRateLimits);

describe("rateLimit", () => {
  it("deja pasar hasta el límite y bloquea después", () => {
    for (let i = 0; i < 3; i++) expect(rateLimit("a", 3, 60_000, 1000).ok).toBe(true);
    const blocked = rateLimit("a", 3, 60_000, 1000);
    expect(blocked.ok).toBe(false);
    expect(blocked.retryAfter).toBe(60);
  });

  it("cada clave tiene su propio contador", () => {
    rateLimit("a", 1, 60_000, 1000);
    expect(rateLimit("a", 1, 60_000, 1000).ok).toBe(false);
    expect(rateLimit("b", 1, 60_000, 1000).ok).toBe(true);
  });

  it("al terminar la ventana se libera", () => {
    rateLimit("a", 1, 60_000, 1000);
    expect(rateLimit("a", 1, 60_000, 1000).ok).toBe(false);
    expect(rateLimit("a", 1, 60_000, 61_001).ok).toBe(true);
  });

  it("llenar el mapa con claves nuevas no borra los bloqueos recientes", () => {
    for (let i = 0; i < 5; i++) rateLimit("victima", 3, 60_000, 1000);
    expect(rateLimit("victima", 3, 60_000, 1000).ok).toBe(false);
    // Las claves basura llegan después: se descartan las más viejas de ellas, no todo el mapa
    for (let i = 0; i < 20_000; i++) rateLimit(`basura-${i}`, 3, 60_000, 2000);
    expect(rateLimit("victima", 3, 60_000, 2000).ok).toBe(false);
  });
});

describe("login", () => {
  const ok = (email: string, ip: string, now = 1000) => checkLogin(email, ip, now).ok;
  const fail = (email: string, ip: string, times: number, now = 1000) => {
    for (let i = 0; i < times; i++) recordLoginFailure(email, ip, now);
  };

  it("bloquea la cuenta desde la IP que acumula 8 fallos", () => {
    fail("admin@x.com", "1.1.1.1", 7);
    expect(ok("admin@x.com", "1.1.1.1")).toBe(true);
    fail("admin@x.com", "1.1.1.1", 1);
    expect(ok("ADMIN@x.com", "1.1.1.1")).toBe(false);
  });

  it("los fallos de otro no bloquean a quien entra desde otra IP", () => {
    fail("admin@x.com", "6.6.6.6", 20);
    expect(ok("admin@x.com", "6.6.6.6")).toBe(false);
    expect(ok("admin@x.com", "2.2.2.2")).toBe(true);
  });

  it("solo cuentan los fallos: entrar bien varias veces no bloquea la cuenta", () => {
    for (let i = 0; i < 12; i++) {
      expect(ok("admin@x.com", "1.1.1.1")).toBe(true);
      recordLoginSuccess("admin@x.com", "1.1.1.1");
    }
  });

  it("entrar bien borra los fallos previos de esa IP", () => {
    fail("admin@x.com", "1.1.1.1", 7);
    recordLoginSuccess("admin@x.com", "1.1.1.1");
    fail("admin@x.com", "1.1.1.1", 7);
    expect(ok("admin@x.com", "1.1.1.1")).toBe(true);
  });

  it("un ataque repartido en muchas IPs igual frena en el tope por cuenta", () => {
    for (let i = 0; i < 100; i++) fail("admin@x.com", `9.9.${Math.floor(i / 7)}.${i % 7}`, 1);
    expect(ok("admin@x.com", "2.2.2.2")).toBe(false);
  });

  it("cada IP tiene un tope de intentos, aunque cambie de cuenta", () => {
    for (let i = 0; i < 30; i++) expect(ok(`u${i}@x.com`, "3.3.3.3")).toBe(true);
    expect(ok("otra@x.com", "3.3.3.3")).toBe(false);
  });
});

describe("ipFrom", () => {
  const h = (v: Record<string, string>) => ({ get: (n: string) => v[n] ?? null });
  it("toma la primera IP de X-Forwarded-For", () => {
    expect(ipFrom(h({ "x-forwarded-for": "1.2.3.4, 10.0.0.1" }))).toBe("1.2.3.4");
  });
  it("sin cabeceras devuelve un valor fijo", () => {
    expect(ipFrom(h({}))).toBe("desconocida");
  });
});
