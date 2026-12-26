import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

/*
 * Seite des festgeschriebenen Angebots: Zeile und Summe der Abschläge nennen, was nach den Korrekturen übrig ist (#3861);
 * Kopf und Zahlungsplan bieten die Schlussrechnung unter derselben Bedingung an (#4047)
 */

const leer = vi.hoisted(() => () => null);
/** Ausgeblendete Bereiche */
const ausgeblendet = vi.hoisted(() => new Set<string>());
vi.mock("@tanstack/react-router", () => ({
  useRouter: () => ({}),
  useNavigate: () => () => {},
  Link: ({ children }: { children: string }) => createElement("a", null, children),
}));
vi.mock("@tanstack/react-start", async (original) => ({ ...(await original<object>()), useServerFn: () => () => {} }));
vi.mock("../../../server/functions/quotes.ts", () => ({ copyQuoteFn: leer, decideQuote: leer, invoiceFromQuote: leer, reviseQuoteFn: leer }));
vi.mock("../../../lib/use-action.ts", () => ({ useAction: () => ({ busy: false, notice: null, run: () => {} }) }));
vi.mock("../../../lib/use-bereich.ts", () => ({ useBereichAktiv: (bereich: string) => !ausgeblendet.has(bereich) }));
vi.mock("./-angebot-kopf.tsx", () => ({ QuoteHead: leer }));
vi.mock("./-auftragsbestaetigungen.tsx", () => ({ OrderConfirmationsCard: leer }));
vi.mock("../../../components/InvoiceAttachments.tsx", () => ({ InvoiceAttachments: leer }));
vi.mock("../../../components/SendMail.tsx", () => ({ SendMailForm: leer }));
vi.mock("../../../components/PdfVorschau.tsx", () => ({ PdfVorschau: leer }));
vi.mock("../../../components/QuoteStatus.tsx", () => ({ QuoteStatus: leer, BillingStatus: leer }));

const { FinalQuote } = await import("./-finales-angebot.tsx");

const abschlag = { variant: "abschlag", status: "final", cancelled: false, issueDate: "2026-09-01", gross: 119_000, rest: 119_000 };
const angebot = {
  id: "q1",
  number: "AN-2026-001",
  issueDate: "2026-08-01",
  validUntil: "2026-12-31",
  currency: "EUR",
  net: 300_000,
  tax: 57_000,
  gross: 357_000,
  decision: "angenommen",
  taxTreatment: "regulaer",
  paymentPlan: [],
  buyer: { name: "Muster GmbH" },
};

/** Seite des festgeschriebenen Angebots als HTML, mit normalen Leerzeichen in den Beträgen */
function seite(felder: Record<string, unknown>) {
  const data = {
    quote: angebot,
    billing: [],
    invoice: null,
    lines: [],
    choices: [],
    plan: null,
    orderConfirmations: [],
    deliveryNotes: [],
    attachments: [],
    mails: [],
    listStatus: "angenommen",
    canRemind: false,
    confirmationInvoice: null,
    ...felder,
  };
  return renderToStaticMarkup(createElement(FinalQuote, { data } as unknown as Parameters<typeof FinalQuote>[0])).replace(/[\u00a0\u202f]/g, " ");
}

it("nennt und summiert die Abschläge nach ihren Korrekturen", () => {
  // 1.190,00 − 238,00 = 952,00 € und ein unberichtigter Abschlag über 1.190,00 €; Entwurf und Storno zählen nicht
  const billing = [
    { ...abschlag, id: "a1", number: "2026-001", rest: 95_200 },
    { ...abschlag, id: "a2", number: "2026-002" },
    { ...abschlag, id: "a3", number: null, status: "draft", rest: 0 },
    { ...abschlag, id: "a4", number: "2026-004", cancelled: true, rest: 95_200 },
  ];
  const html = seite({ billing });
  expect(html).toContain("Abgerechnet in Abschlägen: 2.142,00 € von 3.570,00 €");
  // Nur an der berichtigten Zeile, sonst passte ihr Betrag ohne Erklärung nicht zur Summe
  const text = html.replace(/<[^>]*>/g, "");
  expect(text).toContain("1.190,00 € · nach Korrektur 952,00 €");
  expect(text.match(/nach Korrektur/g)).toHaveLength(1);
});

