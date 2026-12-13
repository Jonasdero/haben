import { describe, expect, it } from "vitest";
import { SevdeskClient } from "./client.ts";

/* Drossel, Optionen und Abbruch des Clients (anfragen.ts: createConnection, throttle, abortableSleep) */

const version = () => new Response(JSON.stringify({ objects: { version: "2.0" } }), { headers: { "content-type": "application/json" } });

describe("SevdeskClient: Verbindung", () => {
  it("wartet ohne Angabe 250 ms zwischen zwei Anfragen und reiht gleichzeitige Anfragen nacheinander ein", async () => {
    let uhr = 1_000_000;
    const starts: number[] = [];
    const client = new SevdeskClient({
      apiKey: "token",
      fetch: (async () => {
        starts.push(uhr - 1_000_000);
        return version();
      }) as typeof fetch,
      sleep: async (ms) => {
        uhr += ms;
      },
      now: () => uhr,
    });
    await Promise.all([client.bookkeepingSystemVersion(), client.bookkeepingSystemVersion(), client.bookkeepingSystemVersion()]);
    expect(starts.sort((a, b) => a - b)).toEqual([0, 250, 500]);
  });

  it("nimmt die Basis-URL auch mit Schrägstrich am Ende", async () => {
    const urls: string[] = [];
    const client = new SevdeskClient({
      apiKey: "token",
      baseUrl: "https://sevdesk.test/api/v1/",
      minIntervalMs: 0,
      fetch: (async (input: RequestInfo | URL) => {
        urls.push(String(input));
        return version();
      }) as typeof fetch,
    });
    await client.bookkeepingSystemVersion();
    expect(urls).toEqual(["https://sevdesk.test/api/v1/Tools/bookkeepingSystemVersion"]);
  });

  it("lehnt einen Token ab, der nur aus Leerzeichen besteht", () => {
    expect(() => new SevdeskClient({ apiKey: " \n" })).toThrow("API-Token fehlt");
  });

  it("bricht die Wartezeit vor einer Wiederholung sofort ab, wenn der Import abgebrochen wird", async () => {
    const abbruch = new AbortController();
    const client = new SevdeskClient({
      apiKey: "token",
      minIntervalMs: 0,
      maxRetries: 1,
      signal: abbruch.signal,
      fetch: (async () => {
        setTimeout(() => abbruch.abort(new Error("Import abgebrochen")), 10);
        return new Response("", { status: 503, headers: { "retry-after": "300" } });
      }) as typeof fetch,
    });
    await expect(client.bookkeepingSystemVersion()).rejects.toThrow("abgebrochen");
  }, 2_000);
});
