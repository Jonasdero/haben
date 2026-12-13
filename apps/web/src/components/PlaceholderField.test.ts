import { describe, expect, it } from "vitest";
import { insertPlaceholder } from "../lib/placeholders.ts";
import { asCombobox, type PlaceholderControlProps, replaceInField } from "./PlaceholderField.tsx";

const control = (open: boolean): PlaceholderControlProps => ({
  id: "f",
  "aria-describedby": undefined,
  "aria-invalid": undefined,
  "aria-autocomplete": "list",
  "aria-controls": open ? "liste" : undefined,
  "aria-activedescendant": open ? "liste-0" : undefined,
});

describe("asCombobox", () => {
  it("meldet am einzeiligen Feld, ob die Liste offen ist", () => {
    expect(asCombobox(control(true))).toMatchObject({ role: "combobox", "aria-expanded": true, "aria-controls": "liste" });
    expect(asCombobox(control(false))).toMatchObject({ role: "combobox", "aria-expanded": false });
  });
});

describe("replaceInField", () => {
  it("lässt das Feld unverändert, wenn der Platzhalter nicht mehr unter maxLength passt", () => {
    const field = { value: "x".repeat(18), maxLength: 20, focus: () => expect.unreachable("kein Fokuswechsel") } as unknown as HTMLTextAreaElement;
    expect(replaceInField(field, insertPlaceholder(field.value, 18, 18, "iban"))).toBe(false);
    expect(field.value).toBe("x".repeat(18));
  });

  it("rechnet eine ersetzte Auswahl gegen", () => {
    // 20 Zeichen, davon 6 ausgewählt: „{iban}“ hat ebenso 6 und passt genau
    const calls: string[] = [];
    const field = {
      value: "x".repeat(20),
      maxLength: 20,
      focus: () => calls.push("focus"),
      setSelectionRange: (from: number, to: number) => calls.push(`auswahl ${from}-${to}`),
    } as unknown as HTMLTextAreaElement;
    globalThis.document = { execCommand: () => true } as unknown as Document;
    expect(replaceInField(field, insertPlaceholder(field.value, 4, 10, "iban"))).toBe(true);
    expect(calls).toEqual(["focus", "auswahl 4-10", "auswahl 10-10"]);
  });
});
