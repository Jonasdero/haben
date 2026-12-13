import { simpleParser } from "mailparser";
import { describe, expect, it } from "vitest";
import { MAX_MAIL_SIZE } from "../../grenzen.ts";
import { graphConnector } from "./inbox-graph.ts";

/** Postfach in Microsoft 365, nachgebaut: Ordner, Mails mit MIME und jede Anfrage im Protokoll */
function exchange(options: { pageSize?: number; failFirst?: { status: number; retryAfter?: string } } = {}) {
  const base = "https://graph.microsoft.com/v1.0/users/rechnungen%40firma.example";
  const folders = [
    { id: "f-rechnungen", parent: "inbox", name: "Rechnungen" },
    { id: "f-abgeholt", parent: null, name: "Abgeholt" },
    { id: "f-o-reilly", parent: null, name: "O'Reilly" },
  ];
  type Anhang = { contentType: string | null; isInline: boolean };
  const pdf: Anhang[] = [{ contentType: "application/pdf", isInline: false }];
  const mails: { id: string; folder: string; from: string; hasAttachments: boolean; isRead: boolean; mime: string; attachments?: Anhang[] }[] = [
    {
      id: "m/1",
      folder: "f-rechnungen",
      from: "stb@kanzlei.example",
      hasAttachments: true,
      isRead: false,
      mime: "Subject: Rechnung\r\n\r\nPDF",
      attachments: pdf,
    },
    { id: "m2", folder: "f-rechnungen", from: "news@shop.example", hasAttachments: false, isRead: false, mime: "Subject: News\r\n\r\nText" },
    { id: "m3", folder: "f-rechnungen", from: "alt@kanzlei.example", hasAttachments: true, isRead: true, mime: "Subject: Alt\r\n\r\nPDF" },
  ];
  const calls: { method: string; url: string; body?: unknown }[] = [];
  let failures = options.failFirst ? 1 : 0;
  const fetchFn = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    calls.push({ method, url, ...(init?.body ? { body: JSON.parse(String(init.body)) } : {}) });
    expect(new Headers(init?.headers).get("authorization")).toBe("Bearer token-1");
    if (failures > 0 && options.failFirst) {
      failures--;
      return new Response(JSON.stringify({ error: { code: "TooManyRequests", message: "throttled" } }), {
        status: options.failFirst.status,
        headers: options.failFirst.retryAfter ? { "retry-after": options.failFirst.retryAfter } : {},
      });
    }
    const path = decodeURIComponent(url.slice(base.length));
    const filter = new URL(url).searchParams.get("$filter") ?? "";
    const folderList = path.match(/^\/mailFolders(?:\/([^/?]+)\/childFolders)?\?/);
    const messageList = path.match(/^\/mailFolders\/([^/?]+)\/messages\?/);
    const message = path.match(/^\/messages\/([^?]+?)(\/\$value|\/move|\/attachments)?(\?.*)?$/);
    if (folderList) {
      const name = filter.match(/^displayName eq '(.*)'$/)![1]!.replaceAll("''", "'");
      const value = folders.filter((f) => f.parent === (folderList[1] ?? null) && f.name === name).map((f) => ({ id: f.id }));
      return Response.json({ value });
    }
    if (messageList) {
      expect(filter).toBe("receivedDateTime ge 1900-01-01T00:00:00Z and isRead eq false");
      const all = mails.filter((m) => m.folder === messageList[1] && !m.isRead);
      const skip = Number(new URL(url).searchParams.get("$skip") ?? 0);
      const size = options.pageSize ?? 100;
      const value = all.slice(skip, skip + size).map((m) => ({ id: m.id, from: { emailAddress: { address: m.from } }, hasAttachments: m.hasAttachments }));
      const next = skip + size < all.length ? `${url.replace(/&\$skip=\d+/, "")}&$skip=${skip + size}` : undefined;
      return Response.json({ value, ...(next ? { "@odata.nextLink": next } : {}) });
    }
    if (message) {
      const mail = mails.find((m) => m.id === message[1]);
      if (!mail) return Response.json({ error: { code: "ErrorItemNotFound" } }, { status: 404 });
      if (message[2] === "/$value") return new Response(mail.mime);
      if (message[2] === "/attachments") {
        expect(new URL(url).searchParams.get("$select")).toBe("contentType,isInline");
        return Response.json({ value: mail.attachments ?? [] });
      }
      if (message[2] === "/move") {
        mail.folder = (JSON.parse(String(init!.body)) as { destinationId: string }).destinationId;
        return Response.json({ id: mail.id }, { status: 201 });
      }
      if (message[3]?.includes("internetMessageHeaders")) {
        // Mails aus der eigenen Organisation haben in Exchange keine Transport-Kopfzeilen
        const intern = mail.from.endsWith("@firma.example");
        return Response.json({
          internetMessageHeaders: intern ? [] : [{ name: "Subject", value: "Groß" }],
          internetMessageId: `<${mail.id}@firma.example>`,
          subject: "Groß",
          from: { emailAddress: { name: "Buchhaltung", address: mail.from } },
          receivedDateTime: "2026-12-11T09:00:00Z",
        });
      }
      if (method === "PATCH") {
        mail.isRead = (JSON.parse(String(init!.body)) as { isRead: boolean }).isRead;
        return Response.json({ id: mail.id });
      }
      if (method === "DELETE") {
        mails.splice(mails.indexOf(mail), 1);
        return new Response(null, { status: 204 });
      }
    }
    return Response.json({ error: { code: "BadRequest", message: path } }, { status: 400 });
  }) as typeof fetch;
  const waits: number[] = [];
  const connect = graphConnector("rechnungen@firma.example", {
    tokenProvider: async () => "token-1",
    fetchFn,
    sleep: async (ms) => void waits.push(ms),
  });
  return { connect, mails, calls, waits };
}

