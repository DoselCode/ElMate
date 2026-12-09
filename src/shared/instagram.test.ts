import { describe, expect, it } from "vitest";
import {
  INSTAGRAM_GRAPH,
  instagramEmbedSrc,
  instagramEmbedUrl,
  instagramProfileUsername,
  isInstagramEmbedMessage,
  isInstagramUrl,
  normalizeInstagramPost,
  parseInstagramAccounts,
  parseInstagramMedia,
  parseInstagramPosts,
  pickInstagramAccount,
} from "./instagram";

describe("normalizeInstagramPost", () => {
  it("acepta posts, reels y links con perfil o parámetros", () => {
    expect(normalizeInstagramPost("https://www.instagram.com/p/DAbc123_-x/?img_index=1&igsh=zzz")).toBe("https://www.instagram.com/p/DAbc123_-x/");
    expect(normalizeInstagramPost("https://instagram.com/elmate.cordoba/reel/Cxyz987654/")).toBe("https://www.instagram.com/reel/Cxyz987654/");
    expect(normalizeInstagramPost("https://www.instagram.com/reels/Cxyz987654")).toBe("https://www.instagram.com/reel/Cxyz987654/");
  });

  it("rechaza lo que no es una publicación", () => {
    expect(normalizeInstagramPost("https://www.instagram.com/elmate.cordoba/")).toBeNull();
    expect(normalizeInstagramPost("https://facebook.com/p/Cxyz987654/")).toBeNull();
    expect(normalizeInstagramPost("hola")).toBeNull();
  });
});

describe("parseInstagramPosts", () => {
  it("separa válidos e inválidos y descarta repetidos", () => {
    const { urls, invalid } = parseInstagramPosts(
      "https://www.instagram.com/p/Aaaaa11111/\nhttps://www.instagram.com/p/Aaaaa11111/?igsh=1\nlo-que-sea, https://www.instagram.com/reel/Bbbbb22222/",
    );
    expect(urls).toEqual(["https://www.instagram.com/p/Aaaaa11111/", "https://www.instagram.com/reel/Bbbbb22222/"]);
    expect(invalid).toEqual(["lo-que-sea"]);
  });

  it("texto vacío: sin links", () => {
    expect(parseInstagramPosts("  \n ")).toEqual({ urls: [], invalid: [] });
  });
});

describe("isInstagramUrl", () => {
  it("solo https en instagram.com", () => {
    expect(isInstagramUrl("https://www.instagram.com/elmate.cordoba/")).toBe(true);
    expect(isInstagramUrl("https://instagram.com/elmate.cordoba")).toBe(true);
    expect(isInstagramUrl("javascript:alert(1)")).toBe(false);
    expect(isInstagramUrl("http://www.instagram.com/x")).toBe(false);
    expect(isInstagramUrl("https://instagram.com.evil.com/x")).toBe(false);
    expect(isInstagramUrl("https://evil.com/?u=instagram.com")).toBe(false);
  });
});

describe("instagramEmbedUrl", () => {
  it("agrega /embed", () => {
    expect(instagramEmbedUrl("https://www.instagram.com/p/Aaaaa11111/")).toBe("https://www.instagram.com/p/Aaaaa11111/embed");
  });

  it("los reels se incrustan por /p/ para que se reproduzcan en la web", () => {
    expect(instagramEmbedUrl("https://www.instagram.com/reel/Bbbbb22222/")).toBe("https://www.instagram.com/p/Bbbbb22222/embed");
  });
});

describe("instagramEmbedSrc", () => {
  it("usa los parámetros del embed oficial", () => {
    const src = new URL(
      instagramEmbedSrc("https://www.instagram.com/reel/Bbbbb22222/", { width: 313.6, origin: "https://elmate.com.ar", path: "/?a=1" }),
    );
    expect(src.origin + src.pathname).toBe("https://www.instagram.com/p/Bbbbb22222/embed/");
    expect(Object.fromEntries(src.searchParams)).toEqual({ cr: "1", v: "14", wp: "314", rd: "https://elmate.com.ar", rp: "/?a=1" });
  });
});

describe("isInstagramEmbedMessage", () => {
  it("acepta los avisos del embed de Instagram", () => {
    for (const type of ["LOADING", "MEASURE", "MOUNTED"]) {
      expect(isInstagramEmbedMessage("https://www.instagram.com", JSON.stringify({ type, details: {} }))).toBe(true);
    }
  });

  it("ignora otros orígenes, otros tipos y datos que no son JSON", () => {
    expect(isInstagramEmbedMessage("https://evil.example", JSON.stringify({ type: "MEASURE" }))).toBe(false);
    expect(isInstagramEmbedMessage("https://www.instagram.com", JSON.stringify({ type: "OTRO" }))).toBe(false);
    expect(isInstagramEmbedMessage("https://www.instagram.com", "no es json")).toBe(false);
    expect(isInstagramEmbedMessage("https://www.instagram.com", { type: "MEASURE" })).toBe(false);
    expect(isInstagramEmbedMessage("https://www.instagram.com", "null")).toBe(false);
  });
});

