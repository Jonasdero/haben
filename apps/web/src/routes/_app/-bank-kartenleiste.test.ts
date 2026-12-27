import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { Kontokarte } from "../../lib/kontenkarten.ts";

const { adresse } = vi.hoisted(() => ({ adresse: { konto: undefined as string | undefined } }));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children, search, ...props }: { children: ReactNode; search: { konto: string }; "aria-current"?: "page" }) =>
    createElement("a", { href: `/bank?konto=${search.konto}`, "aria-current": props["aria-current"] }, children),
  useRouterState: () => adresse.konto,
}));
vi.mock("../../components/AmazonAbruf.tsx", () => ({ amazonMenuePunkt: () => ({ key: "amazon", label: "Amazon Datenabruf" }) }));
import type { KontoAbruf } from "./-bank-abruf.tsx";
import { KontenKacheln, KontoAktionen, kartenAktionen } from "./-bank-kartenleiste.tsx";

const karte = (k: Partial<Kontokarte> = {}): Kontokarte => ({
  id: "giro",
  name: "Girokonto",
  gruppe: "banken",
  saldo: 1_234_56,
  saldoSeit: null,
  offen: 3,
  quelle: "FinTS · heute 06:00",
  aktualisiert: "06:00",
  vorbehalt: null,
  status: null,
  zugang: null,
  fehler: null,
  ohneDatei: false,
  einrichten: null,
  externeQuelle: false,
  testdaten: false,
  ...k,
});
const abruf = (a: Partial<KontoAbruf> = {}) =>
  ({
    alleGesperrt: false,
    alleGrund: null,
    zugangGesperrt: () => false,
    abrufbar: () => ({ geht: true, grund: null }),
    laeuft: () => false,
    abrufen: vi.fn(),
    alleAbrufen: vi.fn(),
    ...a,
  }) as unknown as KontoAbruf;

const kacheln = (karten: Kontokarte[], alle = { konten: karten.length, saldo: null as number | null, offen: 0, mitStatus: 0 }) =>
  renderToStaticMarkup(createElement(KontenKacheln, { data: { karten: { karten, alle }, accountId: karten[0]!.id, allAccounts: false }, filter: "offen" }));
const text = (html: string) => html.replace(/<[^>]+>/g, "|").replace(/\|+/g, "|");

describe("Kacheln der Konten", () => {
  it("nennen Name, Zeit, Saldo und offene Umsätze", () => {
    expect(text(kacheln([karte()]))).toBe("|Girokonto|aktualisiert |06:00|1.234,56\u00a0€|3 offen|");
  });

  it("zeigen statt der Zeit den Status und ohne Saldo Weg und Zeit; null offene fehlen", () => {
    const status = { text: "Veraltet", tone: "warn", emphasis: "notice", detail: "13.11." } as unknown as Kontokarte["status"];
    const html = text(kacheln([karte({ status, offen: 0 }), karte({ id: "b", saldo: null, offen: 0 })]));
    expect(html).toContain("|Veraltet|");
    expect(html).toContain("13.11.");
    expect(html).toContain("|FinTS · heute 06:00|");
    expect(html).not.toContain("offen");
  });

  it("nennen statt der Zeit, was den Saldo einschränkt", () => {
    expect(text(kacheln([karte({ vorbehalt: "Summe seit 02.12." })]))).toBe("|Girokonto|Summe seit 02.12.|1.234,56\u00a0€|3 offen|");
  });

  it("kennzeichnen ein Konto mit Testdaten neben dem Namen, auch mit Status (#4175)", () => {
    const status = { text: "Fehlgeschlagen", tone: "danger", emphasis: "urgent", detail: null } as unknown as Kontokarte["status"];
    expect(text(kacheln([karte({ testdaten: true })]))).toBe("|Girokonto|Testdaten|aktualisiert |06:00|1.234,56\u00a0€|3 offen|");
    expect(text(kacheln([karte({ testdaten: true, status })]))).toContain("|Girokonto|Testdaten|Fehlgeschlagen|");
    expect(kacheln([karte()])).not.toContain("Testdaten");
  });

  it("stellen ab zwei Konten „Alle Konten“ voran und markieren genau das Konto der Adresse", () => {
    adresse.konto = "b";
    const html = kacheln([karte(), karte({ id: "b", name: "Sparkonto" })], { konten: 2, saldo: 100_00, offen: 5, mitStatus: 1 });
    adresse.konto = undefined;
    expect(html.match(/<a [^>]*>/g)).toEqual(['<a href="/bank?konto=alle">', '<a href="/bank?konto=giro">', '<a href="/bank?konto=b" aria-current="page">']);
    expect(text(html)).toContain("|Alle Konten|");
    expect(text(html)).toContain("1 Konto");
    expect(kacheln([karte()])).not.toContain("Alle Konten");
  });
});