describe("Schlussrechnung in Kopf und Zahlungsplan (#4047)", () => {
  const zeile = { net: 100_000, gross: 119_000, status: "offen", invoice: null };
  const plan = {
    rows: [
      { ...zeile, index: 0, label: "Anzahlung", share: { kind: "prozent", value: 4000 } },
      { ...zeile, index: 1, label: "Schlussrechnung", share: { kind: "rest" } },
    ],
    progress: { billed: 0, total: 357_000, open: 357_000, percent: 0 },
    problem: null,
  };
  /** Text der Karte mit dieser Überschrift, dazu die Beschriftung ihrer Knöpfe */
  const karte = (html: string, id: string) => {
    const section = html.match(new RegExp(`<section[^>]*aria-labelledby="${id}".*?</section>`))![0];
    return { text: section.replace(/<[^>]*>/g, " "), knoepfe: [...section.matchAll(/<button[^>]*>(.*?)<\/button>/g)].map((m) => m[1]) };
  };
  const beide = (felder: Record<string, unknown>) => {
    const html = seite({ plan, ...felder });
    return { kopf: karte(html, "answer-heading"), zahlungsplan: karte(html, "plan-heading") };
  };
  const HINWEIS = "nach einem festgeschriebenen Abschlag";

  it("bietet sie mit einem festgeschriebenen Abschlag an beiden Stellen an", () => {
    const { kopf, zahlungsplan } = beide({ billing: [{ ...abschlag, id: "a1", number: "2026-001" }] });
    expect(kopf.knoepfe).toContain("Schlussrechnung erstellen");
    expect(zahlungsplan.knoepfe).toContain("Schlussrechnung erstellen");
    expect(zahlungsplan.text).not.toContain(HINWEIS);
  });

  it.each([
    ["ohne Abschlag", []],
    ["mit einem Abschlag im Entwurf", [{ ...abschlag, id: "a1", number: null, status: "draft", rest: 0 }]],
    ["nach dem Storno des einzigen Abschlags", [{ ...abschlag, id: "a1", number: "2026-001", cancelled: true }]],
    ["nach der Korrektur des einzigen Abschlags auf null", [{ ...abschlag, id: "a1", number: "2026-001", rest: 0 }]],
  ])("bietet sie %s nirgends an und nennt im Zahlungsplan den Grund", (_fall, billing) => {
    const { kopf, zahlungsplan } = beide({ billing });
    expect(kopf.knoepfe).not.toContain("Schlussrechnung erstellen");
    expect(zahlungsplan.knoepfe).toEqual(["Abschlagsrechnung erstellen"]);
    expect(zahlungsplan.text).toContain(HINWEIS);
  });

  it.each([
    ["das Angebot abgelehnt ist", { quote: { ...angebot, decision: "abgelehnt" } }],
    ["es schon eine Rechnung gibt", { invoice: { id: "r1", number: "2026-009", status: "final" } }],
    ["eine neue Revision gilt", { quote: { ...angebot, replacedBy: "AN-2026-001 Rev. 2" } }],
  ])("zeigt an keiner der beiden Stellen einen Knopf für Rechnungen, wenn %s", (_fall, felder) => {
    const { kopf, zahlungsplan } = beide({ billing: [{ ...abschlag, id: "a1", number: "2026-001" }], ...felder });
    expect(kopf.knoepfe.filter((k) => k?.includes("echnung erstellen"))).toEqual([]);
    expect(zahlungsplan.knoepfe).toEqual([]);
  });

  it("bietet ohne den Bereich Rechnungen schreiben an keiner der beiden Stellen eine Rechnung an", () => {
    ausgeblendet.add("rechnungserstellung");
    try {
      const { kopf, zahlungsplan } = beide({ billing: [{ ...abschlag, id: "a1", number: "2026-001" }] });
      expect(kopf.knoepfe).toEqual(["Antwort zurücknehmen"]);
      expect(zahlungsplan.knoepfe).toEqual([]);
    } finally {
      ausgeblendet.clear();
    }
  });

  it("zeigt im Zahlungsplan wie im Kopf keine Knöpfe, wenn die Auftragsbestätigung abgerechnet wird (#2828)", () => {
    const { kopf, zahlungsplan } = beide({ confirmationInvoice: "Abgerechnet wird die Auftragsbestätigung AB-2026-001." });
    expect(kopf.knoepfe).toEqual(["Antwort zurücknehmen"]);
    expect(zahlungsplan.knoepfe).toEqual([]);
    expect(zahlungsplan.text).not.toContain(HINWEIS);
  });
});

/* Nachfassen (#4052): Ob es geht, sagt der Server (canRemind); der Verlauf unterscheidet es vom Versand des Angebots */
it("zeigt „Nachfassen“ nur, solange es geht, und nennt nachgefasste Mails im Verlauf", () => {
  const mail = {
    id: "m1",
    kind: "angebot",
    recipient: "einkauf@nordwerk.example",
    subject: "Angebot",
    ok: true,
    error: null,
    attachments: [],
    createdAt: "2026-10-01",
  };
  const offen = { quote: { ...angebot, decision: null }, listStatus: "offen", canRemind: true, mails: [mail] };
  expect(seite(offen)).toMatch(/<button[^>]*>Erneut senden<\/button><button[^>]*>Nachfassen<\/button>/);
  expect(seite(offen)).not.toContain("Nachgefasst");
  expect(seite({ ...offen, canRemind: false })).not.toContain("Nachfassen");
  expect(seite({ ...offen, mails: [{ ...mail, id: "m2", kind: "nachfassen" }, mail] })).toMatch(/Nachgefasst.*Gesendet/s);
  expect(seite({ ...offen, mails: [{ ...mail, kind: "nachfassen", ok: false, error: "Postfach voll" }] })).toMatch(/Postfach voll.*Fehlgeschlagen/s);
});
