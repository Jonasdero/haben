import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ContactPersonField, type ContactPersonOption } from "./ContactPersonField.tsx";
import { type FormState, RecurringDetails } from "./RecurringFormParts.tsx";

// Die Kundenauswahl braucht den Router; hier geht es nur um das Feld daneben
vi.mock("./ContactCombobox.tsx", () => ({ ContactCombobox: () => null }));

const person = { id: "p1", contactId: "k1", name: "Erika Muster", anrede: "", isDefault: false, deactivated: true };

describe("Ansprechpartner im Entwurf", () => {
  it("nennt eine gewählte, inzwischen deaktivierte Person auch im geschlossenen Feld so (#355, vorher im nativen select)", () => {
    const html = renderToStaticMarkup(
      createElement(ContactPersonField, { persons: [person], contactId: "k1", value: "p1", disabled: false, onChange: () => {} }),
    );
    expect(html).toContain("Erika Muster (deaktiviert)");
    expect(html).toContain("Steht im PDF unter dem Firmennamen");
  });

  it("trägt den Feldnamen der Serverprüfung, damit der Fokus nach einem Fehler dorthin springt (#3465)", () => {
    const html = renderToStaticMarkup(
      createElement(ContactPersonField, { persons: [person], contactId: "k1", value: "p1", disabled: false, onChange: () => {} }),
    );
    expect(html).toContain('name="contactPersonId"');
  });
});

describe("Ansprechpartner in der Vorlage einer wiederkehrenden Rechnung (#3465)", () => {
  const vorlagedaten = (persons: ContactPersonOption[], contactPersonId: string) =>
    renderToStaticMarkup(
      createElement(RecurringDetails, {
        v: { name: "Wartung", contactId: "k1", contactPersonId } as FormState,
        set: () => {},
        error: () => undefined,
        contacts: [],
        contactPersons: persons,
        contactHint: undefined,
        onChooseContact: () => {},
        onCreateContact: () => {},
      }),
    );

  it("steht nur da, wenn der gewählte Kunde Personen hat", () => {
    expect(vorlagedaten([{ ...person, contactId: "k2", deactivated: false }], "")).not.toContain("Ansprechpartner");
    const html = vorlagedaten([{ ...person, deactivated: false }], "p1");
    expect(html).toContain("Erika Muster");
    expect(html).toContain("Steht im PDF unter dem Firmennamen");
  });

  it("sagt bei einer deaktivierten Person, dass neue Rechnungen ohne sie entstehen", () => {
    const html = vorlagedaten([person], "p1");
    expect(html).toContain("Erika Muster (deaktiviert)");
    expect(html).toContain("Deaktiviert: Neue Rechnungen entstehen ohne Ansprechpartner.");
  });
});
