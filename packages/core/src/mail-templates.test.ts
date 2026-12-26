import { describe, expect, it } from "vitest";
import {
  DEFAULT_MAIL_TEMPLATES,
  MAIL_PLACEHOLDERS,
  invoiceTemplateKind,
  mailTemplateChoices,
  mailTemplateFallback,
  mailTemplateMapSchema,
  namedMailTemplateProblem,
  resolveMailTemplate,
} from "./mail-templates.ts";

describe("resolveMailTemplate", () => {
  it("eigene Vorlage der Art, sonst die allgemeine derselben Sprache, sonst der Standardtext; Betreff und Text einzeln", () => {
    const templates = {
      "rechnung:de": { subject: "R {nummer}", body: "Allgemein" },
      "schluss:de": { subject: "S {nummer}", body: "" },
      "rechnung:en": { subject: "", body: "General" },
    };
    expect(resolveMailTemplate(templates, "schluss", "de")).toEqual({ subject: "S {nummer}", body: "Allgemein" });
    expect(resolveMailTemplate(templates, "storno", "de")).toEqual({ subject: "R {nummer}", body: "Allgemein" });
    // Die deutsche Vorlage gilt nicht für Englisch
    expect(resolveMailTemplate(templates, "storno", "en")).toEqual({ subject: DEFAULT_MAIL_TEMPLATES.rechnung.en!.subject, body: "General" });
    expect(resolveMailTemplate({}, "angebot", "en")).toEqual(DEFAULT_MAIL_TEMPLATES.angebot.en);
    // Nur Leerzeichen zählt als leer
    expect(resolveMailTemplate({ "angebot:de": { subject: "  ", body: "" } }, "angebot", "de")).toEqual(DEFAULT_MAIL_TEMPLATES.angebot.de);
  });

  it("Mahnungen nur auf Deutsch: Stufe, dann allgemeine Mahnung", () => {
    const templates = { "mahnung:de": { subject: "{stufe}", body: "Text" } };
    expect(resolveMailTemplate(templates, "mahnung-2", "en")).toEqual({ subject: "{stufe}", body: "Text" });
    expect(resolveMailTemplate(null, "mahnung-1", "de")).toEqual(DEFAULT_MAIL_TEMPLATES.mahnung.de);
  });

  it("Vorlagen des Markenprofils zuerst (#245): Marke mit Art und allgemein, dann die Firma mit Art und allgemein, dann der Standardtext", () => {
    const firma = {
      "rechnung:de": { subject: "Firma {nummer}", body: "Firma allgemein" },
      "abschlag:de": { subject: "Firma Abschlag", body: "Firma Abschlag" },
    };
    const marke = { "rechnung:de": { subject: "Studio {nummer}", body: "" }, "angebot:de": { subject: "", body: "Angebot vom Studio" } };
    // Die allgemeine Vorlage der Marke geht der genauen der Firma vor; Betreff und Text fallen einzeln zurück
    expect(resolveMailTemplate(firma, "abschlag", "de", marke)).toEqual({ subject: "Studio {nummer}", body: "Firma Abschlag" });
    expect(resolveMailTemplate(firma, "storno", "de", marke)).toEqual({ subject: "Studio {nummer}", body: "Firma allgemein" });
    expect(resolveMailTemplate(firma, "angebot", "de", marke)).toEqual({ subject: DEFAULT_MAIL_TEMPLATES.angebot.de!.subject, body: "Angebot vom Studio" });
    // Ohne eigene Vorlage gilt die der Firma, auch je Sprache
    expect(resolveMailTemplate(firma, "abschlag", "de", {})).toEqual(resolveMailTemplate(firma, "abschlag", "de"));
    expect(resolveMailTemplate(firma, "rechnung", "en", marke)).toEqual(DEFAULT_MAIL_TEMPLATES.rechnung.en);
    // Benannte Vorlagen gelten für alle Marken; ein leeres Feld nimmt die Vorgabe der Marke
    const named = [{ id: "w", name: "Wartung", kind: "rechnung" as const, language: "de" as const, subject: "", body: "Wartung" }];
    expect(mailTemplateChoices(firma, named, "rechnung", "de", marke)).toEqual([
      { id: null, name: "Standard", subject: "Studio {nummer}", body: "Firma allgemein" },
      { id: "w", name: "Wartung", subject: "Studio {nummer}", body: "Wartung" },
    ]);
  });

  it("Hinweis zum Rückfall einer Vorlage des Markenprofils (#245) nennt Marke oder Firma", () => {
    const firma = { "rechnung:de": { subject: "Firma", body: "" }, "abschlag:de": { subject: "Firma Abschlag", body: "" } };
    const marke = { "rechnung:de": { subject: "", body: "Studio" } };
    expect(mailTemplateFallback(firma, "abschlag", "de", "body", marke)).toEqual({ text: "Studio", source: { kind: "rechnung", marke: true } });
    expect(mailTemplateFallback(firma, "abschlag", "de", "subject", marke)).toEqual({ text: "Firma Abschlag", source: { kind: "abschlag" } });
    expect(mailTemplateFallback(firma, "schluss", "de", "subject", marke)).toEqual({ text: "Firma", source: { kind: "rechnung" } });
    expect(mailTemplateFallback(firma, "rechnung", "de", "body", marke).source).toBe("standard");
  });

  it("prüft gespeicherte Vorlagen: nur bekannte Schlüssel, leere fallen weg", () => {
    expect(mailTemplateMapSchema.parse({ "rechnung:de": { subject: " Betreff " }, "storno:de": { subject: " ", body: "" } })).toEqual({
      "rechnung:de": { subject: "Betreff", body: "" },
    });
    expect(mailTemplateMapSchema.safeParse({ "mahnung:en": { subject: "x", body: "" } }).success).toBe(false);
  });

  it("Hinweis zum Rückfall und Art einer Rechnung", () => {
    expect(mailTemplateFallback({ "rechnung:en": { subject: "Inv", body: "" } }, "abschlag", "en", "subject")).toEqual({
      text: "Inv",
      source: { kind: "rechnung" },
    });
    expect(mailTemplateFallback({ "rechnung:en": { subject: "Inv", body: "" } }, "abschlag", "en", "body").source).toBe("standard");
    expect(mailTemplateFallback({}, "rechnung", "de", "subject")).toEqual({ text: DEFAULT_MAIL_TEMPLATES.rechnung.de!.subject, source: "standard" });
    expect(invoiceTemplateKind({ kind: "rechnung", variant: null })).toBe("rechnung");
    expect(invoiceTemplateKind({ kind: "rechnung", variant: "schluss" })).toBe("schluss");
    expect(invoiceTemplateKind({ kind: "korrektur", variant: null })).toBe("korrektur");
  });
});

