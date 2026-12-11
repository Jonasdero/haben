import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bankListenSchluessel, umsatzSpeicher } from "./-bank-cache.ts";

type Speicher = ReturnType<typeof umsatzSpeicher>;
type Stand = Parameters<Speicher["merken"]>[1];
type Details = Awaited<ReturnType<Parameters<typeof umsatzSpeicher>[0]>>;

function details(id: string, purpose = "geladen", open = 100): Details {
  return { detail: { transaction: { id, purpose, open } }, directKinds: [], kategorien: [], ownAccounts: [] } as unknown as Details;
}

function liste(anzahl = 55): Stand {
  return {
    transactions: Array.from({ length: anzahl }, (_, i) => ({ id: String(i), open: 100 })),
    ...details("0", "anfangs geladen"),
    accountId: "bank",
    allAccounts: false,
    amazonAbruf: false,
  } as unknown as Stand;
}

function lader() {
  const staende = new Map<string, number>();
  return async ({ umsatz }: { umsatz: string }) => {
    const stand = (staende.get(umsatz) ?? 0) + 1;
    staende.set(umsatz, stand);
    return details(umsatz, `Stand ${stand}`);
  };
}

describe("Umsatzcache der angezeigten Bankseite", () => {
  beforeEach(() => vi.stubGlobal("document", {}));
  afterEach(() => vi.unstubAllGlobals());

  it("behält die Liste und bereits geladene offene Details, ohne Buchungsarten eines anderen Umsatzes zu übernehmen", async () => {
    const cache = umsatzSpeicher(async ({ umsatz }) => ({ ...details(umsatz), directKinds: [{ value: "gebuehren", label: "Bankgebühren" }] }));
    const data = liste();
    cache.merken("bank", data);
    const wechsel = await cache.fuer("bank", "1");
    expect(wechsel?.transactions).toBe(data.transactions);
    expect(wechsel?.detail?.transaction.id).toBe("1");
    expect(wechsel?.directKinds).toEqual([{ value: "gebuehren", label: "Bankgebühren" }]);
    expect((await cache.fuer("bank", "0"))?.detail?.transaction.purpose).toBe("anfangs geladen");
    // Ohne ausdrückliche Auswahl bestimmt der Server den ersten passenden Umsatz neu.
    expect(cache.fuer("bank")).toBeUndefined();
    expect(cache.fuer("andere Suche", "0")).toBeUndefined();
  });

  it("behält höchstens 50 offene Details und verdrängt den am längsten nicht verwendeten Umsatz", async () => {
    const cache = umsatzSpeicher(lader());
    cache.merken("bank", liste());
    for (let i = 1; i < 50; i++) await cache.fuer("bank", String(i));
    expect((await cache.fuer("bank", "0"))?.detail?.transaction.purpose).toBe("anfangs geladen");
    await cache.fuer("bank", "50");
    expect((await cache.fuer("bank", "49"))?.detail?.transaction.purpose).toBe("Stand 1");
    expect((await cache.fuer("bank", "1"))?.detail?.transaction.purpose).toBe("Stand 2");
    expect((await cache.fuer("bank", "0"))?.detail?.transaction.purpose).toBe("anfangs geladen");
  });

  it("fragt zugeordnete Umsätze und inzwischen erledigte offene Umsätze bei jeder Auswahl frisch ab", async () => {
    const laden = lader();
    const cache = umsatzSpeicher(async (data) => {
      const neu = await laden(data);
      if (data.umsatz === "2") neu.detail!.transaction.open = 0;
      return neu;
    });
    const data = liste();
    data.transactions[1]!.open = 0;
    cache.merken("bank", data);
    for (const id of ["1", "2"]) {
      expect((await cache.fuer("bank", id))?.detail?.transaction.purpose).toBe("Stand 1");
      expect((await cache.fuer("bank", id))?.detail?.transaction.purpose).toBe("Stand 2");
    }
    expect((await cache.fuer("bank", "3"))?.detail?.transaction.purpose).toBe("Stand 1");
    expect((await cache.fuer("bank", "3"))?.detail?.transaction.purpose).toBe("Stand 1");
  });

  it("lädt die beiden offenen Nachbarn vor und teilt laufende Abfragen mit der Auswahl", async () => {
    const cache = umsatzSpeicher(lader());
    const data = liste();
    cache.merken("bank", data);
    cache.vorladen("1");
    expect((await cache.fuer("bank", "2"))?.detail?.transaction.purpose).toBe("Stand 1");
    const [a, b] = await Promise.all([cache.fuer("bank", "3"), cache.fuer("bank", "3")]);
    expect(a?.detail?.transaction.purpose).toBe("Stand 1");
    expect(b?.detail?.transaction.purpose).toBe("Stand 1");
  });

  it("vergisst Details nach neuen Listendaten, Seitenwechsel und Abmeldung; am Server bleibt der Cache leer", async () => {
    const cache = umsatzSpeicher(lader());
    cache.merken("bank", liste());
    await cache.fuer("bank", "1");
    cache.merken("bank", liste());
    expect((await cache.fuer("bank", "1"))?.detail?.transaction.purpose).toBe("Stand 2");
    cache.vergessen();
    expect(cache.fuer("bank", "1")).toBeUndefined();
    vi.stubGlobal("document", undefined);
    cache.merken("bank", liste());
    expect(cache.fuer("bank", "0")).toBeUndefined();
  });

  it("lässt verspätete Antworten und fehlgeschlagene Vorabfragen keinen neuen Listenstand überschreiben", async () => {
    let fertig!: (data: Details) => void;
    const cache = umsatzSpeicher(
      () =>
        new Promise<Details>((resolve) => {
          fertig = resolve;
        }),
    );
    cache.merken("bank", liste());
    const alt = cache.fuer("bank", "1");
    cache.vergessen();
    const neu = liste();
    neu.detail = details("1", "neuer Stand").detail;
    cache.merken("bank", neu);
    fertig(details("1", "veraltete Antwort"));
    await alt;
    expect((await cache.fuer("bank", "1"))?.detail?.transaction.purpose).toBe("neuer Stand");

    let versuch = 0;
    const fehler = umsatzSpeicher(async ({ umsatz }) => {
      if (++versuch === 1) throw new Error("Verbindung unterbrochen");
      return details(umsatz, "erneut geladen");
    });
    fehler.merken("bank", liste());
    fehler.vorladen("0");
    await expect(fehler.fuer("bank", "1")).rejects.toThrow("Verbindung unterbrochen");
    expect((await fehler.fuer("bank", "1"))?.detail?.transaction.purpose).toBe("erneut geladen");
  });
});

it("trennt Nutzer und sämtliche Listenfilter, aber nicht die Umsatzwahl", () => {
  const filter = { konto: "bank", filter: "vorschlag", suche: "Miete", umsatz: "1" };
  expect(bankListenSchluessel(filter, "max")).toBe(bankListenSchluessel({ ...filter, umsatz: "2" }, "max"));
  expect(bankListenSchluessel(filter, "max")).not.toBe(bankListenSchluessel(filter, "anna"));
  for (const key of ["konto", "filter", "suche"] as const) {
    expect(bankListenSchluessel(filter, "max")).not.toBe(bankListenSchluessel({ ...filter, [key]: "anders" }, "max"));
  }
});
