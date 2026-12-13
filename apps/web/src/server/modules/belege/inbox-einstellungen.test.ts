import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";

describe.skipIf(!testDatabaseUrl)("Belege per E-Mail über Microsoft 365 (Postgres)", () => {
  let inbox: typeof import("./inbox.ts");
  let mail: typeof import("../mail/index.ts");
  let sql: postgres.Sql;
  const actor = "test-user";
  const GUID = "11111111-2222-3333-4444-555555555555";
  /** Ordner, die der Abruf geöffnet hat, und das Passwort, das er dabei bekam */
  let opened: { folder: string; password: string }[] = [];

  const graph = { transport: "graph" as const, username: "rechnungen@firma.example", folder: "Posteingang/Rechnungen" };
  const imap = { host: "imap.example.com", port: 993, secure: true, username: "belege@firma.example", password: "geheim", folder: "INBOX" };
  const versandUeberGraph = () =>
    mail.saveMailSettings(actor, {
      transport: "graph",
      graphTenantId: GUID,
      graphClientId: GUID,
      graphAuth: "secret",
      graphMailbox: "",
      clientSecret: "geheimnis",
      fromAddress: "rechnung@firma.example",
      reminderTo: "inhaber@firma.example",
      remindersEnabled: false,
      reminderDays: [],
    });

  /** Leeres Postfach, das sich merkt, welcher Ordner mit welchem Passwort geöffnet wurde */
  const stub: Parameters<typeof import("./inbox.ts").setInboxConnectorForTests>[0] = async (_settings, password, folder) => {
    opened.push({ folder, password });
    return {
      unseen: async () => [],
      envelopes: async function* () {},
      source: async () => ({ bytes: Buffer.alloc(0), tooLarge: false }),
      markSeen: async () => {},
      move: async () => {},
      remove: async () => {},
      close: async () => {},
    };
  };

  beforeAll(async () => {
    sql = await setupTestDb();
    inbox = await import("./inbox.ts");
    mail = await import("../mail/index.ts");
    inbox.setInboxConnectorForTests(stub);
  }, 30_000);

  afterAll(async () => {
    inbox.setInboxConnectorForTests(null);
    await sql?.end();
  });

  beforeEach(async () => {
    opened = [];
    await leeren(sql)`truncate inbox_messages, inbox_settings, mail_settings cascade`;
  });

  it("verlangt den Versand über Microsoft 365, bevor ein Postfach dort abgerufen wird", async () => {
    await expect(inbox.saveInboxSettings(actor, graph)).rejects.toThrow(/Richte dort zuerst den Versand über Microsoft 365 ein/);
    await versandUeberGraph();
    await inbox.saveInboxSettings(actor, graph);
    const [row] = await sql`select transport, host, port, secure, username, ciphertext from inbox_settings`;
    expect(row).toEqual({ transport: "graph", host: null, port: null, secure: null, username: "rechnungen@firma.example", ciphertext: null });
    expect((await inbox.inboxSummary()).graphBereit).toBe(true);

    await inbox.fetchInbox(actor);
    expect(opened).toEqual([{ folder: "Posteingang/Rechnungen", password: "" }]);
  });

  it("bricht den Abruf ab, wenn der Versand inzwischen über SMTP läuft, und merkt sich den Grund", async () => {
    await versandUeberGraph();
    await inbox.saveInboxSettings(actor, graph);
    await sql`delete from mail_settings`;
    await expect(inbox.fetchInbox(actor)).rejects.toThrow(/zuerst den Versand über Microsoft 365/);
    expect(opened).toEqual([]);
    const [row] = await sql`select last_error from inbox_settings`;
    expect(row!.last_error).toMatch(/E-Mail-Versand/);
  });

  it("prüft die Adresse des Postfachs und beim Wechsel zurück zu IMAP Server und Passwort", async () => {
    await versandUeberGraph();
    await expect(inbox.saveInboxSettings(actor, { ...graph, username: "rechnungen" })).rejects.toThrow(/Adresse des Postfachs fehlt/);
    await inbox.saveInboxSettings(actor, graph);
    await expect(inbox.saveInboxSettings(actor, { ...imap, password: "" })).rejects.toThrow(/Passwort fehlt/);
    await expect(inbox.saveInboxSettings(actor, { ...imap, host: "" })).rejects.toThrow(/Server fehlt/);
    await inbox.saveInboxSettings(actor, imap);
    await inbox.fetchInbox(actor);
    expect(opened).toEqual([{ folder: "INBOX", password: "geheim" }]);
    // Eingaben ohne Zugangsweg bleiben IMAP, wie vor Microsoft 365
    const [row] = await sql`select transport, host from inbox_settings`;
    expect(row).toEqual({ transport: "imap", host: "imap.example.com" });
  });

  it("lässt eine Mail ungelesen, wenn die genauere Prüfung der Anhänge keinen möglichen Beleg findet", async () => {
    await versandUeberGraph();
    await inbox.saveInboxSettings(actor, graph);
    const touched: string[] = [];
    inbox.setInboxConnectorForTests(async () => ({
      unseen: async () => [1],
      envelopes: async function* () {
        yield { uid: 1, sender: "stb@kanzlei.example", receiptAttachment: true };
      },
      receipt: async () => false,
      source: async () => {
        touched.push("source");
        return { bytes: Buffer.alloc(0), tooLarge: false };
      },
      markSeen: async () => void touched.push("markSeen"),
      move: async () => void touched.push("move"),
      remove: async () => void touched.push("remove"),
      close: async () => {},
    }));
    try {
      const result = await inbox.fetchInbox(actor);
      expect(result).toMatchObject({ messages: 0, withoutReceipt: 1 });
      expect(touched).toEqual([]);
    } finally {
      inbox.setInboxConnectorForTests(stub);
    }
  });

  it("lässt die Datenbank keinen halben Zugang speichern und protokolliert den Wechsel des Wegs", async () => {
    await inbox.saveInboxSettings(actor, imap);
    await expect(sql`update inbox_settings set transport = 'graph'`).rejects.toThrow(/inbox_settings_transport/);
    const max = Number((await sql`select coalesce(max(id), 0) as max from audit_log`)[0]!.max);
    await sql`update inbox_settings set transport = 'graph', host = null, port = null, secure = null, ciphertext = null`;
    const audit = await sql`select action, new_value from audit_log where table_name = 'inbox_settings' and id > ${max} order by id`;
    expect(audit.map((r) => r.action)).toEqual(["UPDATE"]);
    expect(audit[0]!.new_value).toMatchObject({ transport: "graph" });
  });
});