describe("parseInstagramMedia", () => {
  const api = {
    data: [
      { id: "1", media_type: "IMAGE", media_url: "https://scontent.cdninstagram.com/a.jpg", permalink: "https://www.instagram.com/p/AAA111/", caption: "  Mate nuevo  ", timestamp: "2026-11-30T12:00:00+0000" },
      { id: "2", media_type: "VIDEO", media_url: "https://video.cdninstagram.com/v.mp4", thumbnail_url: "https://scontent.cdninstagram.com/t.jpg", permalink: "https://www.instagram.com/reel/BBB222/" },
      { id: "3", media_type: "CAROUSEL_ALBUM", media_url: "https://scontent.cdninstagram.com/c.jpg", permalink: "https://www.instagram.com/p/CCC333/" },
      // Sin foto, link de otro sitio o foto sin https: no se muestran
      { id: "4", media_type: "VIDEO", media_url: "https://video.cdninstagram.com/v.mp4", permalink: "https://www.instagram.com/reel/DDD444/" },
      { id: "5", media_type: "IMAGE", media_url: "https://scontent.cdninstagram.com/e.jpg", permalink: "https://evil.example/p/EEE/" },
      { id: "6", media_type: "IMAGE", media_url: "http://scontent.cdninstagram.com/f.jpg", permalink: "https://www.instagram.com/p/FFF666/" },
    ],
  };

  it("arma foto, texto y tipo; en los videos usa la portada", () => {
    expect(parseInstagramMedia(api)).toEqual([
      { id: "1", permalink: "https://www.instagram.com/p/AAA111/", image: "https://scontent.cdninstagram.com/a.jpg", caption: "Mate nuevo", kind: "image", timestamp: "2026-11-30T12:00:00+0000" },
      { id: "2", permalink: "https://www.instagram.com/reel/BBB222/", image: "https://scontent.cdninstagram.com/t.jpg", caption: "", kind: "video", timestamp: null },
      { id: "3", permalink: "https://www.instagram.com/p/CCC333/", image: "https://scontent.cdninstagram.com/c.jpg", caption: "", kind: "carousel", timestamp: null },
    ]);
  });

  it("respeta el límite y tolera respuestas raras", () => {
    expect(parseInstagramMedia(api, 1).map((m) => m.id)).toEqual(["1"]);
    expect(parseInstagramMedia(null)).toEqual([]);
    expect(parseInstagramMedia({ error: { message: "x" } })).toEqual([]);
    expect(parseInstagramMedia({ data: [null, 3, "x"] })).toEqual([]);
  });
});

describe("INSTAGRAM_GRAPH", () => {
  it("usa la API de Facebook (inicio de sesión unificado), no graph.instagram.com", () => {
    expect(new URL(INSTAGRAM_GRAPH).hostname).toBe("graph.facebook.com");
  });
});

describe("parseInstagramAccounts", () => {
  it("lee las cuentas asignadas al token y descarta lo que no sirve", () => {
    const api = { data: [{ id: "17841439740892257", username: "elmate.cordoba" }, { id: 17841437944998318, username: "doselcode" }, { username: "sin-id" }, null] };
    expect(parseInstagramAccounts(api)).toEqual([
      { id: "17841439740892257", username: "elmate.cordoba" },
      { id: "17841437944998318", username: "doselcode" },
    ]);
  });

  it("respuesta rara: sin cuentas", () => {
    expect(parseInstagramAccounts(null)).toEqual([]);
    expect(parseInstagramAccounts({ error: { message: "x" } })).toEqual([]);
  });
});

describe("instagramProfileUsername", () => {
  it("saca el usuario del link del perfil", () => {
    expect(instagramProfileUsername("https://www.instagram.com/elmate.cordoba/")).toBe("elmate.cordoba");
    expect(instagramProfileUsername("https://instagram.com/ElMate.Cordoba?igsh=1")).toBe("elmate.cordoba");
  });

  it("links que no son de un perfil: null", () => {
    expect(instagramProfileUsername("https://www.instagram.com/p/Aaaaa11111/")).toBeNull();
    expect(instagramProfileUsername("https://evil.com/elmate.cordoba")).toBeNull();
    expect(instagramProfileUsername("")).toBeNull();
  });
});

describe("pickInstagramAccount", () => {
  const elmate = { id: "1", username: "elmate.cordoba" };
  const dosel = { id: "2", username: "doselcode" };

  it("una sola cuenta: esa", () => {
    expect(pickInstagramAccount([elmate], null)).toEqual({ ok: true, account: elmate });
  });

  it("varias cuentas: la del link de \"Datos del local\"", () => {
    expect(pickInstagramAccount([dosel, elmate], "elmate.cordoba")).toEqual({ ok: true, account: elmate });
  });

  it("varias cuentas y ninguna coincide: rechaza y nombra las cuentas", () => {
    const r = pickInstagramAccount([dosel, elmate], "otra.cuenta");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toContain("@doselcode, @elmate.cordoba");
    expect(pickInstagramAccount([dosel, elmate], null).ok).toBe(false);
  });

  it("sin cuentas: rechaza", () => {
    expect(pickInstagramAccount([], "elmate.cordoba").ok).toBe(false);
  });
});
