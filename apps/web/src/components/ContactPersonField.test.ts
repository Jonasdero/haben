import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ContactPersonField } from "./ContactPersonField.tsx";

const person = { id: "p1", contactId: "k1", name: "Erika Muster", deactivated: true };

describe("Ansprechpartner im Entwurf", () => {
  it("nennt eine gewählte, inzwischen deaktivierte Person auch im geschlossenen Feld so (#355, vorher im nativen select)", () => {
    const html = renderToStaticMarkup(
      createElement(ContactPersonField, { persons: [person], contactId: "k1", value: "p1", disabled: false, onChange: () => {} }),
    );
    expect(html).toContain("Erika Muster (deaktiviert)");
  });
});
