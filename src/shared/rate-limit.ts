/**
 * Límite de intentos en memoria (ventana fija) para frenar fuerza bruta en el login y abuso del buscador público.
 * La app corre en un único proceso (un contenedor), así que alcanza; si algún día se escala a varias
 * instancias hay que mover el contador a un almacén compartido.
 */

type Bucket = { count: number; limit: number; resetAt: number };
type Result = { ok: boolean; retryAfter: number };

const buckets = new Map<string, Bucket>();
const MAX_BUCKETS = 10_000;

/** El contador ya llegó a su tope: es un bloqueo vigente y no se descarta para hacer lugar. */
const blocking = (b: Bucket) => b.count >= b.limit;

/**
 * Hace lugar cuando el mapa se llena (si no, crecería sin tope con claves distintas): primero los vencidos,
 * después los más viejos que no bloquean nada. Nunca se vacía entero: eso dejaba que cualquiera borrara los
 * bloqueos del login mandando miles de claves nuevas.
 */
function makeRoom(now: number) {
  if (buckets.size < MAX_BUCKETS) return;
  for (const [k, b] of buckets) if (b.resetAt <= now) buckets.delete(k);
  const target = MAX_BUCKETS * 0.9;
  for (const [k, b] of buckets) {
    if (buckets.size < target) return;
    if (!blocking(b)) buckets.delete(k);
  }
  // Todos bloquean (ataque desde miles de IPs): se descartan los más viejos
  for (const k of buckets.keys()) {
    if (buckets.size < target) return;
    buckets.delete(k);
  }
}

const secondsLeft = (b: Bucket, now: number) => Math.ceil((b.resetAt - now) / 1000);

/**
 * Cuenta un intento sobre `key`. ok=false cuando se superó `limit` dentro de la ventana de `windowMs`;
 * retryAfter son los segundos que faltan para que se libere.
 */
export function rateLimit(key: string, limit: number, windowMs: number, now = Date.now()): Result {
  const bucket = buckets.get(key);
  if (!bucket || bucket.resetAt <= now) {
    buckets.delete(key);
    makeRoom(now);
    buckets.set(key, { count: 1, limit, resetAt: now + windowMs });
    return { ok: true, retryAfter: 0 };
  }
  bucket.count += 1;
  bucket.limit = limit;
  return { ok: bucket.count <= limit, retryAfter: secondsLeft(bucket, now) };
}

/** Consulta sin contar: ok=false si `key` ya acumuló `limit` intentos en su ventana. */
function peek(key: string, limit: number, now: number): Result {
  const bucket = buckets.get(key);
  if (!bucket || bucket.resetAt <= now) return { ok: true, retryAfter: 0 };
  return { ok: bucket.count < limit, retryAfter: secondsLeft(bucket, now) };
}

const LOGIN_WINDOW_MS = 15 * 60_000;
/** Intentos por IP (buenos o malos): frena a quien prueba muchas cuentas. */
const LOGIN_PER_IP = 30;
/** Fallos de una cuenta desde una IP: frena a quien prueba claves sin bloquearle la cuenta al dueño. */
const LOGIN_FAILS_PER_ACCOUNT_IP = 8;
/** Fallos de una cuenta desde todas las IPs: tope para un ataque repartido en muchas IPs. */
const LOGIN_FAILS_PER_ACCOUNT = 100;

const accountKey = (email: string) => `login:fail:${email.trim().toLowerCase()}`;

/**
 * ¿Se puede intentar entrar? Cuenta el intento de la IP; los de la cuenta se miran sin contar, porque solo los
 * fallos suman (recordLoginFailure). Si la IP ya está frenada no se crea ningún contador de cuenta.
 */
export function checkLogin(email: string, ip: string, now = Date.now()): Result {
  const byIp = rateLimit(`login:ip:${ip}`, LOGIN_PER_IP, LOGIN_WINDOW_MS, now);
  if (!byIp.ok) return byIp;
  const local = peek(`${accountKey(email)}:${ip}`, LOGIN_FAILS_PER_ACCOUNT_IP, now);
  if (!local.ok) return local;
  return peek(accountKey(email), LOGIN_FAILS_PER_ACCOUNT, now);
}

export function recordLoginFailure(email: string, ip: string, now = Date.now()) {
  rateLimit(`${accountKey(email)}:${ip}`, LOGIN_FAILS_PER_ACCOUNT_IP, LOGIN_WINDOW_MS, now);
  rateLimit(accountKey(email), LOGIN_FAILS_PER_ACCOUNT, LOGIN_WINDOW_MS, now);
}

/** Entró bien: se olvidan sus fallos desde esa IP (el tope global de la cuenta sigue corriendo). */
export function recordLoginSuccess(email: string, ip: string) {
  buckets.delete(`${accountKey(email)}:${ip}`);
}

/** IP del cliente según el proxy (Coolify/Traefik pone la real en X-Forwarded-For). */
export function ipFrom(headers: { get(name: string): string | null }): string {
  const forwarded = headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return (forwarded || headers.get("x-real-ip") || "desconocida").slice(0, 64);
}

/** Solo para tests. */
export function resetRateLimits() {
  buckets.clear();
}
