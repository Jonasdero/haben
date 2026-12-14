import { HeadContent, Outlet, Scripts, createRootRoute, useRouter } from "@tanstack/react-router";
import { useEffect, type ReactNode } from "react";
import { syncThemeColor, THEME_SCRIPT } from "../lib/theme.ts";
import { NAV_SCRIPT } from "../lib/nav-rail.ts";
import styles from "../styles.css?url";

export const Route = createRootRoute({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
      // Navigation von Wald hell; im Browser setzt syncThemeColor die Farbe der gewählten Navigation
      { name: "theme-color", content: "#16211C" },
      // Eine Instanz gehört nicht in Suchmaschinen (zusammen mit X-Robots-Tag, security-headers.ts)
      { name: "robots", content: "noindex" },
      { title: "Haben" },
    ],
    links: [
      { rel: "icon", href: "/favicon.svg", type: "image/svg+xml" },
      { rel: "manifest", href: "/manifest.webmanifest" },
      { rel: "apple-touch-icon", href: "/apple-touch-icon.png" },
      { rel: "stylesheet", href: styles },
    ],
  }),
  component: () => (
    <Document>
      <Outlet />
    </Document>
  ),
});

function Document({ children }: { children: ReactNode }) {
  const nonce = useRouter().options.ssr?.nonce;
  // Service Worker fürs Installieren und für Teil-Uploads aus dem Teilen-Menü; data-bereit zeigt den E2E-Tests die Hydrierung
  useEffect(() => {
    document.documentElement.dataset.bereit = "1";
    if ("serviceWorker" in navigator) void navigator.serviceWorker.register("/sw.js").catch(() => {});
  }, []);
  useEffect(syncThemeColor, []);
  return (
    // data-theme und data-mode setzt das Skript vor dem Hydrieren; der Server kennt die Wahl nicht
    <html lang="de" suppressHydrationWarning>
      <head>
        {/* Theme und Seitenleisten-Breite vor dem ersten Zeichnen setzen, sonst blitzt oder springt die Oberfläche */}
        {/* biome-ignore lint/security/noDangerouslySetInnerHtml: feste Skripte aus dem Quelltext, keine Eingaben */}
        <script nonce={nonce} dangerouslySetInnerHTML={{ __html: THEME_SCRIPT + NAV_SCRIPT }} />
        <HeadContent />
      </head>
      <body>
        {children}
        <Scripts />
      </body>
    </html>
  );
}
