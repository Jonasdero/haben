import { FakeElsterClient, type ElsterClient } from "@haben/elster";
import type postgres from "postgres";

export interface Abbruch {
  /** ID des Auftrags, der jetzt verwaist ist */
  id: string;
  /** Das XML, das ERiC noch bekommen hat */
  xml: string;
}

/**
 * Sendet als Auftrag und stellt den Stand her, den ein Server hinterlässt, der endet, während ERiC sendet: Der Auftrag läuft
 * laut Datenbank noch, was gesendet wurde, ist gespeichert, eine Antwort gibt es nicht.
 */
export async function beimSendenBeendet(sql: postgres.Sql, senden: (client: ElsterClient) => Promise<unknown>): Promise<Abbruch> {
  const { auftragStand, starteAuftrag } = await import("./index.ts");
  const fake = new FakeElsterClient();
  const gesendet: { xml: string; ciphertext: Uint8Array }[] = [];
  const client: ElsterClient = {
    validate: (xml) => fake.validate(xml),
    fetchPostfach: (...args) => fake.fetchPostfach(...args),
    send: async (xml) => {
      const [auftrag] =
        await sql`select ciphertext from elster_jobs where status = 'running' and handed_over_at is not null order by handed_over_at desc limit 1`;
      gesendet.push({ xml, ciphertext: auftrag!.ciphertext });
      throw new Error("Server beendet");
    },
  };
  const original = console.error;
  console.error = () => {};
  try {
    const { auftrag: id } = await starteAuftrag({ schluessel: `abbruch.${Math.random()}`, vorgang: "send", actor: "test-user", arbeit: () => senden(client) });
    for (let stand = await auftragStand(id); stand.status === "laeuft" || !gesendet[0]; stand = await auftragStand(id)) {
      if (stand.status === "fehler" && !gesendet[0]) throw new Error(`Nicht gesendet: ${stand.meldung}`);
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    const { xml, ciphertext } = gesendet[0];
    // „Fertig“ steht in der Datenbank, bevor die Transaktion des Auftrags endet. Bis dahin hält sie seine Sperre, und er gälte
    // nicht als verwaist (#4122). Endet der Server wirklich, ist auch sie weg.
    await sql`select pg_advisory_xact_lock(hashtext(${`haben.elster-auftrag.${id}`}))`;
    await sql`update elster_jobs set status = 'running', message = null, finished_at = null, ciphertext = ${ciphertext} where id = ${id}`;
    return { id, xml };
  } finally {
    console.error = original;
  }
}