describe("Angebot nachfassen (#4052)", () => {
  it("eigene Vorlage auf Deutsch und Englisch, nennt Nummer und Ablauf", () => {
    for (const language of ["de", "en"] as const) {
      const vorlage = resolveMailTemplate({}, "nachfassen", language);
      expect(vorlage).toEqual(DEFAULT_MAIL_TEMPLATES.nachfassen[language]);
      expect(vorlage.subject).toContain("{nummer}");
      expect(vorlage.body).toContain("{gueltig}");
      expect(vorlage.body).not.toBe(resolveMailTemplate({}, "angebot", language).body);
    }
  });

  it("die eigene Vorlage zum Angebot gilt nicht beim Nachfassen und umgekehrt", () => {
    const eigene = { "angebot:de": { subject: "Neues Angebot", body: "Anbei." }, "nachfassen:de": { subject: "Kurze Frage", body: "" } };
    expect(resolveMailTemplate(eigene, "nachfassen", "de")).toEqual({ subject: "Kurze Frage", body: DEFAULT_MAIL_TEMPLATES.nachfassen.de!.body });
    expect(resolveMailTemplate(eigene, "angebot", "de")).toEqual({ subject: "Neues Angebot", body: "Anbei." });
    const benannt = [
      { id: "a", name: "Webdesign", kind: "angebot" as const, language: "de" as const, subject: "", body: "Webdesign" },
      { id: "n", name: "Stammkunde", kind: "nachfassen" as const, language: "de" as const, subject: "", body: "Kurz gefragt" },
    ];
    expect(mailTemplateChoices(eigene, benannt, "nachfassen", "de").map((c) => c.id)).toEqual([null, "n"]);
    expect(mailTemplateChoices(eigene, benannt, "angebot", "de").map((c) => c.id)).toEqual([null, "a"]);
  });

  it("lässt sich speichern und kennt dieselben Platzhalter wie das Angebot", () => {
    expect(mailTemplateMapSchema.safeParse({ "nachfassen:de": { subject: "x", body: "" }, "nachfassen:en": { subject: "x", body: "" } }).success).toBe(true);
    expect(Object.keys(MAIL_PLACEHOLDERS.nachfassen)).toEqual(Object.keys(MAIL_PLACEHOLDERS.angebot));
  });
});

