import { join } from "node:path";
import { type Bewirtungsangaben, type Bewirtungsbetraege, bewirtungshoeheText, type Bewirtungsstand } from "@haben/core";
import { formatDate } from "./format.ts";
import { printableText } from "./printable-text.ts";
import type { RenderClient } from "./render-client.ts";
import { PACKAGE_DIR } from "./typst-compiler.ts";
import { templateInputs } from "./vorlage-eingaben.ts";

/*
 * Bewirtungsbeleg als PDF/A-3b (#4055): die Angaben nach § 4 Abs. 5 Satz 1 Nr. 2 EStG und dahinter die Rechnung, denn der
 * Eigenbeleg ist mit ihr zusammenzufügen oder verweist auf sie (BMF 19.11.2025, Rn. 20). Zeitpunkte der Erstellung, der
 * Bestätigung und jeder Ergänzung stehen auf dem Blatt (Rn. 22). templates/bewirtungsbeleg.typ setzt.
 */

export interface Bewirtungsbeleg {
  firma: { name: string; strasse: string; plz: string; ort: string };
  rechnung: { aussteller: string; nummer: string; datum: string | null /** Name der Datei in Haben */; datei: string; sha256: string };
  /** Geltende Fassung mit der Höhe, die dabei galt */
  angaben: Bewirtungsangaben;
  betraege: Bewirtungsbetraege;
  stand: Bewirtungsstand;
  /** Die jüngste zuerst, mindestens eine */
  fassungen: { createdAt: Date /** null, wenn Haben den Namen nicht kennt */; person: string | null; confirmed: boolean }[];
  gebucht: Date | null;
  storniert: Date | null;
}

/** Bilder der Rechnungsseiten; `hinweis`, wenn sie fehlt oder nicht ganz abgebildet ist */
export interface Rechnungsbilder {
  bilder: { bytes: Uint8Array; format: "png" | "jpg" | "webp" }[];
  hinweis: string | null;
}

const zeitFormat = new Intl.DateTimeFormat("de-DE", { dateStyle: "medium", timeStyle: "short", timeZone: "Europe/Berlin" });
const tagFormat = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Berlin" });
const FEHLT = "fehlt";

const druckbar = (text: string) => printableText(text.trim());

type Fassung = Bewirtungsbeleg["fassungen"][number];

/** „ von Max Mustermann, nach dem Buchen“ */
function herkunft(fassung: Fassung, gebucht: Date | null): string {
  return `${fassung.person ? ` von ${druckbar(fassung.person)}` : ""}${gebucht && fassung.createdAt > gebucht ? ", nach dem Buchen" : ""}`;
}

function bestaetigung({ stand, fassungen: [jetzt], gebucht }: Bewirtungsbeleg): string {
  if (stand === "bestaetigt" && jetzt) return `Bestätigt am ${zeitFormat.format(jetzt.createdAt)}${herkunft(jetzt, gebucht)}`;
  return stand === "geaendert" ? "Seit der letzten Bestätigung geändert, danach nicht bestätigt" : "Nicht bestätigt";
}

function rechnungszeile({ aussteller, nummer, datum }: Bewirtungsbeleg["rechnung"]): string {
  const kennung = [nummer && `Nr. ${druckbar(nummer)}`, datum && `vom ${formatDate(datum)}`].filter(Boolean).join(" ");
  return [druckbar(aussteller), kennung].filter(Boolean).join(", ") || FEHLT;
}

/** Druckfertige Texte für templates/bewirtungsbeleg.typ; `lines` stehen untereinander */
export function bewirtungsbelegPdfData(b: Bewirtungsbeleg, rechnungsbilder: Rechnungsbilder = { bilder: [], hinweis: null }) {
  const { angaben, rechnung, fassungen, gebucht, storniert } = b;
  const firma = druckbar(b.firma.name);
  const teilnehmer = angaben.participants.map(druckbar).filter((name) => name !== "");
  const verlauf = fassungen.map((f) => `${zeitFormat.format(f.createdAt)}: ${f.confirmed ? "bestätigt" : "eingetragen"}${herkunft(f, gebucht)}`).reverse();
  const seiten = rechnungsbilder.bilder.length;
  return {
    docTitle: ["Bewirtungsbeleg", angaben.day && formatDate(angaben.day), druckbar(rechnung.aussteller)].filter(Boolean).join(" "),
    author: firma,
    title: "Bewirtungsbeleg",
    company: [firma, druckbar(b.firma.strasse), druckbar(`${b.firma.plz} ${b.firma.ort}`)].filter((line) => line !== ""),
    rows: [
      { label: "Tag der Bewirtung", lines: [angaben.day ? formatDate(angaben.day) : FEHLT] },
      { label: "Ort", lines: [druckbar(angaben.place) || FEHLT] },
      { label: "Anlass", lines: [druckbar(angaben.occasion) || FEHLT] },
      { label: "Teilnehmer", lines: teilnehmer.length > 0 ? teilnehmer : [FEHLT] },
      { label: "Höhe", lines: [bewirtungshoeheText(b.betraege)] },
      { label: "Rechnung", lines: [rechnungszeile(rechnung)] },
      { label: "Bestätigung", lines: [bestaetigung(b)] },
      ...(gebucht ? [{ label: "Beleg gebucht", lines: [zeitFormat.format(gebucht)] }] : []),
      ...(storniert ? [{ label: "Beleg storniert", lines: [zeitFormat.format(storniert)] }] : []),
      // Die eine bestätigte Fassung steht mit ihrem Zeitpunkt schon unter „Bestätigung“
      ...(verlauf.length > 1 || b.stand !== "bestaetigt" ? [{ label: "Verlauf", lines: verlauf }] : []),
    ],
    signature: ["Ort, Datum", "Unterschrift"],
    original: [
      ...(rechnungsbilder.hinweis ? [rechnungsbilder.hinweis] : []),
      `Datei der Rechnung in Haben: ${druckbar(rechnung.datei)}`,
      `SHA-256 ${rechnung.sha256}`,
    ],
    images: rechnungsbilder.bilder.map(({ format }, i) => ({ file: `rechnung-${i + 1}.${format}`, alt: `Rechnung, Seite ${i + 1} von ${seiten}` })),
  };
}

const TEMPLATES = join(PACKAGE_DIR, "templates");

/**
 * Setzt den Bewirtungsbeleg im Render-Prozess: Die Bilder kommen von außen (Foto, Anhang einer Mail), und er hat weder
 * Datenbank noch Netz der App. Zeitstempel ist der Tag der jüngsten Fassung, damit dieselben Angaben dasselbe PDF ergeben.
 * Lehnt ab, wenn Typst ein Bild nicht lesen kann.
 */
export function buildBewirtungsbelegPdf(client: RenderClient, beleg: Bewirtungsbeleg, rechnungsbilder: Rechnungsbilder): Promise<Uint8Array> {
  const data = bewirtungsbelegPdfData(beleg, rechnungsbilder);
  const files = rechnungsbilder.bilder.map(({ bytes }, i) => ({ name: data.images[i]!.file, base64: Buffer.from(bytes).toString("base64") }));
  const stand = beleg.fassungen[0]?.createdAt ?? new Date(0);
  return client.renderPdf(
    { workspace: TEMPLATES, main: join(TEMPLATES, "bewirtungsbeleg.typ"), data: templateInputs(data, {}), files },
    tagFormat.format(stand),
  );
}
