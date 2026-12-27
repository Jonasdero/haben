import {
  bekannteLayoutOptionen,
  designWithDefaults,
  eingebautesLayout,
  LAYOUT_DOCUMENT_TYPES,
  type LayoutAssignment,
  type LetterheadDesignInput,
  letterheadDesignInputSchema,
  mailTemplateMapSchema,
  STANDARD_LAYOUT_ID,
} from "@haben/core";
import { eq, sql } from "drizzle-orm";
import { z } from "zod";
import { schema, type Tx } from "../../db/index.ts";
import { geprueft, mitBezeichnung } from "../../errors.ts";
import { putBackground } from "./background.ts";
import { bankverbindungProblem } from "./bankverbindungen.ts";
import { belegtexteSchema } from "./belegtexte.ts";
import { insertImportedLayout } from "./layout-uebernahme.ts";
import { artFor, type LayoutArt } from "./layouts.ts";
import { raenderPruefen } from "./letterhead.ts";
import { putLogo } from "./logo.ts";
import { mailSignaturSchema, markenAbsenderSchema } from "./markenprofil-versand.ts";
import { anzahlMarkenprofile, MAX_MARKENPROFILE, markenprofilSchema } from "./markenprofile.ts";
import { putFont } from "./schriften.ts";
import { genannt, UebernahmeError } from "./uebernahme.ts";

/*
 * Beleggestaltung aus der Einstellungsdatei einer anderen Instanz (#488): Schriften mit den Prüfungen des Hochladens, eigene
 * Layouts mit ihrer ID und die Markenprofile (#245) mit ihren Zuordnungen, Logo und Briefpapier. Die Dateien kommen als
 * Bytes, deren SHA-256 modules/instanzwechsel schon geprüft hat. Eine Datei vor Version 37 hat nur das Standardprofil und
 * Logo und Briefpapier daneben.
 */

const layoutSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  art: z.enum(["beleg", "mahnung"]),
  source: z.string(),
  schemaVersion: z.number().int(),
  packages: z.array(z.object({ name: z.string().max(200), version: z.string().max(40) })).max(100),
});

const refSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("eingebaut"), id: z.string() }),
  z.object({ kind: z.literal("eigen"), id: z.uuid() }),
]);

const profilSchema = z.object({
  id: z.uuid().optional(),
  name: z.string().trim().max(60),
  isDefault: z.boolean(),
  settings: z.looseObject({ layouts: z.partialRecord(z.enum(LAYOUT_DOCUMENT_TYPES), refSchema).default({}) }),
  // Ab Version 37 (#245); ältere Dateien haben keine Kontaktangaben am Profil
  brand: z.string().default(""),
  email: z.string().default(""),
  phone: z.string().default(""),
  website: z.string().default(""),
  bankverbindungId: z.uuid().nullable().default(null),
});

/** Absender, E-Mail-Vorlagen und Belegtexte (#245), ab Version 42, Signatur (#4021) ab Version 52; was fehlt, bleibt in dieser Instanz, wie es ist */
const versandSchema = z
  .object({ ...markenAbsenderSchema.shape, mailTemplates: mailTemplateMapSchema, mailSignature: mailSignaturSchema, belegtexte: belegtexteSchema })
  .partial();

type ProfilDatei = { logo: Uint8Array | null; background: Uint8Array | null };

export interface Gestaltung {
  profiles: readonly (ProfilDatei & Record<string, unknown>)[];
  /** Nur Dateien vor Version 37: Logo und Briefpapier des Standardprofils */
  logo: Uint8Array | null;
  background: Uint8Array | null;
  fonts: readonly { filename: string; bytes: Uint8Array }[];
  layouts: readonly unknown[];
}

/** Id eines Markenprofils der Datei → Id in dieser Instanz, für den Verweis am Kontakt */
export type ProfilIds = ReadonlyMap<string, string>;

export async function gestaltungUebernehmen(tx: Tx, gestaltung: Gestaltung): Promise<ProfilIds> {
  // Die Lizenz hat bestätigt, wer die Schrift in der anderen Instanz hochgeladen hat
  for (const { filename, bytes } of gestaltung.fonts) await mitBezeichnung(`Schrift ${filename}`, () => putFont(tx, { filename, data: bytes }));
  const arten = new Map<string, LayoutArt>();
  for (const raw of gestaltung.layouts) {
    const bezeichnung = `Layout ${genannt(raw, "name")}`;
    const layout = geprueft(layoutSchema, raw, bezeichnung);
    await mitBezeichnung(bezeichnung, () => insertImportedLayout(tx, layout));
    arten.set(layout.id, layout.art);
  }
  // Das Standardprofil zuerst: Ein weiteres Profil darf in der neuen Instanz nicht als erstes Standard werden
  const profile = [...gestaltung.profiles].sort((a, b) => Number(b.isDefault === true) - Number(a.isDefault === true));
  const ids = new Map<string, string>();
  for (const raw of profile) {
    const bezeichnung = raw.isDefault === true ? "Beleggestaltung" : `Markenprofil ${genannt(raw, "name")}`;
    const profil = geprueft(profilSchema, raw, bezeichnung);
    const versand = geprueft(versandSchema, raw, bezeichnung);
    const id = await mitBezeichnung(bezeichnung, () => profilUebernehmen(tx, profil, versand, arten));
    if (profil.id) ids.set(profil.id, id);
    if (raw.logo) await mitBezeichnung(`Logo: ${bezeichnung}`, () => putLogo(tx, raw.logo!, id));
    if (raw.background) await mitBezeichnung(`Briefpapier: ${bezeichnung}`, () => putBackground(tx, raw.background!, false, id));
  }
  // Vor Version 37: Logo und Briefpapier gehören zum Standardprofil
  const { logo, background } = gestaltung;
  if (logo) await mitBezeichnung("Logo", () => putLogo(tx, logo));
  if (background) await mitBezeichnung("Briefpapier", () => putBackground(tx, background));
  return ids;
}

