import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";

vi.mock("@tanstack/react-router", () => ({ Link: ({ children }: { children: string }) => createElement("a", null, children) }));
const { FormUnavailable } = await import("./SendMailUnavailable.tsx");

const html = (props: { error?: string; loading?: boolean; onCancel?: () => void }) =>
  renderToStaticMarkup(createElement(FormUnavailable, { loading: false, error: null, onCancel: undefined, ...props }));

/* „Nachfassen“ ersetzt beide Knöpfe durch das Formular (#4052); ohne „Abbrechen“ führte von hier kein Weg zurück */
it("bietet ohne Formular „Abbrechen“ an, wenn es sich schließen lässt", () => {
  const onCancel = () => {};
  expect(html({ onCancel })).toMatch(/fehlt noch der E-Mail-Zugang.*>Abbrechen<\/button>/);
  expect(html({ error: "Das Angebot ist schon angenommen.", loading: true, onCancel })).toMatch(/role="alert".*angenommen.*>Abbrechen<\/button>/);
  expect(html({})).not.toContain("<button");
  const laedt = html({ loading: true, onCancel });
  expect(laedt).toContain("Lädt …");
  expect(laedt).not.toContain("<button");
});
