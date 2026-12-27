/* Aus reinem Text wird der HTML-Teil einer Mail. Eigenes HTML gibt es nirgends: Alles, was jemand eingibt, wird maskiert. */

export const escapeHtml = (value: string) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Text in einfaches HTML: Absätze und Zeilenumbrüche, alles escaped */
export function textToHtml(text: string): string {
  return text
    .split(/\n{2,}/)
    .map((p) => `<p>${escapeHtml(p).replace(/\n/g, "<br>")}</p>`)
    .join("\n");
}