describe("Aktionen des gewählten Kontos im Seitenkopf", () => {
  const punkte = (k: Kontokarte | "alle", a: KontoAbruf, hatVerbindungen: boolean, dateiAlle: (() => void) | null = null) =>
    kartenAktionen(k, {
      abruf: a,
      dateiFuer: () => {},
      dateiAlle,
      nameUndZweck: () => {},
      vonHand: { konten: new Set(["giro"]), eintragen: () => {} },
      zuAuszuegen: () => {},
      zuVerbindungen: () => {},
      zuStore: () => {},
      hatVerbindungen,
      amazon: null,
    });
  const kopf = (k: Kontokarte | null, a = abruf(), hatVerbindungen = true) =>
    renderToStaticMarkup(createElement(KontoAktionen, { karte: k, abruf: a, punkte: punkte(k ?? "alle", a, hatVerbindungen) }));

  it("mit Verbindung: Abruf als Knopf, Weg und Stand daneben, der Rest im Menü", () => {
    const html = kopf(karte({ zugang: { art: "fints", verbindungId: "v" } }));
    expect(html).toContain("FinTS · heute 06:00");
    expect(html).toContain("Jetzt abrufen");
    expect(html).toContain('aria-label="Aktionen für Girokonto"');
  });

  it("„Alle Konten“: „Datei importieren …“ im Menü nach „Alle abrufen“, ohne Verbindung als Knopf (#3755)", () => {
    const wahl = () => {};
    expect(punkte("alle", abruf(), true, wahl).map((p) => p.label)).toEqual(["Alle abrufen", "Datei importieren …", "Alle Verbindungen"]);
    const html = renderToStaticMarkup(createElement(KontoAktionen, { karte: null, abruf: abruf(), punkte: punkte("alle", abruf(), false, wahl) }));
    expect(html).toContain('id="bank-datei-import"');
    expect(html).toContain("Datei importieren …");
    expect(punkte("alle", abruf(), false).map((p) => p.label)).toEqual(["Alle Verbindungen"]);
  });

  it("ohne Verbindung: „Datei importieren“ mit dem Anker der Schnellsuche", () => {
    const html = kopf(karte());
    expect(html).toContain('id="bank-datei-import"');
    expect(html).toContain("Datei importieren");
  });

  it.each(["googleplay", "appstore"])("%s ohne Zugang: „Abruf einrichten“ statt „Datei importieren“ (#3940)", (einrichten) => {
    const k = karte({ ohneDatei: true, einrichten });
    expect(punkte(k, abruf(), false).map((p) => p.label)).toEqual([
      "Abruf einrichten",
      "Umsatz eintragen …",
      "Kontoauszüge",
      "Name und Zweck …",
      "Alle Verbindungen",
    ]);
    const html = kopf(k);
    expect(html).toContain("Abruf einrichten");
    expect(html).not.toContain("Datei importieren");
    expect(html).not.toContain('id="bank-datei-import"');
  });

  it("Store mit Zugang: „Verbindung bearbeiten“ als Knopf, einmal, ohne Datei (#3940)", () => {
    const k = karte({ ohneDatei: true, zugang: { art: "store", verbindungId: "appstore" } });
    expect(punkte(k, abruf(), false).map((p) => p.label)).toEqual([
      "Verbindung bearbeiten",
      "Umsatz eintragen …",
      "Kontoauszüge",
      "Name und Zweck …",
      "Alle Verbindungen",
    ]);
  });

  it("SumUp: „Umsatz eintragen …“ als Knopf statt „Datei importieren“ (#3940)", () => {
    const html = kopf(karte({ ohneDatei: true }));
    expect(html).toContain("Umsatz eintragen …");
    expect(html).not.toContain("Datei importieren");
  });

  it("ohne Datei und ohne Eintragen von Hand: kein Knopf, nur das Menü (#3940)", () => {
    // Stillgelegtes Konto, das von Hand nichts mehr annimmt
    expect(kopf(karte({ id: "zu", ohneDatei: true })).match(/<button/g)).toHaveLength(1);
  });

  it("gesperrter Abruf nennt seinen Grund am Knopf", () => {
    const gesperrt = abruf({ abrufbar: () => ({ geht: false, grund: { id: "grund", text: "Erst morgen wieder." } }) } as unknown as Partial<KontoAbruf>);
    const html = kopf(karte({ zugang: { art: "enablebanking", verbindungId: "v" } }), gesperrt);
    expect(html).toContain('<span id="grund">Erst morgen wieder.</span>');
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*aria-describedby="grund"/);
  });

  it("gesperrtes „Alle abrufen“ nennt seinen Grund am Knopf (#3863)", () => {
    const html = kopf(null, abruf({ alleGesperrt: true, alleGrund: { id: "alle", text: "Erst das Formular." } }));
    expect(html).toContain('<span id="alle">Erst das Formular.</span>');
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*aria-describedby="alle"[^>]*>.*?Alle abrufen/);
  });

  it("„Verbindung bearbeiten“ ist gesperrt wie „Jetzt abrufen“ und zeigt auf denselben Grund (#3863)", () => {
    const zugang = { art: "fints", verbindungId: "v" } as const;
    const punkt = (a: KontoAbruf) => punkte(karte({ zugang }), a, true).find((p) => p.label === "Verbindung bearbeiten");
    const gesperrt = { zugangGesperrt: () => true, abrufbar: () => ({ geht: false, grund: { id: "grund", text: "„Alle abrufen“ läuft." } }) };
    expect(punkt(abruf(gesperrt))).toMatchObject({ disabled: true, beschreibung: "grund" });
    expect(punkt(abruf())).toMatchObject({ disabled: false, beschreibung: undefined });
  });

  it("alle Konten ohne Verbindung: nur das Menü", () => {
    const html = kopf(null, abruf(), false);
    expect(html.match(/<button/g)).toHaveLength(1);
    expect(html).toContain('aria-label="Aktionen für alle Konten"');
  });
});
