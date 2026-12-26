import { bilanzsumme, beschlussErgebnis, type Gesellschafterbeschluss, type Abschluss, type Kontenrahmen } from "@haben/core";
import { buildGesellschafterbeschlussPdf, companyFilename } from "@haben/dokumente";
import { asc, desc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { ABSCHLUSS_NICHT_BESTAETIGT } from "../../../lib/jahresabschluss.ts";
import { withActor } from "../../db/actor.ts";
import { db, schema, type Tx } from "../../db/index.ts";
import { UserError } from "../../errors.ts";
import { attachmentFileProblem, storeAttachmentFile, type AttachmentFile } from "../../pdf-anhang.ts";
import { loadFile, sha256Of } from "../../storage.ts";
import { loadCompany, wirtschaftsjahrDerFirma } from "../stammdaten/index.ts";
import { jahresabschluss } from "../jahresabschluss/index.ts";
import { kapgErklaerungAngaben } from "../koerperschaft/index.ts";
import { beschlussZahlenFehler, beschlussZahlenPruefwert } from "./beschluss-pruefwert.ts";

export class BeschlussError extends UserError {}
const text = z.string().trim().min(1, "Bitte alle Angaben zur Beschlussfassung ausfüllen.").max(200);
export const beschlussInputSchema = z.object({
  year: z.number().int().min(2000).max(2100),
  gesellschafter: text,
  ort: text,
  datum: z.iso.date(),
  fassungDatum: z.iso.date(),
  fassungBezeichnung: text,
  alleinigerGesellschafter: z.literal(true, { error: "Bitte bestätigen, dass du alleiniger Gesellschafter bist." }),
  geprueft: z.literal(true, { error: "Bitte den vollständigen Jahresabschluss und den Ergebnisvortrag prüfen." }),
});
export const beschlussUploadSchema = z.object({
  id: z.uuid(),
  unterschrieben: z.literal(true, { error: "Bitte bestätigen, dass das Protokoll unterschrieben ist und zu dieser Vorlage gehört." }),
  note: z.string().trim().max(500).default(""),
});

/** Vorlagen und alle unterschriebenen Fassungen; kein späterer Upload verdeckt einen früheren. */
export async function beschlussStand(year: number) {
  const [vorlagen, dateien, eigentuemer, firma] = await Promise.all([
    db
      .select()
      .from(schema.shareholderResolutions)
      .where(eq(schema.shareholderResolutions.year, year))
      .orderBy(desc(schema.shareholderResolutions.createdAt), desc(schema.shareholderResolutions.id)),
    db
      .select({ file: schema.shareholderResolutionFiles })
      .from(schema.shareholderResolutionFiles)
      .innerJoin(schema.shareholderResolutions, eq(schema.shareholderResolutionFiles.resolutionId, schema.shareholderResolutions.id))
      .where(eq(schema.shareholderResolutions.year, year))
      .orderBy(asc(schema.shareholderResolutionFiles.createdAt), asc(schema.shareholderResolutionFiles.id)),
    kapgErklaerungAngaben(year),
    loadCompany(),
  ]);
  const anteile = eigentuemer.angaben.anteilseigner;
  const allein = anteile.length === 1 && anteile[0]!.anteil === 10_000;
  return {
    vorlagen: vorlagen.map((v) => ({ ...v, dateien: dateien.filter((f) => f.file.resolutionId === v.id).map((f) => f.file) })),
    gesellschafter: allein ? anteile[0]!.name : "",
    ort: firma.sitz || firma.ort,
    hinweis:
      anteile.length > 0 && !allein
        ? "Diese Vorlage ist für eine GmbH mit genau einem Gesellschafter. Die gespeicherten Beteiligungen passen dazu nicht."
        : null,
  };
}

/** Datum der neuesten Vorlage mit unterschriebener Ablage; weitere Scans älterer Vorlagen ändern es nicht. */
export async function beschlussFeststellung(year: number, report: Abschluss, kontenrahmen: Kontenrahmen) {
  const [vorlage] = await db
    .select({ snapshot: schema.shareholderResolutions.snapshot })
    .from(schema.shareholderResolutions)
    .innerJoin(schema.shareholderResolutionFiles, eq(schema.shareholderResolutionFiles.resolutionId, schema.shareholderResolutions.id))
    .where(eq(schema.shareholderResolutions.year, year))
    .orderBy(desc(schema.shareholderResolutions.createdAt), desc(schema.shareholderResolutions.id))
    .limit(1);
  const fehler = vorlage ? beschlussZahlenFehler(vorlage.snapshot, report, kontenrahmen) : null;
  return { datum: fehler ? null : (vorlage?.snapshot.datum ?? null), fehler };
}

async function gepruefterAbschluss(year: number, heute: string, tx: Tx) {
  const abschluss = await jahresabschluss(year, heute, tx);
  if (!abschluss.kapitalgesellschaft || abschluss.rechtsform !== "gmbh")
    throw new BeschlussError("Diese Beschlussvorlage ist für eine Einpersonen-GmbH vorgesehen.");
  if (!abschluss.status) throw new BeschlussError("Schließe das Jahr in Haben nach der fachlichen Prüfung zuerst ab.");
  if (!abschluss.status.intact) throw new BeschlussError(ABSCHLUSS_NICHT_BESTAETIGT);
  const fehler = abschluss.issues.filter((i) => i.tone === "fehler");
  if (fehler.length) throw new BeschlussError(fehler.map((i) => i.text).join(" "));
  const [geschlossen] = await tx.select().from(schema.yearClosings).where(eq(schema.yearClosings.year, year));
  return { abschluss, geschlossen: geschlossen! };
}

/** Die Vorlage bestätigt noch keine Beschlussfassung. Der Snapshot und die ausgegebenen PDF-Bytes bleiben unverändert. */
export async function erstelleBeschluss(actor: string, raw: z.input<typeof beschlussInputSchema>, heute: string): Promise<string> {
  const parsed = beschlussInputSchema.safeParse(raw);
  if (!parsed.success) throw new BeschlussError(parsed.error.issues[0]!.message);
  const input = parsed.data;
  // Nach dem Geschäftsjahr: nach dem Abschlussstichtag, dem Ende des Wirtschaftsjahres
  const stichtag = wirtschaftsjahrDerFirma(await loadCompany(), input.year).bis;
  if (input.datum <= stichtag || input.datum > heute)
    throw new BeschlussError("Der Beschlusstag muss nach dem Geschäftsjahr liegen und darf nicht in der Zukunft liegen.");
  if (input.fassungDatum <= stichtag || input.fassungDatum > input.datum)
    throw new BeschlussError("Die Abschlussfassung muss nach dem Geschäftsjahr und spätestens am Beschlusstag erstellt sein.");
  return withActor(actor, async (tx) => {
    await tx.execute(sql`select haben_lock_audit_chain()`);
    const { abschluss, geschlossen } = await gepruefterAbschluss(input.year, heute, tx);
    const firma = await loadCompany(tx);
    const anteile = (await kapgErklaerungAngaben(input.year, tx)).angaben.anteilseigner;
    if (anteile.length && (anteile.length !== 1 || anteile[0]!.anteil !== 10_000 || anteile[0]!.name !== input.gesellschafter)) {
      throw new BeschlussError("Der Alleingesellschafter stimmt nicht mit den gespeicherten Beteiligungen überein.");
    }
    const snapshot: Gesellschafterbeschluss = {
      version: 1,
      year: input.year,
      firma: { name: firma.name, sitz: firma.sitz || firma.ort, registergericht: firma.registergericht, registernummer: firma.registernummer },
      gesellschafter: input.gesellschafter,
      ort: input.ort,
      datum: input.datum,
      fassungDatum: input.fassungDatum,
      fassungBezeichnung: input.fassungBezeichnung,
      abschlussPruefwert: geschlossen.digest,
      abschlussZahlenPruefwert: beschlussZahlenPruefwert(input.year, abschluss.report, abschluss.kontenrahmen),
      bilanzsumme: bilanzsumme(abschluss.report),
      ...beschlussErgebnis(abschluss.report, abschluss.kontenrahmen),
    };
    if (Object.values(snapshot.firma).some((s) => !s.trim()))
      throw new BeschlussError("Bitte Firma, Sitz, Registergericht und Registernummer in den Firmendaten ergänzen.");
    // Der Name wird mit der Vorlage gespeichert und bleibt; frühere Vorlagen heißen weiter ohne Betrieb (#2535)
    const filename = companyFilename(`Gesellschafterbeschluss-${input.year}`, snapshot.firma.name, "pdf");
    const stored = await storeAttachmentFile(tx, { bytes: buildGesellschafterbeschlussPdf(snapshot), filename });
    const [row] = await tx
      .insert(schema.shareholderResolutions)
      .values({ year: input.year, snapshot, ...stored })
      .returning({ id: schema.shareholderResolutions.id });
    return row!.id;
  });
}

/** Die Unterschrift wird vom Nutzer bestätigt, nicht von Haben erkannt. Erneutes Hochladen braucht eine Erläuterung. */
export async function beschlussUnterschrift(actor: string, raw: z.input<typeof beschlussUploadSchema>, file: AttachmentFile, heute: string): Promise<void> {
  const parsed = beschlussUploadSchema.safeParse(raw);
  if (!parsed.success) throw new BeschlussError(parsed.error.issues[0]!.message);
  const problem = attachmentFileProblem(file);
  if (problem) throw new BeschlussError(problem);
  const input = parsed.data;
  await withActor(actor, async (tx) => {
    await tx.execute(sql`select haben_lock_audit_chain()`);
    const [vorlage] = await tx.select().from(schema.shareholderResolutions).where(eq(schema.shareholderResolutions.id, input.id));
    if (!vorlage) throw new BeschlussError("Beschlussvorlage nicht gefunden.");
    const { abschluss, geschlossen } = await gepruefterAbschluss(vorlage.year, heute, tx);
    if (geschlossen.digest !== vorlage.snapshot.abschlussPruefwert) throw new BeschlussError("Die Vorlage gehört nicht mehr zum Jahresabschluss.");
    const zahlenFehler = beschlussZahlenFehler(vorlage.snapshot, abschluss.report, abschluss.kontenrahmen);
    if (zahlenFehler) throw new BeschlussError(zahlenFehler);
    const vorher = await tx.select().from(schema.shareholderResolutionFiles).where(eq(schema.shareholderResolutionFiles.resolutionId, input.id));
    const hash = sha256Of(file.bytes);
    if (hash === vorlage.sha256) throw new BeschlussError("Das ist die unveränderte Vorlage. Bitte das unterschriebene Protokoll auswählen.");
    if (vorher.some((f) => f.sha256 === hash)) throw new BeschlussError("Diese Datei ist bereits abgelegt.");
    if (vorher.length && !input.note) throw new BeschlussError("Bitte erläutern, warum eine weitere unterschriebene Fassung abgelegt wird.");
    const stored = await storeAttachmentFile(tx, file);
    await tx.insert(schema.shareholderResolutionFiles).values({ resolutionId: input.id, note: input.note, ...stored });
  });
}

/** Abruf ausschließlich über Datensatz-ID; der Dateispeicher prüft den Inhalt gegen seinen Hash. */
export async function beschlussDatei(id: string, art: "vorlage" | "unterschrift") {
  const table = art === "vorlage" ? schema.shareholderResolutions : schema.shareholderResolutionFiles;
  const [file] = await db.select({ filename: table.filename, sha256: table.sha256 }).from(table).where(eq(table.id, id));
  return file ? { filename: file.filename, bytes: await loadFile(file.sha256) } : null;
}
