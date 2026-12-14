import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { fileResponse } from "./file-response.ts";
import {
  FRAME_ANCESTORS,
  NEVER_FRAMED_HEADERS,
  NO_STORE,
  PERMISSIONS_POLICY,
  ROBOTS_TAG,
  withCacheControl,
  withContentSecurityPolicy,
  withPermissionsPolicy,
  withRobotsTag,
} from "./security-headers.ts";

describe("withContentSecurityPolicy", () => {
  it("setzt frame-ancestors auf HTML-Seiten", async () => {
    const response = withContentSecurityPolicy(new Response("<!doctype html>", { headers: { "Content-Type": "text/html; charset=utf-8" } }), "/", "abc", false);
    expect(response.headers.get("content-security-policy")).toBe(FRAME_ANCESTORS);
    expect(await response.text()).toBe("<!doctype html>");
  });

  it.each([false, true])("setzt die vollständige Richtlinie mit der Nonce der Antwort (erzwingen: %s)", (erzwingen) => {
    const html = new Response("", { headers: { "Content-Type": "text/html" } });
    const antwort = withContentSecurityPolicy(html, "/", "testnonce", erzwingen);
    const header = erzwingen ? "content-security-policy" : "content-security-policy-report-only";
    expect(antwort.headers.get(header)?.split("; ")).toEqual(
      expect.arrayContaining([
        "default-src 'self'",
        "script-src 'self' 'nonce-testnonce'",
        "object-src 'none'",
        "base-uri 'self'",
        "form-action 'self'",
        FRAME_ANCESTORS,
      ]),
    );
    if (!erzwingen) expect(antwort.headers.get("content-security-policy")).toBe(FRAME_ANCESTORS);
    else expect(antwort.headers.has("content-security-policy-report-only")).toBe(false);
  });

  it.each([false, true])("verbietet für die OAuth-Zustimmung jede Einbettung samt voller App-CSP (RFC 9700, 4.16, erzwingen: %s)", (erzwingen) => {
    const erwartetePolicy = [
      "default-src 'self'",
      "script-src 'self' 'nonce-testnonce'",
      "object-src 'none'",
      "base-uri 'self'",
      "form-action 'self'",
      "frame-ancestors 'none'",
    ];
    for (const pathname of ["/oauth/autorisieren", "/OAuth/autorisieren", "/oauth/autorisieren/"]) {
      for (const extraHeaders of [{}, NEVER_FRAMED_HEADERS]) {
        const html = new Response("<!doctype html>", { headers: { "Content-Type": "text/html; charset=utf-8", ...extraHeaders } });
        const zustimmung = withContentSecurityPolicy(html, pathname, "testnonce", erzwingen);
        expect(zustimmung.headers.get("x-frame-options"), pathname).toBe("DENY");
        const header = erzwingen ? "content-security-policy" : "content-security-policy-report-only";
        expect(zustimmung.headers.get(header)?.split("; "), pathname).toEqual(expect.arrayContaining(erwartetePolicy));
        if (erzwingen) expect(zustimmung.headers.has("content-security-policy-report-only"), pathname).toBe(false);
        else expect(zustimmung.headers.get("content-security-policy"), pathname).toBe("frame-ancestors 'none'");
      }
    }
    const andere = withContentSecurityPolicy(
      new Response("<!doctype html>", { headers: { "Content-Type": "text/html; charset=utf-8" } }),
      "/oauth/autorisieren-nicht",
      "testnonce",
      erzwingen,
    );
    expect(andere.headers.get("content-security-policy")).not.toContain("frame-ancestors 'none'");
    expect(andere.headers.has("x-frame-options")).toBe(false);
  });

  it("bewahrt die eigene CSP einer HTML-Route auch in der Meldephase", () => {
    const eigene = new Response("", { headers: { "Content-Type": "text/html", "Content-Security-Policy": "default-src 'none'" } });
    expect(withContentSecurityPolicy(eigene, "/", "abc", false)).toBe(eigene);
  });

  it("lässt Dateien mit eigener CSP und andere Inhalte unverändert", () => {
    const pdf = fileResponse(new Uint8Array([1]), { mimeType: "application/pdf", filename: "beleg.pdf" }, false);
    expect(withContentSecurityPolicy(pdf, "/", "abc", true)).toBe(pdf);
    const json = new Response("{}", { headers: { "Content-Type": "application/json" } });
    expect(withContentSecurityPolicy(json, "/", "abc", true).headers.has("content-security-policy")).toBe(false);
  });
});

