import { type ComponentProps, createElement, Fragment } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { FieldGroup } from "./FieldGroup.tsx";

/** Zwei Optionsfelder, jedes mit eigenem Namen, wie `label.checkbox` sie trägt */
const radios = createElement(
  Fragment,
  null,
  ...["Geschäftskonto", "Privatkonto"].map((name) =>
    createElement("label", { key: name, className: "checkbox" }, createElement("input", { type: "radio", name: "kontoart" }), name),
  ),
);

/** Rendert die Gruppe und liest die Verknüpfungen aus dem HTML; ein DOM braucht die Prüfung nicht */
function render(props: Omit<ComponentProps<typeof FieldGroup>, "label" | "children">) {
  const html = renderToStaticMarkup(createElement(() => FieldGroup({ label: "Kontoart", ...props, children: radios })));
  const attribute = (tag: string, name: string) => new RegExp(`<${tag}[^>]*\\s${name}="([^"]*)"`).exec(html)?.[1];
  return {
    html,
    describedBy: attribute("fieldset", "aria-describedby"),
    invalid: attribute("fieldset", "aria-invalid"),
    hintId: /id="([^"]*)" class="field-hint"/.exec(html)?.[1],
    errorId: /id="([^"]*)" class="field-error"/.exec(html)?.[1],
  };
}

describe("FieldGroup", () => {
  it("benennt die Gruppe über die legend, jede Eingabe behält ihren eigenen Namen", () => {
    const { html } = render({});
    expect(html).toMatch(/^<fieldset class="field"><legend id="[^"]+-label" class="field-label">Kontoart<\/legend>/);
    expect(html).not.toContain("<label for=");
    expect(html).not.toMatch(/<input[^>]*\sid=/);
    expect(html).toContain('<label class="checkbox"><input type="radio" name="kontoart"/>Geschäftskonto</label>');
  });

  it("setzt aria-describedby und aria-invalid am fieldset, an keiner Eingabe", () => {
    const { html, describedBy, invalid, hintId, errorId } = render({ describedBy: "gemeinsam", hint: "Wie bei der Bank", error: "Kontoart fehlt." });
    expect(describedBy).toBe(`gemeinsam ${hintId} ${errorId}`);
    expect(invalid).toBe("true");
    expect(html).not.toMatch(/<input[^>]*aria-(describedby|invalid)/);
  });

  it("setzt ohne Hinweis und Fehler weder aria-describedby noch aria-invalid", () => {
    const { describedBy, invalid, html } = render({ hint: "", error: "" });
    expect(describedBy).toBeUndefined();
    expect(invalid).toBeUndefined();
    expect(html).not.toContain("field-hint");
    expect(html).not.toContain("field-error");
  });

  it("zeigt wie Field den Fehler unter dem Inhalt, den Hinweis darunter", () => {
    const { html } = render({ hint: "Wie bei der Bank", error: "Kontoart fehlt." });
    expect(html).toMatch(/Privatkonto<\/label><span[^>]*class="field-error"[^>]*>Kontoart fehlt\.<\/span><span[^>]*class="field-hint"/);
  });

  it("meldet einen Fehler nur auf Wunsch als Alert", () => {
    expect(render({ error: "Fehlt" }).html).not.toContain('role="alert"');
    expect(render({ error: "Fehlt", announceError: true }).html).toContain('class="field-error" role="alert"');
  });

  it("nimmt mit id feste ids, auf die eine Eingabe darin zeigen kann", () => {
    const { html, hintId, errorId } = render({ id: "leistung", hint: "Leer gilt das Belegdatum.", error: "Ende vor Beginn." });
    expect(html).toContain('<legend id="leistung-label"');
    expect(hintId).toBe("leistung-hint");
    expect(errorId).toBe("leistung-error");
  });

  it("gibt className und style an das fieldset, hideLabel nimmt nur die legend aus dem Bild", () => {
    expect(render({ className: "optionsfelder", style: { gridColumn: "1 / -1" } }).html).toMatch(
      /^<fieldset class="field optionsfelder" style="grid-column:1 \/ -1;">/,
    );
    expect(render({ hideLabel: true }).html).toMatch(/<legend id="[^"]+-label" class="field-label visually-hidden">Kontoart<\/legend>/);
  });
});
