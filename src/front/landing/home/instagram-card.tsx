import Image from "next/image";
import { CopySimple, InstagramLogo, Play } from "@phosphor-icons/react/dist/ssr";
import type { InstagramMedia } from "@/shared/instagram";

/**
 * Publicación de Instagram leída por la API, con el diseño de la web (sin iframe): la foto, el comienzo del
 * texto y un ícono si es un reel o un carrusel. Toda la tarjeta lleva a la publicación en Instagram.
 * La foto pasa por el optimizador de Next (se sirve desde la propia web, en el tamaño justo).
 */
export function InstagramCard({ post, index }: { post: InstagramMedia; index: number }) {
  const caption = post.caption.replace(/\s+/g, " ");
  const label = `Publicación ${index + 1} de Instagram${caption ? `: ${caption.slice(0, 80)}` : ""}`;
  return (
    <a
      href={post.permalink}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={label}
      className="group relative block aspect-[4/5] overflow-hidden rounded-2xl bg-[#f2f5f9] shadow-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
    >
      <Image
        src={post.image}
        alt=""
        fill
        sizes="(min-width: 1024px) 28rem, (min-width: 640px) 45vw, 92vw"
        className="object-cover transition duration-500 group-hover:scale-[1.04]"
      />
      {post.kind !== "image" && (
        <span className="absolute right-3 top-3 grid size-9 place-items-center rounded-full bg-black/45 text-white backdrop-blur-sm" aria-hidden>
          {post.kind === "video" ? <Play size={18} weight="fill" /> : <CopySimple size={18} weight="bold" />}
        </span>
      )}
      {/* Texto al pie, sobre un degradado para que se lea sobre cualquier foto */}
      <span className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/75 via-black/35 to-transparent px-4 pb-4 pt-16 text-white">
        {caption && <span className="line-clamp-2 text-sm leading-snug">{caption}</span>}
        <span className="mt-2 inline-flex items-center gap-1.5 text-xs font-bold opacity-90 transition group-hover:opacity-100">
          <InstagramLogo size={16} weight="bold" aria-hidden /> Ver en Instagram
        </span>
      </span>
    </a>
  );
}