describe("Belege per E-Mail über Microsoft Graph", () => {
  it("findet den Ordner unter dem Posteingang und liefert ungelesene Mails mit Absender und möglichem Beleg", async () => {
    const { connect, calls } = exchange({ pageSize: 1 });
    const connection = await connect("INBOX/Rechnungen");
    expect(calls[0]!.url).toContain("/mailFolders/inbox/childFolders?");
    const uids = await connection.unseen();
    expect(uids).toEqual([1, 2]);
    // Seite für Seite über @odata.nextLink
    expect(calls.filter((c) => c.url.includes("/messages?"))).toHaveLength(2);
    expect(calls[1]!.url).toContain("$orderby=receivedDateTime%20asc");
    const heads = [];
    for await (const head of connection.envelopes(uids)) heads.push(head);
    expect(heads).toEqual([
      { uid: 1, sender: "stb@kanzlei.example", receiptAttachment: true },
      { uid: 2, sender: "news@shop.example", receiptAttachment: false },
    ]);
    // Die Kennung „m/1“ geht kodiert in den Pfad
    expect(await connection.source(1)).toEqual({ bytes: Buffer.from("Subject: Rechnung\r\n\r\nPDF"), tooLarge: false });
    expect(calls.at(-1)!.url).toMatch(/\/messages\/m%2F1\/\$value$/);
  });

  it("nimmt „Posteingang“ als bekannten Ordner und sucht andere Namen mit verdoppeltem Apostroph", async () => {
    const { connect, calls } = exchange();
    await connect("Posteingang");
    expect(calls).toHaveLength(0);
    await connect("O'Reilly");
    expect(new URL(calls[0]!.url).searchParams.get("$filter")).toBe("displayName eq 'O''Reilly'");
    await expect(connect("Gibt es nicht")).rejects.toThrow("Den Ordner „Gibt es nicht“ gibt es im Postfach rechnungen@firma.example nicht.");
  });

  it("markiert gelesen, verschiebt in einen gesuchten Ordner und löscht", async () => {
    const { connect, mails, calls } = exchange();
    const connection = await connect("Posteingang/Rechnungen");
    await connection.unseen();
    await connection.markSeen(2);
    expect(mails.find((m) => m.id === "m2")!.isRead).toBe(true);
    await connection.move(1, "Abgeholt");
    expect(mails.find((m) => m.id === "m/1")!.folder).toBe("f-abgeholt");
    expect(calls.at(-1)).toMatchObject({ method: "POST", body: { destinationId: "f-abgeholt" } });
    // Löschen legt die Mail ausdrücklich in „Gelöschte Elemente“
    await connection.remove(2);
    expect(mails.find((m) => m.id === "m2")!.folder).toBe("deleteditems");
    expect(calls.at(-1)).toMatchObject({ method: "POST", body: { destinationId: "deleteditems" } });
    expect(calls.some((c) => c.method === "DELETE")).toBe(false);
    await expect(connection.markSeen(9)).rejects.toThrow("Mail 9 ist nicht bekannt.");
  });

  it("prüft die Anhänge wie bei IMAP: Word, ZIP und eingebettete Bilder sind kein möglicher Beleg, eine angehängte Mail schon", async () => {
    const { connect, mails } = exchange();
    const connection = await connect("INBOX/Rechnungen");
    await connection.unseen();
    expect(await connection.receipt!(1)).toBe(true);
    const mail = mails[0]!;
    mail.attachments = [
      { contentType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", isInline: false },
      { contentType: "application/zip", isInline: false },
      { contentType: "image/png", isInline: true },
    ];
    expect(await connection.receipt!(1)).toBe(false);
    mail.attachments = [{ contentType: null, isInline: false }];
    expect(await connection.receipt!(1)).toBe(true);
    // Unbekannter Typ, etwa ein PDF als application/octet-stream: möglich, das Format erkennt Haben beim Ablegen
    mail.attachments = [{ contentType: "Application/Octet-Stream", isInline: false }];
    expect(await connection.receipt!(1)).toBe(true);
  });

  it("lädt eine zu große Mail nicht ganz, sondern nur ihre Kopfzeilen", async () => {
    const { connect, mails } = exchange();
    mails[0]!.mime = `Subject: Groß\r\n\r\n${"x".repeat(MAX_MAIL_SIZE)}`;
    const connection = await connect("INBOX/Rechnungen");
    await connection.unseen();
    const source = await connection.source(1);
    expect(source.tooLarge).toBe(true);
    // Vorhandene Kopfzeilen bleiben, fehlende kommen aus den Feldern der Mail, ohne Inhalt
    expect(source.bytes.toString()).toBe(
      'Subject: Groß\r\nMessage-ID: <m/1@firma.example>\r\nFrom: "Buchhaltung" <stb@kanzlei.example>\r\nDate: Fri, 11 Dec 2026 09:00:00 GMT\r\n\r\n',
    );
  });

  it("ergänzt bei zu großen Mails ohne Kopfzeilen Message-ID, Absender und Betreff, damit jede ihren eigenen Eintrag bekommt", async () => {
    const { connect, mails } = exchange();
    for (const mail of mails) {
      mail.from = "intern@firma.example";
      mail.isRead = false;
      mail.mime = `Subject: Groß\r\n\r\n${"x".repeat(MAX_MAIL_SIZE)}`;
    }
    const connection = await connect("INBOX/Rechnungen");
    await connection.unseen();
    const [a, b] = [await connection.source(1), await connection.source(2)];
    expect(a.tooLarge).toBe(true);
    expect(a.bytes.toString()).toContain("Message-ID: <m/1@firma.example>\r\n");
    expect(a.bytes.toString()).toContain('From: "Buchhaltung" <intern@firma.example>\r\n');
    expect(a.bytes.toString()).toContain("Subject: Groß\r\n");
    expect(a.bytes.toString()).toMatch(/\r\n\r\n$/);
    expect(b.bytes.toString()).toContain("Message-ID: <m2@firma.example>");
  });

  it("wartet bei Überlastung, was Microsoft verlangt, und erklärt fehlende Rechte auf Deutsch", async () => {
    const throttled = exchange({ failFirst: { status: 429, retryAfter: "2" } });
    await throttled.connect("Abgeholt");
    expect(throttled.waits).toEqual([2000]);

    const forbidden = exchange({ failFirst: { status: 403 } });
    await expect(forbidden.connect("Abgeholt")).rejects.toThrow(
      /Die App darf das Postfach rechnungen@firma\.example nicht lesen\. Prüfe die Berechtigung Mail\.ReadWrite .*\(TooManyRequests: throttled\)/,
    );
  });

  it("setzt den Namen des Absenders in Anführungszeichen, damit ein Doppelpunkt die Adresse nicht verschluckt", async () => {
    const fetchFn = (async (input: string | URL | Request) => {
      const path = decodeURIComponent(new URL(String(input)).pathname);
      if (path.endsWith("/messages"))
        return Response.json({ value: [{ id: "m1", from: { emailAddress: { address: "r@shop.example" } }, hasAttachments: true }] });
      if (path.endsWith("/$value")) return new Response(`Subject: x\r\n\r\n${"x".repeat(MAX_MAIL_SIZE)}`);
      if (path.endsWith("/messages/m1"))
        return Response.json({
          internetMessageHeaders: [],
          internetMessageId: "<m1@firma.example>",
          subject: "Rechnung",
          from: { emailAddress: { name: 'Shop: "Buchhaltung"', address: "r@shop.example" } },
          receivedDateTime: "2026-12-11T09:00:00Z",
        });
      throw new Error(`unerwartet ${String(input)}`);
    }) as typeof fetch;
    const connection = await graphConnector("rechnungen@firma.example", { tokenProvider: async () => "t", fetchFn })("INBOX");
    await connection.unseen();
    const mail = await simpleParser((await connection.source(1)).bytes);
    expect(mail.from?.value[0]).toMatchObject({ address: "r@shop.example", name: 'Shop: "Buchhaltung"' });
  });

  describe("Härtung", () => {
    const GRAPH = "https://graph.microsoft.com/v1.0/users/rechnungen%40firma.example";
    /** Verbindung mit eigener Antwort je Anfrage; jede Anfrage landet mit ihrer Anmeldung im Protokoll */
    function graph(answer: (url: string) => Response) {
      const calls: { url: string; authorization: string | null }[] = [];
      const fetchFn = (async (input: string | URL | Request, init?: RequestInit) => {
        const url = String(input);
        calls.push({ url, authorization: new Headers(init?.headers).get("authorization") });
        return answer(url);
      }) as typeof fetch;
      const waits: number[] = [];
      const connect = graphConnector("rechnungen@firma.example", { tokenProvider: async () => "t", fetchFn, sleep: async (ms) => void waits.push(ms) });
      return { connect, calls, waits };
    }

    it("folgt @odata.nextLink nur zu Microsoft Graph und schickt die Anmeldung an keinen anderen Server", async () => {
      const { connect, calls } = graph((url) =>
        url.startsWith("https://evil.example")
          ? Response.json({ value: [] })
          : Response.json({ value: [], "@odata.nextLink": "https://evil.example/v1.0/users/x/messages?$skip=1" }),
      );
      const connection = await connect("INBOX");
      await expect(connection.unseen()).rejects.toThrow(/Microsoft 365 hat auf einen anderen Server verwiesen/);
      expect(calls.some((c) => c.url.startsWith("https://evil.example"))).toBe(false);

      const http = graph(() => Response.json({ value: [], "@odata.nextLink": `${GRAPH.replace("https:", "http:")}/messages?$skip=1` }));
      await expect((await http.connect("INBOX")).unseen()).rejects.toThrow(/anderen Server/);
      expect(http.calls).toHaveLength(1);
    });

    it("bricht eine Liste ab, die nicht endet", async () => {
      const { connect, calls } = graph((url) => Response.json({ value: [], "@odata.nextLink": `${url.replace(/&\$skip=\d+$/, "")}&$skip=${calls.length}` }));
      await expect((await connect("INBOX")).unseen()).rejects.toThrow(/mehr als 50 Seiten/);
      expect(calls).toHaveLength(50);
    });

    it("sucht Ordner wie „constructor“ oder „__proto__“ im Postfach, statt sie als bekannte Namen zu nehmen", async () => {
      const { connect, calls } = exchange();
      await expect(connect("constructor")).rejects.toThrow("Den Ordner „constructor“ gibt es im Postfach rechnungen@firma.example nicht.");
      await expect(connect("__proto__")).rejects.toThrow("Den Ordner „__proto__“ gibt es");
      expect(calls.map((c) => new URL(c.url).searchParams.get("$filter"))).toEqual(["displayName eq 'constructor'", "displayName eq '__proto__'"]);
    });

    it("begrenzt die Mail auch ohne lesbaren Datenstrom auf MAX_MAIL_SIZE", async () => {
      const { connect } = graph((url) => {
        if (url.includes("/messages?"))
          return Response.json({ value: [{ id: "m1", from: { emailAddress: { address: "r@shop.example" } }, hasAttachments: true }] });
        if (url.endsWith("/$value"))
          return {
            ok: true,
            status: 200,
            headers: new Headers(),
            body: null,
            arrayBuffer: async () => new ArrayBuffer(MAX_MAIL_SIZE + 1),
          } as unknown as Response;
        return Response.json({ internetMessageHeaders: [{ name: "Subject", value: "Groß" }] });
      });
      const connection = await connect("INBOX");
      await connection.unseen();
      const result = await connection.source(1);
      expect(result.tooLarge).toBe(true);
      expect(result.bytes.toString()).toBe("Subject: Groß\r\n\r\n");
    });

    it("liest Retry-After auch als Datum und mit Leerzeichen", async () => {
      const throttled = (retryAfter: string) =>
        graph((url) =>
          url.includes("$filter") && !url.includes("retry")
            ? new Response("", { status: 429, headers: { "retry-after": retryAfter } })
            : Response.json({ value: [{ id: "f" }] }),
        );
      const datum = throttled(new Date(Date.now() + 5000).toUTCString());
      // nach dem ersten 429 kommt dieselbe Anfrage noch einmal; der Server antwortet ihr erst, wenn sie wiederholt wurde
      await datum.connect("Abgeholt").catch(() => {});
      expect(datum.waits[0]).toBeGreaterThan(3000);
      expect(datum.waits[0]).toBeLessThanOrEqual(5000);

      const leer = throttled("  ");
      await leer.connect("Abgeholt").catch(() => {});
      expect(leer.waits[0]).toBe(1000);
      const zahl = throttled(" 2 ");
      await zahl.connect("Abgeholt").catch(() => {});
      expect(zahl.waits[0]).toBe(2000);
    });

    it("liest alle Seiten der Anhänge, bevor eine Mail ohne Beleg liegen bleibt", async () => {
      const { connect } = graph((url) => {
        if (url.includes("/messages?"))
          return Response.json({ value: [{ id: "m1", from: { emailAddress: { address: "r@shop.example" } }, hasAttachments: true }] });
        if (url.includes("/attachments?") && !url.includes("$skip"))
          return Response.json({ value: [{ contentType: "application/msword", isInline: false }], "@odata.nextLink": `${url}&$skip=1` });
        return Response.json({ value: [{ contentType: "application/pdf", isInline: false }] });
      });
      const connection = await connect("INBOX");
      await connection.unseen();
      expect(await connection.receipt?.(1)).toBe(true);
    });
  });
});
