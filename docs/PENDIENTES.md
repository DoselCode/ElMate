# Lo que falta

Estado al 30/12/2026.

La web está en <https://www.elmatecordoba.com.ar>, en Vercel, con la base en Supabase Cloud. El servidor viejo
(Coolify) ya no se usa. Hay una sola base, la real: todo lo que se corre en el SQL Editor afecta al local.

---

## 1. Publicar los arreglos de caja y caché

Rama `fix/estabilidad-caja-y-cache`. El orden importa: primero la base, después la web.

- [ ] Hacer una copia: GitHub → **Actions → Backup diario → Run workflow**, y esperar a que termine bien.
- [ ] En Supabase → *SQL Editor*, pegar y ejecutar `supabase/migrations/20261229000000_ventas_sin_duplicados.sql`.
      No borra datos y la web publicada hoy sigue vendiendo igual.
- [ ] Unir la rama a `master` y esperar el deploy de Vercel.
- [ ] Probar: abrir la home, un producto y la tienda; en el panel, hacer una venta de prueba y anularla.

Si se publica la web sin la migración, se vende igual, pero reintentar un cobro después de un corte de internet puede
registrar la venta dos veces.

---

## 2. Instagram en la home

Seguir [INSTAGRAM.md](INSTAGRAM.md). El código ya está publicado.

- [ ] En *Panel → Datos del local*, mirar la tarjeta "Instagram conectado". En verde: listo, no falta nada.
- [ ] Si no está en verde, seguir la guía según lo que diga la tarjeta.

---

## 3. Limpiar los movimientos de prueba

- [ ] Anular en el panel las ventas de prueba que sigan vigentes, si quedó alguna.
- [ ] Correr `scripts/limpiar-movimientos.sql` en el SQL Editor, paso por paso. Borra solo los movimientos anteriores al
      02/12/2026 y conserva los de ventas vigentes.

---

## 4. Verificar en el panel

- [ ] En *Ingresos*, comprobar que las flechas para cambiar de año andan.

---

## Hecho

- Dominio `elmatecordoba.com.ar` con HTTPS; sin `www` redirige a `www`. El DNS se maneja en Cloudflare, con la nube gris
  (*DNS only*). Vence en NIC Argentina el 03/12/2027.
- Copias de seguridad diarias: la primera automática terminó bien el 30/12/2026. Ver `docs/BACKUPS.md` (en `master`).