describe("mailTemplateChoices (#2501)", () => {
  const templates = { "rechnung:de": { subject: "Rechnung {nummer}", body: "Guten Tag, anbei Rechnung {nummer}." } };
  const named = [
    { id: "w", name: "Wartung", kind: "rechnung" as const, language: "de" as const, subject: "", body: "Die Wartung umfasst {nummer}." },
    { id: "a", name: "Abnahme", kind: "abschlag" as const, language: "de" as const, subject: "Abschlag {nummer}", body: "Bitte zur Abnahme." },
    { id: "e", name: "Maintenance", kind: "rechnung" as const, language: "en" as const, subject: "Invoice", body: "Maintenance" },
    { id: "q", name: "Angebot Webdesign", kind: "angebot" as const, language: "de" as const, subject: "Angebot", body: "Webdesign" },
  ];

  it("zuerst die Vorgabe, dann die benannten der Art und ihrer allgemeinen Vorlage in der Sprache, nach Name", () => {
    expect(mailTemplateChoices(templates, named, "abschlag", "de")).toEqual([
      { id: null, name: "Standard", ...resolveMailTemplate(templates, "abschlag", "de") },
      { id: "a", name: "Abnahme", subject: "Abschlag {nummer}", body: "Bitte zur Abnahme." },
      // leerer Betreff: der der Vorgabe
      { id: "w", name: "Wartung", subject: "Rechnung {nummer}", body: "Die Wartung umfasst {nummer}." },
    ]);
  });

  it("eine Vorlage der spezielleren Art gilt nicht für die allgemeine, eine andere Sprache oder Gruppe nicht", () => {
    expect(mailTemplateChoices(templates, named, "rechnung", "de").map((c) => c.id)).toEqual([null, "w"]);
    expect(mailTemplateChoices(templates, named, "rechnung", "en").map((c) => c.id)).toEqual([null, "e"]);
    expect(mailTemplateChoices(templates, named, "angebot", "de").map((c) => c.id)).toEqual([null, "q"]);
  });

  it("ohne benannte Vorlagen nur die Vorgabe", () => {
    expect(mailTemplateChoices(templates, undefined, "storno", "de")).toEqual([
      { id: null, name: "Standard", ...resolveMailTemplate(templates, "storno", "de") },
    ]);
  });

  it("Mahnungen gibt es nur auf Deutsch, auch für benannte Vorlagen", () => {
    const mahnung = [{ id: "m", name: "Freundlich", kind: "mahnung" as const, language: "de" as const, subject: "", body: "Kurz erinnert" }];
    expect(mailTemplateChoices({}, mahnung, "mahnung-1", "en").map((c) => c.id)).toEqual([null, "m"]);
  });
});

describe("namedMailTemplateProblem (#2501)", () => {
  const t = (id: string, name: string, kind: "rechnung" | "abschlag" | "angebot" = "rechnung", language: "de" | "en" = "de") => ({
    id,
    name,
    kind,
    language,
    subject: "",
    body: "",
  });
  it("verlangt einen Namen, nicht „Standard“, und je Gruppe und Sprache jeden Namen einmal", () => {
    expect(namedMailTemplateProblem(t("a", " "), [])).toMatch(/Namen/);
    expect(namedMailTemplateProblem(t("a", "standard"), [])).toMatch(/Standard/);
    expect(namedMailTemplateProblem(t("a", "Wartung", "abschlag"), [t("b", "wartung")])).toMatch(/schon/);
    expect(namedMailTemplateProblem(t("a", "Wartung", "angebot"), [t("b", "Wartung")])).toBeNull();
    expect(namedMailTemplateProblem(t("a", "Wartung", "rechnung", "en"), [t("b", "Wartung")])).toBeNull();
    expect(namedMailTemplateProblem(t("a", "Wartung"), [t("a", "Wartung")])).toBeNull();
  });
});
