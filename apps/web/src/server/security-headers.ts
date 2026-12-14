/** Clickjacking-Schutz der App selbst, unabhängig vom Proxy: HTML-Seiten nur von derselben Origin einbetten */
export const FRAME_ANCESTORS = "frame-ancestors 'self'";

/**
 * Seiten, die nie in einem Rahmen stehen dürfen, auch nicht auf derselben Origin: die Zustimmung zu einer OAuth-Verbindung
 * (RFC 9700, 4.16). X-Frame-Options DENY zusätzlich für Browser ohne CSP; ein Proxy, der SAMEORIGIN setzt, ändert daran
 * nichts, denn frame-ancestors geht vor.
 */
const NEVER_FRAMED = ["/oauth/autorisieren"];

/**
 * Kopfzeilen dieser Seiten. Die Route setzt sie zusätzlich selbst (`headers`); withContentSecurityPolicy ergänzt sie
 * auf diesen Pfaden um die übrige App-CSP, lässt aber andere eigene CSPs unverändert.
 */
export const NEVER_FRAMED_HEADERS = { "Content-Security-Policy": "frame-ancestors 'none'", "X-Frame-Options": "DENY" };

/** In der Einführungsphase meldet der Browser Verstöße, der Einbettungsschutz gilt sofort. */
export function withContentSecurityPolicy(response: Response, pathname: string, nonce: string, erzwingen: boolean): Response {
  const contentType = response.headers.get("content-type") ?? "";
  if (!contentType.startsWith("text/html")) return response;
  const existingCsp = response.headers.get("content-security-policy");
  const neverFramed = existingCsp === NEVER_FRAMED_HEADERS["Content-Security-Policy"] || NEVER_FRAMED.includes(pathname.replace(/\/+$/, "").toLowerCase());
  if (existingCsp && existingCsp !== NEVER_FRAMED_HEADERS["Content-Security-Policy"]) return response;
  const copy = new Response(response.body, response);
  if (neverFramed) copy.headers.set("X-Frame-Options", NEVER_FRAMED_HEADERS["X-Frame-Options"]);
  const frameAncestors = neverFramed ? NEVER_FRAMED_HEADERS["Content-Security-Policy"] : FRAME_ANCESTORS;
  const policy = [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}'`,
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    frameAncestors,
    "connect-src 'self'",
    "img-src 'self' data: blob:",
    "style-src 'self'",
    "style-src-attr 'unsafe-inline'",
    // Eigene Seiten dürfen konfigurierbare http(s)-Adressen in einem isolierten Rahmen einbetten.
    "frame-src 'self' https: http:",
  ].join("; ");
  copy.headers.set("Content-Security-Policy", erzwingen ? policy : frameAncestors);
  if (!erzwingen) copy.headers.set("Content-Security-Policy-Report-Only", policy);
  return copy;
}

/**
 * Cache-Control der App für Antworten ohne eigenen. Seiten, `/_serverFn` und `/api` hängen vom Sitzungs-Cookie ab;
 * ohne Header dürfte ein geteilter Cache (CDN mit „Cache Everything“, `proxy_cache`, Varnish) sie speichern und an
 * andere ausliefern. `no-store` statt `no-cache` wie bei den Dateien (file-response.ts): Der Browser legt
 * Buchhaltungsdaten auch nicht auf die Platte, und nach dem Abmelden zeigt „Zurück“ keine Seite aus dem bfcache.
 * Antworten, die gecacht werden sollen, setzen den Header selbst (`/api/kennzeichen`); `/assets/**` und die Dateien aus
 * `public/` liefert Nitro vor dieser Middleware aus (routeRules in vite.config.ts).
 */
export const NO_STORE = "private, no-store";

export function withCacheControl(response: Response): Response {
  if (response.headers.has("cache-control")) return response;
  const copy = new Response(response.body, response);
  copy.headers.set("Cache-Control", NO_STORE);
  return copy;
}

/**
 * Browser-Funktionen, die Haben nicht nutzt, für die Seite und eingebettete fremde Seiten („Eigene Seiten“) sperren.
 * Die Kamera bleibt für die eigene Seite frei (Belegfoto). Passkeys und die Zwischenablage haben eigene Vorgaben des
 * Browsers (nur die eigene Seite) und werden hier nicht angefasst.
 */
export const PERMISSIONS_POLICY = "camera=(self), microphone=(), geolocation=(), payment=(), usb=()";

/** Ergänzt HTML-Antworten um die Permissions-Policy; alles andere und eine schon gesetzte Policy bleiben unverändert. */
export function withPermissionsPolicy(response: Response): Response {
  const contentType = response.headers.get("content-type") ?? "";
  if (!contentType.startsWith("text/html") || response.headers.has("permissions-policy")) return response;
  const copy = new Response(response.body, response);
  copy.headers.set("Permissions-Policy", PERMISSIONS_POLICY);
  return copy;
}

/**
 * Hält die Instanz aus Suchmaschinen heraus (#2559). Bewusst keine robots.txt mit Disallow: Eine gesperrte Adresse ruft
 * der Crawler nicht ab, sieht das noindex nie und kann sie trotzdem aufnehmen.
 */
export const ROBOTS_TAG = "noindex, nofollow";

/** Setzt X-Robots-Tag auf jede Antwort, auch auf Weiterleitungen, JSON und Dateien; ein vorhandener Wert wird ersetzt. */
export function withRobotsTag(response: Response): Response {
  const copy = new Response(response.body, response);
  copy.headers.set("X-Robots-Tag", ROBOTS_TAG);
  return copy;
}
