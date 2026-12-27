import { describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

// Die Server-Funktionen brauchen die Umgebung der App; geprüft werden hier nur die Zeilen der Tabelle
vi.mock("@tanstack/react-router", () => ({ Link: () => null, useNavigate: () => () => {}, useRouter: () => ({ invalidate: async () => {} }) }));
vi.mock("@tanstack/react-start", () => {
  const kette: unknown = new Proxy(() => kette, { get: () => kette, apply: () => kette });
  return { createServerFn: kette, createMiddleware: kette, useServerFn: () => async () => ({}) };
});

// Über die Server-Funktionen liest der Import die Umgebung; im Testteil der CI ohne Datenbank fehlt sie (wie crypto.review.test.ts)
const platzhalter = {
  DATABASE_URL: "postgres://unused@localhost/unused",
  BETTER_AUTH_SECRET: "x".repeat(32),
  BETTER_AUTH_URL: "http://localhost:3000",
  HABEN_ENCRYPTION_KEY: Buffer.alloc(32, 1).toString("base64"),
};
for (const [name, wert] of Object.entries(platzhalter)) process.env[name] ??= wert;
const { zeilenDerGruppe, VerbindungsGruppe } = await import("./-verbindungen-zeilen.tsx");
const { zeilenMenue } = await import("./-verbindungen-menue.ts");
type Seite = Parameters<typeof zeilenDerGruppe>[0];

/** Eine Zustimmung bei Enable Banking ohne Konto in Haben, so wie listConnections sie liefert */
const zustimmung = (status: string, accounts: { bankAccountId: string }[] = []) => ({
  id: "eb-1",
  aspspName: "Testbank",
  psuType: "business",
  status,
  validUntil: "2026-01-01T00:00:00.000Z",
  accounts,
  lastSyncAt: null,
  lastError: null,
  createdAt: "2025-10-01T00:00:00.000Z",
  kontenwahl: false,
  renewSoon: false,
});
const seite = (status: string, stillgelegt: string[] = []) =>
  ({
    accounts: [],
    closedAccounts: stillgelegt.map((id) => ({ id })),
    sync: {
      configured: true,
      callbackUrl: "",
      connections: [
        zustimmung(
          status,
          stillgelegt.map((bankAccountId) => ({ bankAccountId })),
        ),
      ],
      konflikte: [],
      stichtage: {},
    },
    fints: { configured: true, connections: [] },
    zahlungsdienstleister: { verbindungen: [], anbieter: [] },
    karten: { karten: [] },
    quellen: [],
    gebundeneKonten: [],
    amazon: { configured: false },
  }) as unknown as Seite;

describe("Verbindungen: Zustimmung ohne Konto in Haben (#2168)", () => {
  it("eine offene Wahl steht auf „Wahl offen“", () => {
    expect(zeilenDerGruppe(seite("wahl"), "banken")[0]?.status?.text).toBe("Wahl offen");
  });

  it("nach Ablauf der Zustimmung steht sie auf „Abgelaufen“, nicht auf „Aktiv“", () => {
    // listConnections liefert eine abgelaufene offene Wahl mit status „abgelaufen“
    expect(zeilenDerGruppe(seite("abgelaufen"), "banken")[0]?.status?.text).toBe("Abgelaufen");
  });
});

describe("Verbindungen: Zustimmung für ein stillgelegtes Konto (#2899)", () => {
  it("bleibt zum Trennen stehen, meldet aber weder „Abgelaufen“ noch einen Fehler", () => {
    const [zeile] = zeilenDerGruppe(seite("abgelaufen", ["konto-alt"]), "banken");
    expect(zeile).toMatchObject({ kontoId: null, kennung: "Abruf · Konto stillgelegt", status: null, fehler: null, zugang: { verbindungId: "eb-1" } });
  });
});

describe("Verbindungen: Konto bei einem Zahlungsdienstleister als Privatkonto (#2864)", () => {
  it.each([
    ["zahlungsdienstleister", "PayPal · Datei"],
    ["privat", "PayPal · Datei · Privatkonto"],
  ] as const)("Zweck %s: Unterzeile „%s“", (purpose, kennung) => {
    const karte = { id: "pp", name: "PayPal", gruppe: "zahlungsdienstleister", quelle: "", offen: 0, status: null, zugang: null, fehler: null };
    const data = {
      ...seite("aktiv"),
      accounts: [{ id: "pp", iban: null, provider: "paypal", purpose, openByDefault: false }],
      karten: { karten: [karte] },
    } as unknown as Seite;
    expect(zeilenDerGruppe(data, "zahlungsdienstleister").map((z) => z.kennung)).toEqual([kennung]);
  });
});

describe("Verbindungen mit Testdaten (#4175) und Status", () => {
  const stripe = { id: "v1", provider: "stripe", name: "Sandbox", lastError: null };
  const html = (data: Seite) =>
    renderToStaticMarkup(
      createElement(VerbindungsGruppe, {
        titel: "Zahlungsdienstleister",
        hinzufuegen: null,
        leer: "",
        data,
        zeilen: zeilenDerGruppe(data, "zahlungsdienstleister"),
        abruf: { abrufbar: () => ({ geht: true }), laeuft: () => false, zugangGesperrt: () => false } as unknown as Parameters<
          typeof VerbindungsGruppe
        >[0]["abruf"],
        menue: () => [],
        onName: () => {},
      }),
    );

  it.each([true, false])("am Konto und an einer Verbindung ohne Konto: %j", (testdaten) => {
    const karte = { id: "st", name: "Sandbox", gruppe: "zahlungsdienstleister", quelle: "", offen: 0, status: null, zugang: null, fehler: null, testdaten };
    const mitKonto = {
      ...seite("aktiv"),
      accounts: [{ id: "st", iban: null, provider: "stripe", purpose: "zahlungsdienstleister", openByDefault: false }],
      karten: { karten: [karte] },
    } as unknown as Seite;
    const ohneKonto = {
      ...seite("aktiv"),
      zahlungsdienstleister: { verbindungen: [{ ...stripe, bankAccountId: null, testdaten }], anbieter: [{ provider: "stripe", name: "Stripe" }] },
    } as unknown as Seite;
    for (const data of [mitKonto, ohneKonto]) {
      expect(html(data)).toContain("Sandbox");
      expect(html(data).includes("Testdaten")).toBe(testdaten);
    }
  });

  it("zeigt „Aktiv“ mit Zugang, bei einem Fehlschlag den Fehler und sonst das Detail", () => {
    const status = (teil: object) =>
      html({
        ...seite("aktiv"),
        accounts: [{ id: "st", iban: null, provider: "stripe", purpose: "zahlungsdienstleister", openByDefault: false }],
        karten: {
          karten: [
            {
              id: "st",
              name: "Shop",
              gruppe: "zahlungsdienstleister",
              quelle: "",
              offen: 0,
              zugang: { art: "psp", verbindungId: "v1" },
              status: null,
              fehler: null,
              ...teil,
            },
          ],
        },
      } as unknown as Seite);
    expect(status({})).toContain("Aktiv");
    expect(status({ zugang: null })).not.toContain("Aktiv");
    expect(status({ status: { text: "Fehlgeschlagen", tone: "danger", emphasis: "urgent", detail: null }, fehler: "Schlüssel gesperrt" })).toContain(
      "Schlüssel gesperrt",
    );
    expect(status({ status: { text: "Veraltet", tone: "warn", emphasis: "notice", detail: "13.11." } })).toContain("13.11.");
  });
});

describe("Verbindungen ohne Kontostand und Dateiimport", () => {
  it.each([null, { text: "Veraltet", tone: "warn", emphasis: "notice", detail: null }] as const)("zeigt auch bei Status %j keinen Importknopf", (status) => {
    const html = renderToStaticMarkup(
      createElement(VerbindungsGruppe, {
        titel: "Banken",
        hinzufuegen: null,
        leer: "",
        data: seite("aktiv"),
        zeilen: [{ key: "konto", name: "Testbank", kontoId: "konto", kennung: "Datei", abruf: "", offen: 0, status, zugang: null, fehler: null }],
        abruf: { abrufbar: () => ({ geht: true }), laeuft: () => false } as unknown as Parameters<typeof VerbindungsGruppe>[0]["abruf"],
        menue: () => [],
        onName: () => {},
      }),
    );
    expect(html).toContain("Testbank");
    expect(html).not.toContain("Saldo");
    expect(html).not.toContain("importieren");
  });
});

describe("Zeile einer FinTS-Bank, solange „Alle abrufen“ läuft (#3863)", () => {
  const verbindung = { id: "f-1", bankName: "Testbank" };
  const html = (kontoId: string | null, gesperrt: boolean, laeuft = false) =>
    renderToStaticMarkup(
      createElement(VerbindungsGruppe, {
        titel: "Banken",
        hinzufuegen: null,
        leer: "",
        data: seite("aktiv"),
        zeilen: [
          {
            key: "zeile",
            name: "Testbank Girokonto",
            kontoId,
            kennung: "FinTS",
            abruf: "",
            offen: 0,
            status: { text: "Fehlgeschlagen", tone: "danger", emphasis: "urgent", detail: null },
            zugang: { art: "fints", verbindungId: "f-1" },
            fehler: null,
          },
        ],
        abruf: {
          abrufbar: () => ({ geht: !gesperrt, grund: null }),
          laeuft: () => laeuft,
          zugangGesperrt: () => gesperrt,
          finde: () => ({ fints: verbindung }),
          fints: { grund: () => (gesperrt ? { id: "grund", text: "Erst „Alle abrufen“." } : null) },
        } as unknown as Parameters<typeof VerbindungsGruppe>[0]["abruf"],
        menue: () => [],
        onName: () => {},
      }),
    );
  /** Öffnender Tag des Knopfs mit diesem Text */
  const knopf = (seitenHtml: string, text: string) => new RegExp(`<button[^>]*>(?=${text}</button>)`).exec(seitenHtml)?.[0];

  it("Das Symbol zum Abrufen behält seinen Namen und sagt Screenreadern, dass der Abruf läuft", () => {
    const symbol = (laeuft: boolean) => /<button[^>]*aria-label="Testbank Girokonto jetzt abrufen"[^>]*>/.exec(html(null, false, laeuft))?.[0];
    expect(symbol(true)).toContain('aria-description="Rufe ab …"');
    expect(symbol(false)).toBeDefined();
    expect(symbol(false)).not.toContain("aria-description");
  });

  it.each([
    ["Testbank Girokonto", null],
    ["Testbank Girokonto", "konto"],
    ["Zugang ändern", null],
  ])("„%s“ ist gesperrt und zeigt auf den Grund (Konto %s)", (text, kontoId) => {
    const gesperrt = html(kontoId, true);
    expect(gesperrt).toContain('<span id="grund-zeile" class="verbindung-grund">Erst „Alle abrufen“.</span>');
    expect(knopf(gesperrt, text)).toMatch(/disabled="".*aria-describedby="grund-zeile"|aria-describedby="grund-zeile".*disabled=""/);
    const frei = knopf(html(kontoId, false), text);
    expect(frei).toBeDefined();
    expect(frei).not.toContain("disabled");
    expect(frei).not.toContain("aria-describedby");
  });
});

describe("Verbindungen: Unterzeile der Zahlungsdienstleister (#3940)", () => {
  const zeile = (provider: string, teil: { ohneDatei?: boolean; einrichten?: string | null; zugang?: object | null } = {}) =>
    zeilenDerGruppe(
      {
        ...seite("aktiv"),
        accounts: [{ id: "k", provider, iban: null }],
        karten: {
          karten: [
            { id: "k", name: "Konto", gruppe: "zahlungsdienstleister", quelle: "Noch kein Import", zugang: null, ohneDatei: false, einrichten: null, ...teil },
          ],
        },
      } as unknown as Seite,
      "zahlungsdienstleister",
    )[0]!;

  it.each([
    ["googleplay", "Google Play"],
    ["appstore", "App Store"],
  ])("%s ohne Zugang: nicht „Datei“, sondern der fehlende Abruf", (provider, name) => {
    expect(zeile(provider, { ohneDatei: true, einrichten: provider })).toMatchObject({ kennung: `${name} · Abruf nicht eingerichtet`, einrichten: provider });
  });

  it("SumUp nennt nur den Anbieter, PayPal weiter „Datei“", () => {
    expect(zeile("sumup", { ohneDatei: true }).kennung).toBe("SumUp");
    expect(zeile("paypal").kennung).toBe("PayPal · Datei");
  });
});

describe("Verbindungen: „⋯ › Abruf einrichten“ (#3940)", () => {
  const menue = (einrichten: string | null) => {
    const gerufen = vi.fn();
    const items = zeilenMenue(
      { key: "k", name: "Google Play", kontoId: "k", kennung: "", abruf: "", offen: 0, status: null, zugang: null, fehler: null, einrichten },
      { einrichten: gerufen, standard: null, ausschliessen: null, kannQuelle: false, istBank: false } as unknown as Parameters<typeof zeilenMenue>[1],
    );
    return { item: items.find((i) => i.key === "einrichten"), gerufen };
  };

  it("führt zum Abschnitt des Stores", () => {
    const { item, gerufen } = menue("googleplay");
    expect(item?.label).toBe("Abruf einrichten");
    item?.onSelect?.();
    expect(gerufen).toHaveBeenCalledWith("googleplay");
  });

  it("fehlt, wo es nichts einzurichten gibt", () => {
    expect(menue(null).item).toBeUndefined();
  });
});
