# Conectar Instagram a la web

La home muestra las últimas 6 publicaciones de **@elmate.cordoba** usando la API oficial de Instagram
("API de Instagram con inicio de sesión unificado"). Hacen falta una clave en Vercel, una tabla en la base y un
**token** que se genera una sola vez.

Si algo falta, la home no se rompe: muestra los links de publicaciones cargados a mano en "Datos del local".

> **Quién hace qué**
> - 🧉 **Alfonso** (dueño de la cuenta): el paso 1 y el login del paso 4.
> - 💻 **Nosotros**: todo lo demás.

---

## Parte A — Preparar el servidor 💻

Mirar primero *Panel → Datos del local → "Instagram conectado"*: si **no** aparece el aviso amarillo que pide
`SUPABASE_SERVICE_ROLE_KEY`, esta parte ya está hecha.

1. **Clave en Vercel:** proyecto `el-mate` → *Settings → Environment Variables* → `SUPABASE_SERVICE_ROLE_KEY`, con la
   clave secreta de Supabase (*Project Settings → API Keys*). **Nunca** con prefijo `NEXT_PUBLIC_`: es solo del servidor.
   Después, **redeploy**.
2. **Tabla en la base:** `supabase/migrations/20261202000000_instagram_api.sql` ya está aplicada. Crea
   `instagram_connection`, donde se guarda el token; solo el servidor puede leerla.

---

## Parte B — Obtener el token

### 1. Pasar la cuenta a profesional 🧉

En la app de Instagram con la cuenta @elmate.cordoba:

**Perfil → ☰ → Tipo de cuenta y herramientas → Cambiar a cuenta profesional → Empresa**

- No se pierden seguidores ni publicaciones.
- Si la cuenta es privada, pasa a ser pública (las cuentas profesionales son públicas).

### 2. Crear la app en Meta 💻

En <https://developers.facebook.com>, registrarse como desarrollador y crear una app con el caso de uso de
**Instagram**. Si ya hay una creada, usar esa.

### 3. Crear la configuración 💻

En la app: **Instagram → Configuración de la API con inicio de sesión unificado → Crear nueva configuración**.

- Vencimiento del token: **Nunca**. La web no lo renueva sola: con otro vencimiento, un día deja de andar.
- Permiso: `instagram_basic`.

### 4. Generar el token 💻 + 🧉 juntos

En **Generar tokens de acceso**, tocar **Generar token** en la fila de la cuenta del local y copiarlo.

Si pide iniciar sesión, la contraseña y el código los escribe Alfonso: en persona en nuestra compu, o en la suya
compartiendo pantalla. No hace falta que nos pase la contraseña.

### 5. Pegar el token en el panel 💻

**Panel → Datos del local → "Instagram conectado" → pegar el token → Conectar**

- En verde, "conectado como @elmate.cordoba": listo. La home se actualiza en hasta 30 minutos.
- Si el token da acceso a varias cuentas, se usa la del link de Instagram cargado en "Datos del local".
- Si Instagram lo rechaza, el panel muestra el motivo que dio Meta.

---

## Reglas

- 🔒 El token **no se manda** por WhatsApp, mail ni el grupo: se copia de Meta y se pega directo en el panel.
- Meta cambia seguido los nombres de los botones. Si algo no coincide exacto, buscar la opción más parecida.

## Después

- Si en el panel aparece en rojo ("El token dejó de funcionar"): repetir los pasos 4 y 5. Pasa, por ejemplo, si se
  desvincula la app desde Instagram.
- Para reemplazar un token que anda, usar **Cambiar token**.
- **Desconectar** en el panel borra el token; la home vuelve a mostrar los links cargados a mano.
