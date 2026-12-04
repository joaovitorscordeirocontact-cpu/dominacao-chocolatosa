import type { MetadataRoute } from "next";
import { asset } from "@/lib/assets";

export const dynamic = "force-static";

/**
 * Dá nome e ícones ao atalho na tela inicial. `display: "browser"` é proposital:
 * o jogo continua abrindo no navegador, com a mesma sessão (e as mesmas salas
 * do moderador). Não há cache offline.
 *
 * `id` é resolvido a partir da raiz do domínio, então inclui a subpasta.
 */
export default function manifest(): MetadataRoute.Manifest {
  const home = asset("/");
  const icon = (file: string, size: number, purpose: "any" | "maskable") => ({
    src: asset(`/icons/${file}`),
    sizes: `${size}x${size}`,
    type: "image/png",
    purpose,
  });
  return {
    id: home,
    start_url: home,
    scope: home,
    name: "Dominação Chocolatosa",
    short_name: "Chocolatosa",
    description: "Topa ou Arrisca? Jogo presencial de equipes.",
    lang: "pt-BR",
    display: "browser",
    background_color: "#1d0e0c",
    theme_color: "#1d0e0c",
    icons: [
      icon("icon-192.png", 192, "any"),
      icon("icon-512.png", 512, "any"),
      icon("icon-maskable-192.png", 192, "maskable"),
      icon("icon-maskable-512.png", 512, "maskable"),
    ],
  };
}
