import { bewirtungsbetraege, bewirtungsstand, hatBewirtung } from "@haben/core";
import { type Bewirtungsbeleg, buildBewirtungsbelegPdf, companyFilename, createRenderClient, type Rechnungsbilder } from "@haben/dokumente";
import { eq } from "drizzle-orm";
import { db, schema } from "../../db/index.ts";
import { loadFile } from "../../storage.ts";
import { loadCompany } from "../stammdaten/index.ts";
import { hospitalityVersions } from "./bewirtung.ts";
import { flaecheErlaubt } from "./bildflaeche.ts";
import { pdfToPageImages } from "./pdf-pages.ts";
import { loadPositionen } from "./positionen.ts";

/*
 * Bewirtungsbeleg (#4055): die Angaben zur Bewirtung mit der Rechnung in einem PDF, zum Ausdrucken und im Jahresarchiv. Er
 * entsteht bei jedem Abruf aus den gespeicherten Fassungen; gebucht und versiegelt bleibt der Beleg mit seiner Datei.
 */

/** Eine Rechnung vom Restaurant hat ein, zwei Seiten; ein langes PDF bleibt als Datei in Haben */
const MAX_SEITEN = 10;
/** Längere Seite in Pixeln: A4 mit rund 170 dpi, auch gedruckt lesbar */
const SEITE_PIXEL = 2000;
const BILDER: Partial<Record<string, "png" | "jpg" | "webp">> = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" };

const NICHT_ABGEBILDET = "Die Rechnung lässt sich hier nicht abbilden. Bewahr ihre Datei zusammen mit diesem Blatt auf.";
const HINWEISE: Partial<Record<string, string>> = {
  "application/xml": "Die Rechnung ist eine E-Rechnung (XML) und hier nicht abgebildet. Bewahr ihre Datei zusammen mit diesem Blatt auf.",
  "image/heic": "Das Foto der Rechnung ist im Format HEIC und hier nicht abgebildet. Bewahr seine Datei zusammen mit diesem Blatt auf.",
};

// Eigener Render-Prozess: Fotos und Seitenbilder brauchen länger als die Vorschau der Editoren und hielten sie auf. Er
// endet kurz nach dem letzten Beleg, denn „haben export“ wartet auf ihn
const renderer = createRenderClient({ timeoutMs: 30_000, idleMs: 5_000 });

/** `gescheitert`: Die Rechnung hätte sich abbilden lassen sollen; HEIC und XML gehören nicht dazu */
interface Abbildung extends Rechnungsbilder {
  gescheitert?: true;
}

const GESCHEITERT: Abbildung = { bilder: [], hinweis: NICHT_ABGEBILDET, gescheitert: true };

/** Seiten der Rechnung als Bilder; was nicht abzubilden ist, sagt der Hinweis */
export async function rechnungsbilder(bytes: Uint8Array, mimeType: string): Promise<Abbildung> {
  const format = BILDER[mimeType];
  if (format) return flaecheErlaubt(bytes, format) ? { bilder: [{ bytes, format }], hinweis: null } : GESCHEITERT;
  if (mimeType !== "application/pdf") return { bilder: [], hinweis: HINWEISE[mimeType] ?? NICHT_ABGEBILDET };
  try {
    const { pages, truncated } = await pdfToPageImages(bytes, MAX_SEITEN, SEITE_PIXEL);
    const bilder = pages.map((seite) => ({ bytes: seite, format: "png" as const }));
    return { bilder, hinweis: truncated ? `Abgebildet sind die ersten ${MAX_SEITEN} Seiten der Rechnung.` : null };
  } catch {
    return GESCHEITERT;
  }
}

const ladeRechnungsbilder = async (sha256: string, mimeType: string): Promise<Abbildung> => rechnungsbilder(await loadFile(sha256), mimeType);

/** Setzt das PDF; ein Bild, das Typst nicht lesen kann, soll die Angaben nicht verhindern */
async function setzen(beleg: Bewirtungsbeleg, abbildung: Abbildung): Promise<{ pdf: Uint8Array; vollstaendig: boolean }> {
  const ohneBild = async () => ({ pdf: await buildBewirtungsbelegPdf(renderer, beleg, GESCHEITERT), vollstaendig: false });
  if (abbildung.gescheitert) return ohneBild();
  try {
    return { pdf: await buildBewirtungsbelegPdf(renderer, beleg, abbildung), vollstaendig: true };
  } catch (error) {
    if (abbildung.bilder.length === 0) throw error;
    return ohneBild();
  }
}

/** Bewirtungsbeleg eines Belegs; null ohne Angaben oder ohne Position der Bewirtung. `vollstaendig` nein: ohne Abbildung der Rechnung */
export async function hospitalityVoucherFile(documentId: string): Promise<{ pdf: Uint8Array; filename: string; vollstaendig: boolean } | null> {
  const c = schema.documentCancellations;
  const [zeile] = await db
    .select({ doc: schema.documents, storniert: c.createdAt })
    .from(schema.documents)
    .leftJoin(c, eq(c.documentId, schema.documents.id))
    .where(eq(schema.documents.id, documentId));
  const a = schema.documentAmounts;
  const [fassungen, positionen, amounts] = await Promise.all([
    hospitalityVersions(documentId),
    loadPositionen(documentId),
    db.select().from(a).where(eq(a.documentId, documentId)),
  ]);
  const [jetzt] = fassungen;
  if (!zeile || !jetzt || !hatBewirtung(positionen)) return null;

  const { doc, storniert } = zeile;
  const firma = await loadCompany();
  const betraege = bewirtungsbetraege(positionen, { ...doc, amounts });
  const beleg: Bewirtungsbeleg = {
    firma,
    rechnung: { aussteller: doc.supplierName, nummer: doc.invoiceNumber, datum: doc.documentDate, datei: doc.filename, sha256: doc.sha256 },
    angaben: jetzt,
    betraege,
    stand: bewirtungsstand(fassungen, betraege),
    fassungen: fassungen.map(({ createdAt, createdByName, confirmed }) => ({ createdAt, person: createdByName, confirmed })),
    gebucht: doc.lockedAt,
    storniert,
  };
  const { pdf, vollstaendig } = await setzen(beleg, await ladeRechnungsbilder(doc.sha256, doc.mimeType).catch(() => GESCHEITERT));
  // Nur die Kennung: Eine Meldung des Setzers könnte Teilnehmer nennen
  if (!vollstaendig) console.warn("Bewirtungsbeleg ohne Abbildung der Rechnung", { documentId });
  const stem = ["Bewirtungsbeleg", jetzt.day ?? doc.documentDate, doc.supplierName].filter(Boolean).join("-");
  return { pdf, filename: companyFilename(stem, firma.name, "pdf"), vollstaendig };
}
