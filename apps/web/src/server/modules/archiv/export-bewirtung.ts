import { hospitalityByDocument, hospitalityVoucherFile, type HospitalityVersion } from "../belege/index.ts";
import { csv, type CsvValue, iso, money } from "./csv.ts";
import type { ArchiveFile } from "./export-zip.ts";

/*
 * Angaben zur Bewirtung im Jahresarchiv (#4055): je Beleg der Bewirtungsbeleg als PDF und alle Fassungen als CSV. Die
 * Fassungen stehen neben dem versiegelten Beleg; ohne eigene Datei wäre eine Ergänzung nach dem Buchen im Archiv nicht
 * nachvollziehbar.
 */

const HEADER = [
  "Beleg",
  "Zeitpunkt",
  "Person",
  "Bestätigt",
  "Nach dem Buchen",
  "Anlass",
  "Teilnehmer",
  "Ort",
  "Tag",
  "Höhe",
  "Trinkgeld",
  "Währung",
  "Bewirtungsbeleg",
  "Beleg-ID",
];

export interface BelegImArchiv {
  id: string;
  lockedAt: Date | null;
  /** Pfad der Belegdatei; auch wenn die Datei fehlt, trägt der Bewirtungsbeleg ihren Namen */
  path: string;
}

export async function* hospitalityFiles(belege: readonly BelegImArchiv[], problems: string[]): AsyncGenerator<ArchiveFile> {
  const angaben = await hospitalityByDocument(belege.map((b) => b.id));
  if (angaben.size === 0) return;
  const zeilen: CsvValue[][] = [];
  for (const beleg of belege) {
    const fassungen = angaben.get(beleg.id);
    if (!fassungen) continue;
    const pfad = beleg.path.replace(/^belege\/(.*)\.[^.]+$/, "belege/bewirtung/$1.pdf");
    const pdf = await erzeugen(beleg.id, problems);
    if (pdf) yield { path: pfad, content: pdf, compress: false };
    zeilen.push(...fassungen.toReversed().map((fassung) => zeile(beleg, fassung, pdf ? pfad : "")));
  }
  yield { path: "belege/bewirtung.csv", content: csv(HEADER, zeilen), compress: true };
}

/** Ohne die Meldung des Fehlers: Sie könnte Teilnehmer nennen */
async function erzeugen(id: string, problems: string[]): Promise<Uint8Array | null> {
  try {
    const beleg = await hospitalityVoucherFile(id);
    if (beleg && !beleg.vollstaendig) problems.push(`Beleg ${id}: Im Bewirtungsbeleg fehlt die Abbildung der Rechnung. Ihre Datei liegt im Ordner belege.`);
    return beleg?.pdf ?? null;
  } catch {
    problems.push(`Beleg ${id}: Der Bewirtungsbeleg ließ sich nicht erzeugen. Die Angaben stehen in belege/bewirtung.csv.`);
    return null;
  }
}

const zeile = (beleg: BelegImArchiv, f: HospitalityVersion, pdf: string): CsvValue[] => [
  beleg.path,
  iso(f.createdAt),
  f.createdByName,
  f.confirmed ? "ja" : "nein",
  beleg.lockedAt && f.createdAt > beleg.lockedAt ? "ja" : "nein",
  f.occasion,
  f.participants.join("; "),
  f.place,
  f.day,
  money(f.gross),
  money(f.tip),
  f.currency,
  pdf,
  beleg.id,
];
