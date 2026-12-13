import { describe, expect, it } from "vitest";
import { lstbHistory } from "./-bescheinigung-verlauf.ts";

const versuch = (i: number, kind: "validate" | "send" | "portal" = "validate") => ({
  id: `s${i}`,
  art: "neu" as const,
  kind,
  ok: true,
  code: 0,
  message: "",
  datum: `2027-01-${String(10 + i).padStart(2, "0")}`,
  grund: "",
  transferTicket: null,
  createdAt: new Date(2027, 0, 10 + i, 12),
});

describe("lstbHistory", () => {
  // Ab 7 Einträgen zeigt HistoryList nur die ersten 5: Der neueste Versuch muss vorn stehen
  it("stellt den neuesten Versuch nach vorn, der Server liefert aufsteigend", () => {
    const verlauf = [0, 1, 2, 3, 4, 5].map((i) => versuch(i)).concat(versuch(6, "portal"));
    const entries = lstbHistory(verlauf);
    expect(entries.map((e) => e.id)).toEqual(["s6", "s5", "s4", "s3", "s2", "s1", "s0"]);
    expect(entries[0]?.status).toEqual({ label: "Abgegeben", tone: "ok", detail: "16.01.2027" });
    expect(verlauf[0]?.id).toBe("s0");
  });

  it("zeigt bei einem Fehler Code und Meldung, im Portal keinen", () => {
    const [fehler] = lstbHistory([{ ...versuch(0, "send"), ok: false, code: 610001080, message: "Steuernummer ungültig" }]);
    expect(fehler?.error).toEqual({ code: 610001080, message: "Steuernummer ungültig" });
    expect(fehler?.status.label).toBe("Fehler");
    expect(lstbHistory([versuch(0, "portal")])[0]?.error).toBeUndefined();
  });
});
