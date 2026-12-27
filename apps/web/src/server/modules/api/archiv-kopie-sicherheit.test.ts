import { execFile, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer, type RequestListener } from "node:http";
import type { AddressInfo } from "node:net";
import { promisify } from "node:util";
import type postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { mitKontierung } from "../belege/test-kontierung.ts";

/*
 * Angriffstest (#1685): Das Löschskript aus docs/api.md, „Im Archiv nur eine Kopie behalten“, gegen das
 * echte Haben und ein nachgebautes Paperless-ngx. Wer ein Token mit `belege:anlegen` hat (es steht laut Doku im Klartext im
 * Workflow von Paperless), legt einen Beleg mit `externalSource=paperless` und der Kennung eines fremden Dokuments an.
 * Das Skript braucht curl und jq; ohne sie (Dev-Container) wird der Test übersprungen.
 */
const skript = () => {
  const doku = readFileSync(new URL("../../../../../../docs/api.md", import.meta.url), "utf8");
  const ab = doku.indexOf("Für Paperless-ngx, mit der Quelle `paperless` wie oben:");
  return doku.slice(ab).match(/```sh\n([\s\S]*?)```/)![1]!;
};

const werkzeugDa = ["jq", "curl"].every((name) => spawnSync(name, ["--version"]).status === 0);

async function starten(listener: RequestListener) {
  const server = createServer(listener);
  await new Promise<void>((fertig) => server.listen(0, "127.0.0.1", fertig));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, stop: () => server.close() };
}

describe.skipIf(!testDatabaseUrl || !werkzeugDa)("Löschskript für die Archivkopie (Angriff)", () => {
  let sql: postgres.Sql;
  let api: typeof import("./index.ts");
  let mcp: typeof import("../mcp/index.ts");
  let belege: typeof import("../belege/index.ts");
  const actor = "test-user";

  beforeAll(async () => {
    sql = await setupTestDb();
    await leeren(sql)`truncate mcp_calls, mcp_tokens, journal_lines, journal_entries, file_texts, document_amounts, documents, company cascade`;
    await sql`insert into "user"(id,name,email,role) values (${actor}, 'Testinhaber', 'inhaber@example.de', 'inhaber') on conflict do nothing`;
    await sql`insert into company (id, name, kontenrahmen) values (1, 'Testfirma', 'SKR03')`;
    api = await import("./index.ts");
    mcp = await import("../mcp/index.ts");
    belege = await import("../belege/index.ts");
    await mcp.setMcpEnabled(actor, true);
  }, 30_000);

  afterAll(async () => {
    await sql?.end();
  });

  it("löscht im Archiv nur das Dokument, dessen Datei die des gebuchten Belegs ist", async () => {
    const anlegen = (await mcp.createMcpToken({ name: "Fremdes Werkzeug", days: 30, scopes: ["belege:anlegen"] }, new Date(), actor)).token;
    const lesen = (await mcp.createMcpToken({ name: "Löschskript", days: 30, scopes: ["belege:lesen"] }, new Date(), actor)).token;

    // Angreifer: eine harmlose Quittung, aber mit der Kennung 42, einem ganz anderen Dokument im Archiv (etwa einem Vertrag)
    const datei = (nr: number) => new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, nr]);
    const hochladenUndBuchen = async (externalId: string, nr: number) => {
      const form = new FormData();
      form.append("datei", new File([datei(nr)], "quittung.jpg"));
      form.append("externalSource", "paperless");
      form.append("externalId", externalId);
      const headers = { Authorization: `Bearer ${anlegen}` };
      const created = await api.handleApiRequest(new Request("http://localhost/api/v1/belege", { method: "POST", headers, body: form }));
      expect(created.status).toBe(201);
      const { id } = (await created.json()) as { id: string };
      // Die Inhaberin prüft die Quittung, sie stimmt, und bucht sie
      await belege.updateDocument(
        actor,
        id,
        mitKontierung({
          supplierName: "Kiosk am Markt",
          supplierUstId: "",
          invoiceNumber: `Q-${nr}`,
          documentDate: "2026-09-30",
          dueDate: null,
          category: "buero",
          payment: "bank",
          note: "",
          amounts: [{ taxRate: 1900, net: 1000, tax: 190 }],
        }),
      );
      await belege.bookDocument(actor, id);
    };
    await hochladenUndBuchen("42", 1);
    await hochladenUndBuchen("43", 2);

    // Haben auf einem Port für das Skript, Paperless-ngx nachgebaut: Dokument 42 ist eine andere Datei, 43 dieselbe
    const haben = await starten(async (req, res) => {
      const antwort = await api.handleApiRequest(
        new Request(`http://localhost/api/v1${req.url}`, { headers: { Authorization: req.headers.authorization ?? "" } }),
      );
      res.writeHead(antwort.status).end(await antwort.text());
    });
    const pruefsummen: Record<string, string> = { "42": "a".repeat(64), "43": createHash("sha256").update(datei(2)).digest("hex") };
    const geloescht: string[] = [];
    const paperless = await starten((req, res) => {
      if (req.method === "DELETE") {
        geloescht.push(req.url!);
        res.writeHead(204).end();
        return;
      }
      const id = req.url!.match(/^\/api\/documents\/(\d+)\/metadata\/$/)?.[1];
      res.writeHead(id ? 200 : 404).end(JSON.stringify({ original_checksum: id && pruefsummen[id] }));
    });
    try {
      await promisify(execFile)("sh", ["-c", skript()], {
        env: {
          PATH: process.env.PATH,
          HABEN: haben.url,
          TOKEN: lesen,
          PAPERLESS: paperless.url,
          PAPERLESS_TOKEN: "x",
        },
      });
    } finally {
      haben.stop();
      paperless.stop();
    }
    expect(geloescht).toEqual(["/api/documents/43/"]);
  }, 60_000);
});
