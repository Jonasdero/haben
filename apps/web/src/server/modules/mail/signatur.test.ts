import { describe, expect, it } from "vitest";
import { textToHtml } from "./html.ts";
import { mitSignatur, type Signatur } from "./signatur.ts";

/* Signatur unter Mails an Kunden (#4021): Zusammensetzen von Text- und HTML-Teil, ohne Datenbank */

const OHNE: Signatur = { text: "", logo: null };
const TEXT = "Max Mustermann\nIT-Beratung\n\nwww.mustermann.example";
const logo = { data: Buffer.from("PNG-Bytes"), format: "png" as const, alt: "Muster Studio" };
const PFLICHT = "Muster GmbH\nSitz: Regensburg\nGeschäftsführung: Max Mustermann";

describe("Signatur unter der Mail (#4021)", () => {
  it("macht aus Text sicheres HTML", () => {
    expect(textToHtml("Hallo <b>\n\nZeile 1\nZeile 2")).toBe("<p>Hallo &lt;b&gt;</p>\n<p>Zeile 1<br>Zeile 2</p>");
  });

  it("ohne Signatur bleiben Text und HTML wie bisher, auch mit den Pflichtangaben", () => {
    expect(mitSignatur("Guten Tag\n\nZeile 1\nZeile 2", OHNE)).toEqual({
      text: "Guten Tag\n\nZeile 1\nZeile 2",
      html: "<p>Guten Tag</p>\n<p>Zeile 1<br>Zeile 2</p>",
    });
    expect(mitSignatur("Guten Tag", OHNE, "Muster GmbH\nSitz: Regensburg")).toEqual({
      text: "Guten Tag\n\n-- \nMuster GmbH\nSitz: Regensburg",
      html: "<p>Guten Tag</p>\n<p>-- <br>Muster GmbH<br>Sitz: Regensburg</p>",
    });
  });

  it("die Signatur steht in beiden Teilen, die Pflichtangaben darunter", () => {
    const { text, html, bilder } = mitSignatur("Guten Tag", { text: TEXT, logo: null }, PFLICHT);
    expect(text).toBe(`Guten Tag\n\n-- \n${TEXT}\n\n${PFLICHT}`);
    expect(html).toBe(
      "<p>Guten Tag</p>\n<p>Max Mustermann<br>IT-Beratung</p>\n<p>www.mustermann.example</p>\n" +
        "<p>Muster GmbH<br>Sitz: Regensburg<br>Geschäftsführung: Max Mustermann</p>",
    );
    expect(bilder).toBeUndefined();
  });

  it("mit Logo: ein eingebettetes Bild fester Breite auf Weiß zwischen Mailtext und Signatur, der Textteil bleibt ohne", () => {
    const { text, html, bilder } = mitSignatur("Guten Tag", { text: TEXT, logo }, PFLICHT);
    expect(text).toBe(`Guten Tag\n\n-- \n${TEXT}\n\n${PFLICHT}`);
    expect(bilder).toHaveLength(1);
    expect(bilder![0]).toMatchObject({ filename: "logo.png", content: logo.data, contentType: "image/png" });
    const bild = html.match(/<img[^>]*>/g)!;
    expect(bild).toHaveLength(1);
    expect(bild[0]).toContain(`src="cid:${bilder![0]!.cid}"`);
    expect(bild[0]).toContain('width="160"');
    expect(bild[0]).toContain('alt="Muster Studio"');
    expect(bild[0]).toMatch(/style="[^"]*background:#ffffff/);
    expect(html.indexOf("Guten Tag")).toBeLessThan(html.indexOf("<img"));
    expect(html.indexOf("<img")).toBeLessThan(html.indexOf("Max Mustermann"));
  });

  it("das Logo geht auch ohne Signaturtext, mit den Pflichtangaben darunter; der Textteil bleibt wie ohne Logo", () => {
    expect(mitSignatur("Guten Tag", { text: "", logo }).text).toBe("Guten Tag");
    expect(mitSignatur("Guten Tag", { text: "", logo }).html).toMatch(/^<p>Guten Tag<\/p>\n<p><img [^>]*><\/p>$/);
    const mitPflicht = mitSignatur("Guten Tag", { text: "", logo }, PFLICHT);
    expect(mitPflicht.text).toBe(`Guten Tag\n\n-- \n${PFLICHT}`);
    expect(mitPflicht.html.indexOf("<img")).toBeLessThan(mitPflicht.html.indexOf("Sitz: Regensburg"));
  });

  it("maskiert Signatur, Pflichtangaben und Namen der Marke: Aus ihnen entsteht kein HTML", () => {
    const boese = `<img src=x onerror="alert(1)"><script>alert('x')</script> & Co. </p>`;
    const { text, html } = mitSignatur(boese, { text: boese, logo: { ...logo, alt: `"><script>alert(1)</script>` } }, boese);
    // Das einzige Bild ist das Logo, sonst gibt es nur Absätze
    expect(html.match(/<[a-z/][^>]*>/gi)!.filter((tag) => !["<p>", "</p>"].includes(tag))).toEqual([expect.stringMatching(/^<img src="cid:/)]);
    expect(html).not.toMatch(/<script|onerror="/);
    expect(html).toContain('alt="&quot;&gt;&lt;script&gt;alert(1)&lt;/script&gt;"');
    expect(html.split("&lt;script&gt;alert('x')&lt;/script&gt; &amp; Co. &lt;/p&gt;")).toHaveLength(4);
    // Reiner Text wird nicht maskiert
    expect(text).toContain(boese);
  });

  it("jedes Logo hat seine eigene Content-ID aus unverfänglichen Zeichen; JPEG heißt auch so", () => {
    const [png] = mitSignatur("Text", { text: "", logo }).bilder!;
    const [jpg] = mitSignatur("Text", { text: "", logo: { ...logo, data: Buffer.from("andere Bytes"), format: "jpg" } }).bilder!;
    expect(jpg).toMatchObject({ filename: "logo.jpg", contentType: "image/jpeg" });
    expect(png!.cid).not.toBe(jpg!.cid);
    for (const { cid } of [png!, jpg!]) expect(cid).toMatch(/^[a-z0-9-]+@haben$/);
  });
});
