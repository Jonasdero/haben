import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { type ContactChoice, ContactCombobox, replaceContactChoice } from "./ContactCombobox.tsx";
import type { SavedContact } from "./ContactForm.tsx";

// Der Dialog lädt über Server Functions; geschlossen zeichnet er nichts
vi.mock("./EditContactDialog.tsx", () => ({ EditContactDialog: () => null }));

const contact: ContactChoice = {
  id: "k1",
  name: "Hetzner Online GmbH",
  ort: "Gunzenhausen",
  nummer: null,
  isCustomer: false,
  isSupplier: true,
  ustId: "DE812871812",
  lastUsed: null,
};

/** Die Eingaben des Kontaktformulars zu `kontakt`, wie `onSaved` sie meldet */
const contactInput: Omit<SavedContact, "id"> = {
  kundennummer: "",
  name: contact.name,
  strasse: "",
  plz: "",
  ort: contact.ort,
  land: "DE",
  email: "",
  ustId: contact.ustId,
  iban: "",
  leitwegId: "",
  defaultFormat: null,
  isCustomer: false,
  isSupplier: true,
};

const render = (props: Partial<Parameters<typeof ContactCombobox>[0]>) =>
  renderToStaticMarkup(
    createElement(ContactCombobox, {
      id: "x",
      "aria-describedby": undefined,
      "aria-invalid": undefined,
      rolle: "lieferant",
      contacts: [contact],
      contactId: "",
      onChoose: () => {},
      ...props,
    }),
  );

describe("ContactCombobox", () => {
  it("zeigt ohne freitext den gewählten Kontakt mit Ort", () => {
    expect(render({ contactId: "k1" })).toContain('value="Hetzner Online GmbH · Gunzenhausen"');
  });

  it("zeigt mit freitext den eingetragenen Namen, auch ohne Kontakt, in einem einzigen Feld", () => {
    const html = render({ freitext: { value: "Kiosk am Markt", onInput: () => {} } });
    expect(html).toContain('value="Kiosk am Markt"');
    expect(html.match(/<input /g)).toHaveLength(1);
    expect(html).toContain('role="combobox"');
  });

  it("zeigt mit freitext und Kontakt den Namen am Beleg, nicht den Kontakt mit Ort", () => {
    expect(render({ contactId: "k1", freitext: { value: "Hetzner Online GmbH", onInput: () => {} } })).toContain('value="Hetzner Online GmbH"');
  });

  it("zeigt mit gewähltem Kontakt den Stift „<Name> bearbeiten“ im Feld und reserviert seinen Platz", () => {
    const html = render({ contactId: "k1" });
    expect(html).toContain('aria-label="Hetzner Online GmbH bearbeiten"');
    expect(html).toContain('data-icon="pencil"');
    expect(html).toContain("--field-icons:1");
  });

  it("zeigt den Stift nicht ohne gewählten Kontakt und nicht im gesperrten Feld", () => {
    expect(render({})).not.toContain("bearbeiten");
    expect(render({ contactId: "k1", disabled: true })).not.toContain("bearbeiten");
  });

  it("stellt weitere Symbole vor den Stift", () => {
    const html = render({ contactId: "k1", icons: [createElement("button", { key: "x", type: "button", "aria-label": "Extra" })] });
    expect(html.indexOf('aria-label="Extra"')).toBeLessThan(html.indexOf('aria-label="Hetzner Online GmbH bearbeiten"'));
    expect(html).toContain("--field-icons:2");
  });

  it("übernimmt einen im Dialog geänderten Kontakt in eine Liste, die das Formular selbst hält (Fremdrechnung)", () => {
    const other: ContactChoice = { ...contact, id: "k2", name: "Strato AG", ort: "Berlin", nummer: "L-204" };
    const list = [{ ...contact, nummer: "L-201", lastUsed: "2026-11-01T00:00:00.000Z" }, other];
    const changed = replaceContactChoice(list, { ...contactInput, id: "k1", name: "Hetzner Online", ort: "Nürnberg", lieferantennummer: "L-9" }, "lieferant");
    expect(changed[0]).toEqual({ ...list[0], name: "Hetzner Online", ort: "Nürnberg", nummer: "L-9", land: "DE", plz: "" });
    expect(changed[1]).toBe(other);
  });
});