describe("withCacheControl", () => {
  it("verbietet geteilten Caches Seiten, Server-Funktionen und API-Antworten ohne eigenen Header", async () => {
    for (const contentType of ["text/html; charset=utf-8", "application/json", "application/x-tss-framed"]) {
      const response = withCacheControl(new Response("{}", { headers: { "Content-Type": contentType } }));
      expect(response.headers.get("cache-control"), contentType).toBe(NO_STORE);
      expect(await response.text()).toBe("{}");
    }
    const weiterleitung = withCacheControl(Response.redirect("http://localhost/login", 307));
    expect(weiterleitung.status).toBe(307);
    expect(weiterleitung.headers.get("cache-control")).toBe(NO_STORE);
  });

  it("lässt einen eigenen Cache-Control unverändert", () => {
    const pdf = fileResponse(new Uint8Array([1]), { mimeType: "application/pdf", filename: "beleg.pdf" }, false);
    expect(withCacheControl(pdf)).toBe(pdf);
    const kennzeichen = new Response("", { headers: { "Cache-Control": "private, max-age=31536000, immutable" } });
    expect(withCacheControl(kennzeichen).headers.get("cache-control")).toBe("private, max-age=31536000, immutable");
  });
});

describe("withPermissionsPolicy", () => {
  it("sperrt ungenutzte Browser-Funktionen auf HTML-Seiten, die Kamera nur für die eigene Seite", async () => {
    const response = withPermissionsPolicy(new Response("<!doctype html>", { headers: { "Content-Type": "text/html; charset=utf-8" } }));
    const policy = response.headers.get("permissions-policy");
    expect(policy).toBe(PERMISSIONS_POLICY);
    expect(policy).toContain("camera=(self)");
    expect(policy).toContain("microphone=()");
    expect(policy).toContain("geolocation=()");
    expect(await response.text()).toBe("<!doctype html>");
  });

  it("lässt Dateien, JSON und eine schon gesetzte Policy unverändert", () => {
    const pdf = fileResponse(new Uint8Array([1]), { mimeType: "application/pdf", filename: "beleg.pdf" }, false);
    expect(withPermissionsPolicy(pdf)).toBe(pdf);
    const json = new Response("{}", { headers: { "Content-Type": "application/json" } });
    expect(withPermissionsPolicy(json).headers.has("permissions-policy")).toBe(false);
    const eigene = new Response("<p>", { headers: { "Content-Type": "text/html", "Permissions-Policy": "camera=()" } });
    expect(withPermissionsPolicy(eigene)).toBe(eigene);
  });
});

describe("withRobotsTag", () => {
  it("setzt noindex, nofollow auf Seiten, JSON, Weiterleitungen und Dateien (#2559)", async () => {
    expect(ROBOTS_TAG).toBe("noindex, nofollow");
    const pdf = fileResponse(new Uint8Array([1]), { mimeType: "application/pdf", filename: "beleg.pdf" }, false);
    const antworten = {
      html: new Response("<!doctype html>", { headers: { "Content-Type": "text/html; charset=utf-8" } }),
      json: new Response("{}", { headers: { "Content-Type": "application/json" } }),
      weiterleitung: Response.redirect("http://localhost/login", 307),
      datei: pdf,
    };
    for (const [name, antwort] of Object.entries(antworten)) {
      const mit = withRobotsTag(antwort);
      expect(mit.headers.get("x-robots-tag"), name).toBe(ROBOTS_TAG);
      expect(mit.status, name).toBe(antwort.status);
    }
    // Die übrigen Köpfe der Datei bleiben, auch ihre eigene CSP
    const datei = withRobotsTag(pdf);
    expect(datei.headers.get("content-security-policy")).toBe(pdf.headers.get("content-security-policy"));
    expect(datei.headers.get("cache-control")).toBe(pdf.headers.get("cache-control"));
  });

  it("lässt den Inhalt unverändert und überschreibt einen Wert, den ein Proxy oder eine Route gesetzt hat", async () => {
    const mit = withRobotsTag(new Response("{}", { headers: { "Content-Type": "application/json", "X-Robots-Tag": "all" } }));
    expect(mit.headers.get("x-robots-tag")).toBe(ROBOTS_TAG);
    expect(await mit.text()).toBe("{}");
  });
});

// Die Vorschauen von Belegen, Rechnungen und Angeboten sind iframes auf derselben Origin; DENY verbietet auch diese Einbettung
describe("mitgelieferte Proxy-Konfiguration", () => {
  const root = new URL("../../../../", import.meta.url);
  it.each(["deploy/Caddyfile", "deploy/compose.yml", "deploy/instanzen/proxy.ts"])("%s setzt X-Robots-Tag wie die App (#2559)", (path) => {
    expect(readFileSync(new URL(path, root), "utf8")).toContain(`X-Robots-Tag "${ROBOTS_TAG}"`);
  });

  it.each(["deploy/Caddyfile", "deploy/compose.yml"])("%s erlaubt Einbettung von derselben Origin", (path) => {
    const text = readFileSync(new URL(path, root), "utf8");
    expect(text).not.toMatch(/X-Frame-Options\s+DENY/i);
    expect(text).toMatch(/X-Frame-Options\s+SAMEORIGIN/);
  });
});