/**
 * Ein Profil mit seinen Layouts: das Standardprofil ersetzt das dieser Instanz, ein weiteres das gleichen Namens (wie die
 * übrige Gestaltung); sonst kommt es mit seiner Id dazu, höchstens bis MAX_MARKENPROFILE (#3881)
 */
async function profilUebernehmen(
  tx: Tx,
  profil: z.infer<typeof profilSchema>,
  versand: z.infer<typeof versandSchema>,
  arten: ReadonlyMap<string, LayoutArt>,
): Promise<string> {
  const settings = einstellungen(profil, arten);
  const name = profil.name || "Standard";
  const angaben = {
    ...geprueft(markenprofilSchema.omit({ name: true, defaultKost1Id: true, defaultKost2Id: true }), profil, `Markenprofil ${name}`),
    ...versand,
  };
  if (await bankverbindungProblem(tx, angaben.bankverbindungId)) throw new UebernahmeError("Das Zahlungskonto des Markenprofils fehlt in der Datei.");
  const profiles = schema.letterheadProfiles;
  if (!profil.isDefault) {
    const [vorhanden] = await tx.select({ id: profiles.id, isDefault: profiles.isDefault }).from(profiles).where(sql`lower(${profiles.name}) = lower(${name})`);
    if (vorhanden?.isDefault) throw new UebernahmeError(`So heißt hier schon das Standardprofil; benenne eins von beiden um.`);
    if (vorhanden) {
      await tx
        .update(profiles)
        .set({ name, settings, ...angaben, updatedAt: new Date() })
        .where(eq(profiles.id, vorhanden.id));
      return vorhanden.id;
    }
    // In der Transaktion gezählt, damit die Profile derselben Datei mitzählen; ein Abbruch nimmt die ganze Übernahme zurück
    if ((await anzahlMarkenprofile(tx)) >= MAX_MARKENPROFILE) {
      throw new UebernahmeError(
        `Mehr als ${MAX_MARKENPROFILE} Markenprofile gehen nicht. Lösche hier unter Einstellungen › Beleggestaltung zuerst Profile, die du nicht brauchst; übernommen wurde nichts.`,
      );
    }
    const [row] = await tx
      .insert(profiles)
      .values({ ...(profil.id ? { id: profil.id } : {}), name, isDefault: false, settings, ...angaben })
      .returning({ id: profiles.id });
    return row!.id;
  }
  const [row] = await tx
    .insert(profiles)
    .values({ name, isDefault: true, settings, ...angaben })
    .onConflictDoUpdate({ target: profiles.isDefault, targetWhere: sql`${profiles.isDefault}`, set: { settings, ...angaben, updatedAt: new Date() } })
    .returning({ id: profiles.id });
  return row!.id;
}

function einstellungen(profil: z.infer<typeof profilSchema>, arten: ReadonlyMap<string, LayoutArt>) {
  // Vor Migration 0312 (#113) gab es accentFromLayout nicht, und das eingebaute Layout hieß „klassisch“
  const vor0312 = !("accentFromLayout" in profil.settings);
  const optionen = bisherigesLayout(geprueft(letterheadDesignInputSchema, profil.settings, "Beleggestaltung"), vor0312);
  raenderPruefen(optionen);
  const layouts: Partial<LayoutAssignment> = {};
  for (const type of LAYOUT_DOCUMENT_TYPES) {
    const ref = profil.settings.layouts[type];
    if (!ref) continue;
    if (vor0312 && ref.kind === "eingebaut" && ref.id === "klassisch") {
      layouts[type] = { kind: "eingebaut", id: STANDARD_LAYOUT_ID };
      continue;
    }
    // Wie assignLayout: ein eingebautes Layout aus dem Katalog oder ein eigenes der passenden Art aus derselben Datei
    if (ref.kind === "eingebaut" && !eingebautesLayout(ref.id)) throw new UebernahmeError(`Beleggestaltung: Das eingebaute Layout „${ref.id}“ gibt es nicht.`);
    if (ref.kind === "eigen" && arten.get(ref.id) !== artFor(type))
      throw new UebernahmeError(`Beleggestaltung: Das Layout für ${type} fehlt in der Datei oder passt nicht zur Belegart.`);
    layouts[type] = ref;
  }
  const changes = optionen.accent ? { ...optionen, accent: optionen.accent.toUpperCase() } : optionen;
  return designWithDefaults({ ...changes, layouts: { ...designWithDefaults(null).layouts, ...layouts } });
}

/**
 * Gestaltung aus einer Datei von vor Migration 0312 wie die Migration: das bisherige Layout (Klar in der Fassung
 * „Klassisch“), die bisherige Schrift (Vorgabe war IBM Plex Sans) und die eigene Akzentfarbe. Optionen nur aus dem Katalog.
 */
function bisherigesLayout(optionen: LetterheadDesignInput, vor0312: boolean): LetterheadDesignInput {
  const layoutOptions = bekannteLayoutOptionen(optionen.layoutOptions ?? {});
  if (!vor0312) return { ...optionen, layoutOptions };
  return { font: "plex-sans", ...optionen, accentFromLayout: false, layoutOptions: { ...layoutOptions, klar: { fassung: "klassisch" } } };
}
