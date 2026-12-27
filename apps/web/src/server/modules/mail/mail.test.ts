import nodemailer from "nodemailer";
import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { setupTestDb, testDatabaseUrl } from "../../test-db.ts";

type Sent = { from: { name: string; address: string }; replyTo?: string };

describe.skipIf(!testDatabaseUrl)("Absender der E-Mails (Postgres)", () => {
  let mail: typeof import("./mail.ts");
  let dbModule: typeof import("../../db/index.ts");
  let actorModule: typeof import("../../db/actor.ts");
  let sql: postgres.Sql;
  const actor = "test-user";
  const sent: Sent[] = [];
  /** Die fertige Nachricht, wie nodemailer sie per SMTP übergäbe (Kopf und Inhalt) */
  const raw: string[] = [];
  const envelopes: { from: string | false }[] = [];

  const settings = {
    host: "smtp.example.com",
    port: 465,
    secure: true,
    username: "max",
    password: "geheim",
    fromAddress: "rechnung@testfirma.example",
    reminderTo: "max@testfirma.example",
    remindersEnabled: false,
    reminderDays: [],
  };

  beforeAll(async () => {
    sql = await setupTestDb();
    mail = await import("./mail.ts");
    dbModule = await import("../../db/index.ts");
    actorModule = await import("../../db/actor.ts");
    mail.setMailTransportForTests(() => {
      const transport = nodemailer.createTransport({ streamTransport: true, buffer: true, newline: "unix" });
      return {
        sendMail: async (message: Sent) => {
          sent.push(message);
          const info = await transport.sendMail(message);
          raw.push((info.message as Buffer).toString("utf8"));
          envelopes.push(info.envelope);
          return info;
        },
      };
    });
  }, 30_000);

  afterAll(async () => {
    await sql?.end();
  });

  beforeEach(() => {
    sent.length = 0;
    raw.length = 0;
    envelopes.length = 0;
  });

  /** Die Kopfzeilen der fertigen Nachricht, bis zur ersten Leerzeile */
  const header = () => raw[0]!.split("\n\n")[0]!;

  async function setCompanyName(name: string) {
    const { schema } = dbModule;
    await actorModule.withActor(actor, (tx) =>
      tx.insert(schema.company).values({ id: 1, name }).onConflictDoUpdate({ target: schema.company.id, set: { name } }),
    );
  }

  it("nimmt den eingetragenen Absendernamen", async () => {
    await mail.saveMailSettings(actor, { ...settings, fromName: "Muster IT-Beratung" });
    await mail.sendTestMail(actor);
    expect(sent[0]!.from).toEqual({ name: "Muster IT-Beratung", address: "rechnung@testfirma.example" });
    expect((await mail.mailSettingsSummary())!.fromName).toBe("Muster IT-Beratung");
  });

  it("nimmt ohne Absendernamen den Firmennamen", async () => {
    await setCompanyName("Testfirma GmbH");
    await mail.saveMailSettings(actor, { ...settings, fromName: "  " });
    await mail.sendTestMail(actor);
    expect(sent[0]!.from.name).toBe("Testfirma GmbH");
  });

  it("nimmt „Haben“, wenn weder Absendername noch Firmenname eingetragen sind", async () => {
    await setCompanyName("");
    await mail.saveMailSettings(actor, settings);
    await mail.sendTestMail(actor);
    expect(sent[0]!.from.name).toBe("Haben");
  });

  // RFC 5322, 3.6.2: „Reply-To:“ nennt die Adresse, an die der Absender Antworten erbittet; ohne das Feld gehen Antworten
  // an „From:“. Der Umschlagabsender (MAIL FROM, für SPF und DMARC) bleibt die Absenderadresse.
  it("setzt die Antwortadresse als Kopfzeile Reply-To, der Absender bleibt", async () => {
    await mail.saveMailSettings(actor, { ...settings, fromName: "Muster IT-Beratung", replyTo: "antworten@testfirma.example" });
    await mail.sendTestMail(actor);
    expect(header()).toMatch(/^Reply-To: antworten@testfirma\.example$/m);
    expect(header()).toMatch(/^From: "?Muster IT-Beratung"? <rechnung@testfirma\.example>$/m);
    expect(envelopes[0]!.from).toBe("rechnung@testfirma.example");
  });

  it("setzt ohne Antwortadresse keine Kopfzeile Reply-To", async () => {
    await mail.saveMailSettings(actor, { ...settings, fromName: "Muster IT-Beratung" });
    expect(await mail.sendTestMail(actor)).toEqual({ ok: true, error: null, sentFolderError: null });
    expect(sent[0]).not.toHaveProperty("replyTo");
    expect(header()).not.toMatch(/^Reply-To:/im);
    expect(header()).toMatch(/^From: "?Muster IT-Beratung"? <rechnung@testfirma\.example>$/m);
  });

  describe("Ablage gesendeter Mails im Postfach (#2326)", () => {
    /** Postfach im Speicher: was abgelegt wurde, oder der Fehler, mit dem der Server ablehnt */
    const postfach = { abgelegt: [] as { folder: string; raw: string }[], fehler: "" };

    beforeAll(() => {
      mail.setSentFolderForTests(() => ({
        append: async (folder, raw) => {
          if (postfach.fehler) throw new Error(postfach.fehler);
          postfach.abgelegt.push({ folder, raw: raw.toString("utf8") });
        },
      }));
    });
    afterAll(() => mail.setSentFolderForTests(null));
    beforeEach(() => {
      postfach.abgelegt = [];
      postfach.fehler = "";
    });

    const letzteZeile = async () => (await sql`select ok, error, sent_folder, sent_folder_error from mail_log order by created_at desc limit 1`)[0];

    it("legt genau die gesendete Nachricht im Ordner ab und vermerkt ihn im Protokoll", async () => {
      await mail.saveMailSettings(actor, { ...settings, sentFolder: "Rechnungen gesendet" });
      expect(await mail.sendTestMail(actor)).toEqual({ ok: true, error: null, sentFolderError: null });
      expect(postfach.abgelegt).toHaveLength(1);
      expect(postfach.abgelegt[0]!.folder).toBe("Rechnungen gesendet");
      // dieselben Bytes wie per SMTP, also auch dieselbe Message-ID
      expect(postfach.abgelegt[0]!.raw.replace(/\r\n/g, "\n")).toBe(raw[0]);
      expect(postfach.abgelegt[0]!.raw).toMatch(/^Message-ID: <.+>$/m);
      expect(await letzteZeile()).toEqual({ ok: true, error: null, sent_folder: "Rechnungen gesendet", sent_folder_error: null });
    });

    it("schickt die Blindkopie nur im Umschlag, nicht als Kopfzeile in der abgelegten Mail", async () => {
      await mail.saveMailSettings(actor, { ...settings, sentFolder: "Gesendet" });
      await mail.send(actor, {
        kind: "test",
        to: "kunde@example.org",
        bcc: "rechnung@testfirma.example",
        subject: "Rechnung",
        text: "Hallo",
        html: "<p>Hallo</p>",
      });
      expect(envelopes[0]).toMatchObject({ to: ["kunde@example.org", "rechnung@testfirma.example"] });
      expect(postfach.abgelegt[0]!.raw).not.toMatch(/^Bcc:/im);
    });

    it("legt auch ein eingebettetes Bild (#4021) mit ab, wie es der Kunde bekommt", async () => {
      await mail.saveMailSettings(actor, { ...settings, sentFolder: "Gesendet" });
      const bild = { cid: "logo@haben", filename: "logo.png", content: Buffer.from("PNG"), contentType: "image/png" };
      await mail.send(actor, { kind: "test", to: "kunde@example.org", subject: "Rechnung", text: "Hallo", html: `<img src="cid:logo@haben">`, bilder: [bild] });
      expect(postfach.abgelegt[0]!.raw).toContain("Content-ID: <logo@haben>");
      expect(postfach.abgelegt[0]!.raw.replace(/\r\n/g, "\n")).toBe(raw[0]);
    });

    it("lässt den Versand bei einer gescheiterten Ablage erfolgreich und nennt den Grund", async () => {
      await mail.saveMailSettings(actor, { ...settings, sentFolder: "Gesendet" });
      postfach.fehler = "Postfach voll";
      expect(await mail.sendTestMail(actor)).toEqual({ ok: true, error: null, sentFolderError: "Nicht in „Gesendet“ abgelegt: Postfach voll" });
      expect(sent).toHaveLength(1);
      expect(await letzteZeile()).toEqual({ ok: true, error: null, sent_folder: null, sent_folder_error: "Nicht in „Gesendet“ abgelegt: Postfach voll" });
    });

    it("legt ohne Ordner nichts ab und schickt wie bisher", async () => {
      await mail.saveMailSettings(actor, settings);
      await mail.sendTestMail(actor);
      expect(postfach.abgelegt).toEqual([]);
      expect(sent[0]).not.toHaveProperty("raw");
      expect(await letzteZeile()).toEqual({ ok: true, error: null, sent_folder: null, sent_folder_error: null });
    });
  });
});
