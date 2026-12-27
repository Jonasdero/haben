import { describe, expect, it } from "vitest";
import { amTermin, amTerminWerte, RECURRING_FELDER, terminHinweis, terminKurz } from "./RecurringAbschnitte.tsx";

describe("Am Termin: eine Wahl für mode und sendByMail", () => {
  it("liest die Wahl aus der Vorlage, ein Entwurf geht nie per Mail", () => {
    expect(amTermin({ mode: "entwurf", sendByMail: false })).toBe("entwurf");
    expect(amTermin({ mode: "entwurf", sendByMail: true })).toBe("entwurf");
    expect(amTermin({ mode: "festschreiben", sendByMail: false })).toBe("festschreiben");
    expect(amTermin({ mode: "festschreiben", sendByMail: true })).toBe("mail");
  });

  it("setzt beide Werte der Vorlage, hin und zurück gleich", () => {
    expect(amTerminWerte("entwurf")).toEqual({ mode: "entwurf", sendByMail: false });
    expect(amTerminWerte("festschreiben")).toEqual({ mode: "festschreiben", sendByMail: false });
    expect(amTerminWerte("mail")).toEqual({ mode: "festschreiben", sendByMail: true });
    for (const wahl of ["entwurf", "festschreiben", "mail"] as const) expect(amTermin(amTerminWerte(wahl))).toBe(wahl);
  });

  it("nennt die Wahl im Kopf des Abschnitts, inaktiv dahinter", () => {
    expect(terminKurz({ mode: "festschreiben", sendByMail: true, active: true })).toBe("Festschreiben und per E-Mail senden");
    expect(terminKurz({ mode: "festschreiben", sendByMail: false, active: false })).toBe("Sofort festschreiben, inaktiv");
    expect(terminKurz({ mode: "entwurf", sendByMail: true, active: true })).toBe("Als Entwurf anlegen");
  });
});

describe("Hinweis unter „Neue Rechnung“", () => {
  const offen = { land: "AT", offen: true, ohneSchwelle: false };

  it("warnt ohne Antwort zum Privatkunden, wenn Haben die Rechnungen selbst festschreibt (#3656)", () => {
    expect(terminHinweis({ mode: "festschreiben", sendByMail: false }, offen)).toMatch(/„Steuer“.*ungeklärt/);
    expect(terminHinweis({ mode: "entwurf", sendByMail: false }, offen)).toBeUndefined();
    expect(terminHinweis({ mode: "festschreiben", sendByMail: false }, { ...offen, offen: false })).toBeUndefined();
  });

  it("nennt beim Versand die Vorlage der E-Mail, auch neben der Warnung", () => {
    expect(terminHinweis({ mode: "festschreiben", sendByMail: true }, null)).toBe("Die E-Mail nimmt die Vorlage aus Einstellungen › E-Mail-Versand.");
    expect(terminHinweis({ mode: "festschreiben", sendByMail: true }, offen)).toMatch(/E-Mail-Versand\. .*ungeklärt/);
  });
});

describe("RECURRING_FELDER: ein Fehler öffnet den Abschnitt seines Felds", () => {
  const abschnitt = (feld: string) => Object.entries(RECURRING_FELDER).find(([, muster]) => muster.test(feld))?.[0];

  it.each([
    ["term", "zahlung"],
    ["paymentTermDays", "zahlung"],
    ["paymentMethod", "zahlung"],
    ["tax", "steuer"],
    ["taxDetails", "steuer"],
    ["exemption", "steuer"],
    ["propertyRetention", "steuer"],
    ["format", "format"],
    ["mode", "termin"],
    ["sendByMail", "termin"],
    ["active", "termin"],
  ])("%s liegt in %s", (feld, erwartet) => expect(abschnitt(feld)).toBe(erwartet));

  it("Felder in den offenen Karten öffnen keinen Abschnitt", () => {
    for (const feld of ["name", "contact", "nextDate", "endDate", "recurrence", "servicePeriod", "pos-1-bezeichnung"])
      expect(abschnitt(feld), feld).toBeUndefined();
  });
});
