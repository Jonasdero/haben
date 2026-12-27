import { asc } from "drizzle-orm";
import { db, schema } from "../../db/index.ts";
import { csv, iso } from "./csv.ts";
import { kontaktFiles } from "./export-kontakte.ts";
import { costCentersFile } from "./export-kostenstellen.ts";
import type { ArchiveFile } from "./export-zip.ts";
import { listBetriebe } from "../kostenstellen/index.ts";
import { tagsOfContacts } from "../tags/index.ts";

// Stammdaten des Jahresarchivs: Kontakte, Bankkonten, Kostenstellen und Firma

const encoder = new TextEncoder();

/** Kontakte (aktueller Stand und Versionen), Bankkonten, Kostenstellen und Firmendaten */
export async function* masterDataFiles(
  year: number,
  company: typeof schema.company.$inferSelect | undefined,
  accounts: (typeof schema.bankAccounts.$inferSelect)[],
): AsyncGenerator<ArchiveFile> {
  const contacts = await db.select().from(schema.contacts).orderBy(asc(schema.contacts.name), asc(schema.contacts.id));
  // Tags (#2377) mit Komma getrennt, von A bis Z; ein Name enthält kein Komma (Prüfung tags_name). Neue Spalten stehen
  // hinten, damit ein Einlesen nach Spaltenposition weiter stimmt
  const tags = await tagsOfContacts(contacts.map((c) => c.id));
  yield {
    path: "stammdaten/kontakte.csv",
    content: csv(
      [
        "Kundennummer",
        "Name",
        "Adresszusatz",
        "Straße",
        "PLZ",
        "Ort",
        "Land",
        "E-Mail",
        "Telefon",
        "USt-IdNr.",
        "IBAN",
        "Leitweg-ID",
        "Rechnungsformat",
        "Version",
        "Archiviert",
        "Angelegt",
        "Geändert",
        "ID",
        "Tags",
      ],
      contacts.map((c) => [
        c.kundennummer,
        c.name,
        c.adresszusatz,
        c.strasse,
        c.plz,
        c.ort,
        c.land,
        c.email,
        c.telefon,
        c.ustId,
        c.iban,
        c.leitwegId,
        c.defaultFormat,
        c.version,
        iso(c.archivedAt),
        iso(c.createdAt),
        iso(c.updatedAt),
        c.id,
        (tags.get(c.id) ?? []).map((tag) => tag.name).join(", "),
      ]),
    ),
    compress: true,
  };
  yield* kontaktFiles(year);
  yield {
    path: "stammdaten/bankkonten.csv",
    content: csv(
      ["Name", "IBAN", "Angelegt", "ID"],
      accounts.map((a) => [a.name, a.iban, iso(a.createdAt), a.id]),
    ),
    compress: true,
  };
  yield await costCentersFile();
  // Ohne den Hash des Kalender-Tokens: der gehört zum Zugang, nicht zu den Stammdaten
  // Alle Betriebe mit Einkunftsart (#3924), auch ohne Kostenstelle: Gewerbesteuer gehört zum einzigen Gewerbebetrieb
  const betriebe = (await listBetriebe()).map(({ name, einkunftsart }) => ({ name, einkunftsart }));
  const firma = company && { ...company, calendarTokenHash: undefined, betriebe };
  yield { path: "stammdaten/firma.json", content: encoder.encode(`${JSON.stringify(firma, null, 2)}\n`), compress: true };
}
