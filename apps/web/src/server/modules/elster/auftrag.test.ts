import { createHash, randomUUID } from "node:crypto";
import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";

/** Ein Versprechen, das der Test von außen erfüllt: die Arbeit „dauert“, bis er es sagt */
function offen<T>() {
  let erfuellen!: (wert: T) => void;
  const versprechen = new Promise<T>((resolve) => (erfuellen = resolve));
  return { versprechen, erfuellen };
}

describe.skipIf(!testDatabaseUrl)("ELSTER-Auftrag im Hintergrund (Postgres)", () => {
  let sql: postgres.Sql;
  let auftrag: typeof import("./auftrag.ts");
  let errors: typeof import("../../errors.ts");
  const actor = "test-user";

  beforeAll(async () => {
    sql = await setupTestDb();
    auftrag = await import("./auftrag.ts");
    errors = await import("../../errors.ts");
  }, 30_000);

  afterAll(async () => {
    await sql?.end();
  });

  beforeEach(async () => {
    await leeren(sql)`truncate elster_jobs`;
  });

  /** Fragt ab, bis der Auftrag nicht mehr läuft, wie die Oberfläche */
  async function ende(id: string) {
    for (let i = 0; i < 200; i++) {
      const stand = await auftrag.auftragStand(id);
      if (stand.status !== "laeuft") return stand;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    throw new Error("Auftrag läuft noch");
  }

  it("antwortet, bevor die Arbeit fertig ist, und liefert danach ihr Ergebnis", async () => {
    const arbeit = offen<{ ok: boolean; transferTicket: string }>();
    const { auftrag: id } = await auftrag.starteAuftrag({ schluessel: "ustva.a", vorgang: "send", actor, arbeit: () => arbeit.versprechen });
    expect(await auftrag.auftragStand(id)).toEqual({ status: "laeuft" });
    arbeit.erfuellen({ ok: true, transferTicket: "tt-1" });
    expect(await ende(id)).toEqual({ status: "fertig", ergebnis: { ok: true, transferTicket: "tt-1" } });
    // Wer ihn angelegt und abgeschlossen hat, steht im Audit-Log
    const audit = await sql`select actor from audit_log where table_name = 'elster_jobs'`;
    expect(audit.map((a) => a.actor)).toEqual([actor, actor]);
  });

  it("beantwortet auch viele parallele Starts, ohne den Datenbankpool mit Sperren zu füllen", async () => {
    const arbeit = offen<string>();
    const starts = Array.from({ length: 12 }, (_, i) =>
      auftrag.starteAuftrag({ schluessel: `parallel.${i}`, vorgang: "test", actor, arbeit: () => arbeit.versprechen }),
    );
    // Auch eine Ablehnung bei ausgelastetem Server muss sofort kommen, nicht erst nach ERiC.
    const alle = Promise.allSettled(starts);
    let beantwortet = false;
    void alle.then(() => (beantwortet = true));
    try {
      expect(await Promise.race([alle.then(() => "beantwortet"), new Promise((resolve) => setTimeout(() => resolve("wartet"), 1_000))])).toBe("beantwortet");
      const ergebnisse = await alle;
      expect(ergebnisse.filter((e) => e.status === "fulfilled").length).toBeGreaterThan(0);
      for (const ergebnis of ergebnisse) {
        if (ergebnis.status === "rejected") expect(ergebnis.reason.message).toContain("Bitte warte ein Ergebnis ab");
        else expect(await auftrag.auftragStand(ergebnis.value.auftrag)).toEqual({ status: "laeuft" });
      }
    } finally {
      arbeit.erfuellen("fertig");
      // Ein Deadlock darf auch den roten Test nicht hängen lassen: nur die Verbindungen dieser Testdatenbank lösen.
      if (!beantwortet) await sql`select pg_terminate_backend(pid) from pg_stat_activity where datname = current_database() and pid <> pg_backend_pid()`;
      const ergebnisse = await alle;
      for (const ergebnis of ergebnisse) if (ergebnis.status === "fulfilled") await ende(ergebnis.value.auftrag);
    }
  });

  it("nimmt lange Nachrichtenschlüssel an und speichert ihren Inhalt nicht im Auftrag oder Audit-Log", async () => {
    // Nicht komprimierbarer Text, damit der Btree-Index die Grenze nicht durch TOAST-Kompression umgeht.
    const nachricht = Array.from({ length: 150 }, () => randomUUID()).join("");
    const { auftrag: id } = await auftrag.starteAuftrag({ schluessel: `nachricht.${nachricht}`, vorgang: "test", actor, arbeit: async () => "ok" });
    expect(await ende(id)).toEqual({ status: "fertig", ergebnis: "ok" });
    const [zeile] = await sql`select key from elster_jobs where id = ${id}`;
    expect(zeile!.key).not.toContain(nachricht.slice(0, 50));
    const audit = await sql`select row_to_json(audit_log)::text as inhalt from audit_log where table_name = 'elster_jobs'`;
    expect(JSON.stringify(audit)).not.toContain(nachricht.slice(0, 50));
  });

  it("ein zweiter Klick auf dieselbe Abgabe bekommt den laufenden Auftrag, die Arbeit läuft einmal", async () => {
    const arbeit = offen<string>();
    let aufrufe = 0;
    const start = () =>
      auftrag.starteAuftrag({
        schluessel: "ustva.b",
        vorgang: "send",
        actor,
        arbeit: () => {
          aufrufe++;
          return arbeit.versprechen;
        },
      });
    const [erster, zweiter] = await Promise.all([start(), start()]);
    expect(zweiter.auftrag).toBe(erster.auftrag);
    // Prüfen während einer Echtübermittlung wartet nicht auf deren Ergebnis, es wird abgelehnt
    await expect(auftrag.starteAuftrag({ schluessel: "ustva.b", vorgang: "validate", actor, arbeit: async () => "geprüft" })).rejects.toThrow(
      "Für diese Abgabe läuft gerade ein anderer Vorgang.",
    );
    // Eine andere Abgabe läuft daneben
    const andere = await auftrag.starteAuftrag({ schluessel: "ustva.c", vorgang: "send", actor, arbeit: async () => "c" });
    expect(await ende(andere.auftrag)).toEqual({ status: "fertig", ergebnis: "c" });
    arbeit.erfuellen("b");
    expect(await ende(erster.auftrag)).toEqual({ status: "fertig", ergebnis: "b" });
    expect(aufrufe).toBe(1);
    // Danach startet ein neuer Klick einen neuen Auftrag
    const danach = await auftrag.starteAuftrag({ schluessel: "ustva.b", vorgang: "test", actor, arbeit: async () => "neu" });
    expect(danach.auftrag).not.toBe(erster.auftrag);
  });

  it("ein Fachfehler kommt mit seiner Meldung, ein interner nur mit Fehler-ID", async () => {
    const fach = await auftrag.starteAuftrag({
      schluessel: "ustva.d",
      vorgang: "test",
      actor,
      arbeit: () => Promise.reject(new errors.UserError("In den Firmendaten fehlt Steuernummer.")),
    });
    expect(await ende(fach.auftrag)).toEqual({ status: "fehler", meldung: "In den Firmendaten fehlt Steuernummer." });
    const original = console.error;
    console.error = () => {};
    try {
      const intern = await auftrag.starteAuftrag({
        schluessel: "ustva.d",
        vorgang: "test",
        actor,
        arbeit: () => Promise.reject(new Error("geheimer Pfad /srv")),
      });
      const stand = await ende(intern.auftrag);
      expect(stand).toMatchObject({ status: "fehler", meldung: expect.stringMatching(/^Interner Fehler \(Fehler-ID [0-9a-f]{8}\)/) });
      expect(JSON.stringify(stand)).not.toContain("/srv");
    } finally {
      console.error = original;
    }
  });

  /** Ein laufender Auftrag, dessen Prozess es nicht mehr gibt: die Zeile ohne gehaltene Sperre */
  async function verwaist(schluessel: string, vorgang: "send" | "test" | "fetch") {
    const id = randomUUID();
    const hash = createHash("sha256").update(schluessel).digest("hex");
    await sql`insert into elster_jobs (id, key, operation) values (${id}, ${hash}, ${vorgang})`;
    return id;
  }

  it("nach einem Neustart wird eine Echtübermittlung unklar, alles andere ein Fehler; nichts läuft erneut", async () => {
    const senden = await verwaist("ustva.e", "send");
    const testen = await verwaist("ustva.f", "test");
    const abrufen = await verwaist("postfach", "fetch");
    expect(await auftrag.auftragStand(senden)).toEqual({ status: "unklar", meldung: auftrag.UNKLAR });
    expect(await auftrag.verwaisteAbschliessen()).toBe(2);
    expect(await auftrag.auftragStand(testen)).toEqual({ status: "fehler", meldung: expect.stringContaining("Bitte erneut versuchen.") });
    expect(await auftrag.auftragStand(abrufen)).toMatchObject({ status: "fehler" });
  });

  it("einen Auftrag, den ein anderer Prozess noch ausführt, lässt das Aufräumen laufen", async () => {
    const id = await verwaist("ustva.g", "send");
    // Der andere Prozess: eine eigene Verbindung, die die Sperre des Auftrags hält
    const anderer = await sql.reserve();
    try {
      await anderer`select pg_advisory_lock(hashtext(${`haben.elster-auftrag.${id}`}))`;
      expect(await auftrag.verwaisteAbschliessen()).toBe(0);
      expect(await auftrag.auftragStand(id)).toEqual({ status: "laeuft" });
      // Ein Klick auf derselben Abgabe hängt sich an, statt zu senden
      const klick = await auftrag.starteAuftrag({ schluessel: "ustva.g", vorgang: "send", actor, arbeit: async () => "doppelt" });
      expect(klick.auftrag).toBe(id);
    } finally {
      await anderer`select pg_advisory_unlock_all()`;
      anderer.release();
    }
  });

  it("nach einer unklaren Übermittlung weist der nächste Sendeversuch einmal darauf hin, erst der folgende sendet", async () => {
    const id = await verwaist("ustva.h", "send");
    let gesendet = 0;
    const senden = (vorgang: "send" | "test") => auftrag.starteAuftrag({ schluessel: "ustva.h", vorgang, actor, arbeit: async () => ++gesendet });
    // Eine Testübermittlung ist ungefährlich und weist nicht hin
    expect(await ende((await senden("test")).auftrag)).toEqual({ status: "fertig", ergebnis: 1 });
    await expect(senden("send")).rejects.toThrow(/brach mit einem Neustart des Servers ab\. Ob ELSTER die Daten erhalten hat, ist unbekannt/);
    const protokoll = await sql`select actor, new_value ->> 'acknowledged_at' is not null as gemeldet
      from audit_log where table_name = 'elster_jobs' and action = 'UPDATE' and new_value ->> 'id' = ${id} order by seq`;
    expect(protokoll).toEqual([
      { actor: "system:elster-auftrag", gemeldet: false },
      { actor, gemeldet: true },
    ]);
    expect(gesendet).toBe(1);
    expect(await ende((await senden("send")).auftrag)).toEqual({ status: "fertig", ergebnis: 2 });
  });
});
