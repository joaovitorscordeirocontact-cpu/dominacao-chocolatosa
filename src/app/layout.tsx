import type { Metadata, Viewport } from "next";
import "@fontsource/lilita-one/latin-400.css";
import "@fontsource-variable/nunito/wght.css";
import { MotionProvider } from "@/components/ui/MotionProvider";
import { asset } from "@/lib/assets";
import "./globals.css";

export const metadata: Metadata = {
  title: "Dominação Chocolatosa",
  description: "Topa ou Arrisca? Jogo presencial de equipes.",
  // Gerados por scripts/preparar-icones.py. Caminhos com a subpasta do site.
  icons: {
    icon: [
      { url: asset("/icons/favicon.ico"), sizes: "16x16 32x32 48x48", type: "image/x-icon" },
      { url: asset("/icons/favicon-32.png"), sizes: "32x32", type: "image/png" },
      { url: asset("/icons/icon-192.png"), sizes: "192x192", type: "image/png" },
    ],
    apple: [{ url: asset("/icons/apple-touch-icon.png"), sizes: "180x180", type: "image/png" }],
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#1d0e0c",
  colorScheme: "dark",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="pt-BR">
      <body>
        <MotionProvider>{children}</MotionProvider>
      </body>
    </html>
  );
}
