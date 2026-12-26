import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { QuoteReminderCard } from "./QuoteReminderCard.tsx";

vi.mock("../server/functions/company.ts", () => ({ saveQuoteReminderDays: vi.fn() }));
vi.mock("@tanstack/react-start", () => ({ useServerFn: (fn: unknown) => fn }));
vi.mock("@tanstack/react-router", () => ({ useRouter: () => ({ invalidate: vi.fn() }) }));

/* Der Hinweis auf ablaufende Angebote (#4052) ist einstellbar und mit 0 abschaltbar */
it("zeigt die eingestellten Tage in den Grenzen der Datenbank und sagt, wie man den Hinweis abschaltet", () => {
  const html = renderToStaticMarkup(createElement(QuoteReminderCard, { days: 14 }));
  const feld = html.match(/<input[^>]*>/)![0];
  for (const angabe of ['type="number"', 'min="0"', 'max="90"', 'value="14"', 'required=""']) expect(feld).toContain(angabe);
  expect(html).toContain("0 schaltet den Hinweis ab");
  expect(html).toContain("Haben sendet dabei nichts von selbst.");
});
