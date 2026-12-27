import { and, desc, eq, sql } from "drizzle-orm";
import { kettenbefundeAnzahl, kettenbefundText, dateiBefund, dateienText, verwaisteDateienText } from "../../../lib/pruefbericht.ts";
import { formatDate } from "../../../lib/format.ts";
import { db, schema } from "../../db/index.ts";
import { baseUrl, berlinHour, escapeHtml, loadReminderSettings, MAIL_ACTOR, MailError, send } from "../mail/index.ts";
import { chainHead, checkIntegrity, fehlerGrund, formatPruefwert, type IntegrityReport } from "./integrity.ts";
import { vermerkeSeit } from "./befund-erklaerung.ts";
import type { AbgleichZeile } from "./abgleich.ts";

/** Wöchentliche Mail mit dem Prüfwert des Änderungsprotokolls; Versand und Protokoll über mail */

const WEEK = 7 * 24 * 60 * 60 * 1000;
const DAY = 24 * 60 * 60 * 1000;

/**
 * Ob das Audit-Log seit Eintrag seq mehr enthält als die Protokollzeilen der Prüfwert-Mails selbst und die
 * Momentaufnahmen der Liquidität (#2539), die der Zeitplaner jede Woche ohne Zutun anlegt
 */
async function changedSince(seq: number): Promise<boolean> {
  const [row] = await db
    .select({ seq: schema.auditLog.seq })
    .from(schema.auditLog)
    .where(
      sql`${schema.auditLog.seq} > ${seq} and ${schema.auditLog.tableName} <> 'liquidity_snapshots' and not (${schema.auditLog.tableName} = 'mail_log' and ${schema.auditLog.newValue} ->> 'kind' = 'pruefwert')`,
    )
    .limit(1);
  return row !== undefined;
}

/** Hash des Eintrags seq, null wenn es ihn nicht gibt */
async function rowHashAt(seq: number): Promise<string | null> {
  const [row] = await db.select({ hash: schema.auditLog.rowHash }).from(schema.auditLog).where(eq(schema.auditLog.seq, seq));
  return row ? row.hash.toString("hex") : null;
}

const zeitpunkt = new Intl.DateTimeFormat("de-DE", { dateStyle: "long", timeStyle: "short", timeZone: "Europe/Berlin" });

/** Der Platzbedarf verwaister Dateien steht auch bei anderen Befunden in der Mail. */
function dateienAbsatz(files: IntegrityReport["files"]): string {
  if (!files) return "";
  const erste = files.problems.slice(0, 3).map(dateiBefund).join("; ");
  const stand =
    files.problemCount === 0
      ? `${files.files} vorhanden und unverändert.`
      : `${dateienText(files.problemCount)} (${erste}${files.problemCount > 3 ? " …" : ""}).`;
  return [`Belegdateien (Prüfung vom ${zeitpunkt.format(files.at)}): ${stand}`, verwaisteDateienText(files, "hinweis")].filter(Boolean).join(" ");
}

type Vermerke = Awaited<ReturnType<typeof vermerkeSeit>>;

/**
 * Erklärte Befunde (#2267) stehen getrennt von neuen und lösen allein keinen Alarm aus. Jeder Vermerk seit der letzten Mail
 * steht einzeln da, auch ohne passenden Befund: So fällt einer auf, den jemand anders angelegt hat. Gibt es keinen, nennt die
 * Mail wie bei den Dateien drei, die neuesten zuerst.
 */
function erklaertAbsatz(erklaert: IntegrityReport["erklaert"], neu: Vermerke, ersteMail: boolean): { text: string; gekuerzt: boolean } {
  const einzeln = (liste: IntegrityReport["erklaert"]) =>
    liste.map((p) => `${kettenbefundText(p)} (erklärt am ${formatDate(p.erklaerung.am)} von ${p.erklaerung.von}: „${p.erklaerung.begruendung}“)`).join("; ");
  const anzahl = `${erklaert.length} ${erklaert.length === 1 ? "erklärter Befund" : "erklärte Befunde"}`;
  if (neu.length > 0) {
    const vermerke = `${neu.length} ${neu.length === 1 ? "Vermerk" : "Vermerke"}${ersteMail ? "" : " seit der letzten Mail"}: ${einzeln(neu)}.`;
    return { text: erklaert.length > 0 ? `${anzahl}. ${vermerke}` : vermerke, gekuerzt: erklaert.length > neu.length };
  }
  if (erklaert.length === 0) return { text: "", gekuerzt: false };
  const gekuerzt = erklaert.length > 3;
  const neueste = [...erklaert].sort((a, b) => b.erklaerung.nr - a.erklaerung.nr).slice(0, 3);
  return { text: `${anzahl}: ${einzeln(neueste)}${gekuerzt ? " …" : ""}.`, gekuerzt };
}

/**
 * Befunde der Mail: gescheiterte Prüfung (#1604), Prüfwert der letzten Mail, der nicht mehr passt (umgeschrieben),
 * Kette, Siegel, Sperren und Abgleich. Der Dateibericht steht für sich.
 */
function befundeDerWoche(
  report: IntegrityReport | null,
  fehler: string | null,
  umgeschrieben: { seq: number; jetzt: string | null; vorher: string | null } | null,
): string[] {
  return [
    ...(fehler ? [`Die Prüfung ist fehlgeschlagen: ${fehler.replace(/\.$/, "")}. Bitte im Log von Haben nachsehen.`] : []),
    ...(umgeschrieben
      ? [
          umgeschrieben.jetzt === null
            ? `Eintrag Nr. ${umgeschrieben.seq} aus der letzten Mail fehlt im Protokoll: Einträge wurden gelöscht oder ein älteres Backup eingespielt.`
            : `Eintrag Nr. ${umgeschrieben.seq} aus der letzten Mail hat jetzt einen anderen Hash (${umgeschrieben.jetzt} statt ${umgeschrieben.vorher}): Das Protokoll wurde nachträglich verändert und neu verkettet.`,
        ]
      : []),
    ...(report && report.problems.length > 0
      ? [
          `Prüfung von Kette, Siegeln und Sperren: ${kettenbefundeAnzahl(report)}. Die Datenbank wurde außerhalb von Haben verändert.`,
          ...report.problems.filter((problem) => problem.art === "sperre").map((problem) => `${problem.tabelle}: ${problem.befund}.`),
        ]
      : []),
    ...(report && report.abgleich.abweichungen.length > 0
      ? [
          `Abgleich im Journal: ${report.abgleich.abweichungen.length} ${report.abgleich.abweichungen.length === 1 ? "Abweichung" : "Abweichungen"} (${report.abgleich.abweichungen
            .slice(0, 3)
            .map((a) => `${a.zeitraum} ${a.posten}`)
            .join("; ")}${report.abgleich.abweichungen.length > 3 ? " …" : ""}).`,
        ]
      : []),
  ];
}

/** Betreff, Text und HTML der wöchentlichen Prüfwert-Mail */
function pruefwertNachricht({
  head,
  now,
  report,
  findings,
  mitBefund,
  erklaert,
  systemversand,
}: {
  head: NonNullable<Awaited<ReturnType<typeof chainHead>>>;
  now: Date;
  report: IntegrityReport | null;
  findings: string[];
  mitBefund: boolean;
  erklaert: { text: string; gekuerzt: boolean };
  systemversand: boolean;
}) {
  const pruefwert = formatPruefwert(head);
  const stand = zeitpunkt.format(now);
  const befund = [
    mitBefund
      ? findings.join(" ")
      : `Prüfung von Kette, Siegeln und Sperren: ${report?.erklaert.length ? "kein neuer Befund" : "unverändert"} (${report?.entries} Einträge, ${report?.seals} Siegel).`,
    erklaert.text,
    dateienAbsatz(report?.files ?? null),
    mitBefund || erklaert.gekuerzt ? `Einzelheiten unter ${baseUrl()}/einstellungen?bereich=betrieb` : "",
  ]
    .filter(Boolean)
    .join(" ");
  const intro = `Prüfwert des Änderungsprotokolls von Haben (${baseUrl()}), Stand ${stand}:`;
  const aufbewahren =
    "Bitte diese Mail aufbewahren, nicht nur auf dem Server von Haben. Mit dem Prüfwert lässt sich später zeigen, dass das Änderungsprotokoll und die festgeschriebenen Daten bis zu diesem Stand nicht nachträglich verändert wurden: in Haben unter Einstellungen › Prüfung und Betrieb › Änderungsprotokoll prüfen einfügen und vergleichen.";
  const hinweis =
    "Diese Mail kommt höchstens einmal pro Woche, wenn sich etwas geändert hat oder die Prüfung etwas findet. " +
    (systemversand ? "Versand über deinen Betreiber." : "Abschalten in den E-Mail-Einstellungen.");
  const triggerHints = report?.triggerHints.join("; ") ?? "";
  const text = [intro, "", pruefwert, "", befund, ...(triggerHints ? ["", triggerHints] : []), "", aufbewahren, "", hinweis].join("\n");
  const html = [
    `<p>${escapeHtml(intro)}</p>`,
    `<p><code>${escapeHtml(pruefwert)}</code></p>`,
    `<p>${escapeHtml(befund)}</p>`,
    ...(triggerHints ? [`<p>${escapeHtml(triggerHints)}</p>`] : []),
    `<p>${escapeHtml(aufbewahren)}</p>`,
    `<p><small>${escapeHtml(hinweis)}</small></p>`,
  ].join("\n");
  const subject = mitBefund ? `Haben: Änderungsprotokoll mit Befunden (Nr. ${head.seq})` : `Haben: Prüfwert des Änderungsprotokolls (Nr. ${head.seq})`;
  return { subject, text, html };
}

/** Prüfungen ohne Anlass für eine Mail höchstens einmal am Tag; im Prozess gemerkt */
let quietCheckAt = 0;

/**
 * Für den Scheduler: Schickt den Prüfwert des Audit-Logs (Kopf der Hash-Kette) einmal pro Woche an die Adresse
 * für Erinnerungen, damit er außerhalb des Servers liegt. Vorher prüft sie Kette und Siegel und vergleicht den
 * Prüfwert der letzten Mail mit dem Eintrag dieser Nummer. Gesendet wird, wenn sich etwas geändert hat oder die
 * Prüfung etwas findet; auch Manipulationen ohne neuen Eintrag fallen so auf. Ohne Anlass wird höchstens einmal am
 * Tag geprüft, nach einem Fehlschlag frühestens am nächsten Tag wieder gesendet.
 */
export async function runDuePruefwertMail(now = new Date(), zusatz?: () => Promise<AbgleichZeile[]>) {
  const settings = await loadReminderSettings();
  if (!settings?.pruefwertMail || berlinHour(now) < 7) return null;
  const [lastOk] = await db
    .select({ createdAt: schema.mailLog.createdAt, keys: schema.mailLog.reminderKeys })
    .from(schema.mailLog)
    .where(and(eq(schema.mailLog.kind, "pruefwert"), eq(schema.mailLog.ok, true)))
    .orderBy(desc(schema.mailLog.createdAt))
    .limit(1);
  if (lastOk && now.getTime() - lastOk.createdAt.getTime() < WEEK) return null;
  const [lastTry] = await db
    .select({ createdAt: schema.mailLog.createdAt })
    .from(schema.mailLog)
    .where(and(eq(schema.mailLog.kind, "pruefwert"), eq(schema.mailLog.ok, false)))
    .orderBy(desc(schema.mailLog.createdAt))
    .limit(1);
  if (lastTry && now.getTime() - lastTry.createdAt.getTime() < DAY) return null;
  if (now.getTime() - quietCheckAt < DAY) return null;
  const head = await chainHead();
  if (!head) return null;

  // Prüfwert der letzten Mail: Nummer und Hash
  const [lastSeqKey, lastHash] = lastOk?.keys ?? [];
  const lastSeq = Number(lastSeqKey);
  const known = lastOk !== undefined && Number.isInteger(lastSeq);
  const changed = !known || (await changedSince(lastSeq));
  const lastNow = known ? await rowHashAt(lastSeq) : null;
  const rewritten = known && lastHash !== undefined && lastNow !== lastHash;
  // Scheitert die Prüfung, geht die Mail trotzdem hinaus und nennt den Fehler: Ein Fehlschlag ist ein Befund, keine ruhige
  // Woche (#1604). Sonst bliebe die Mail aus, und nur das Log des Servers wüsste davon. Die Mail verweist auf das Log:
  // Dort steht der Fehler samt Stack, den der Scheduler sonst nur bei einer Ausnahme schreibt
  const { report, fehler } = await checkIntegrity(undefined, zusatz).then(
    (report) => ({ report, fehler: null }),
    (error: unknown) => {
      console.error("Prüfung für die Prüfwert-Mail", error);
      return { report: null, fehler: fehlerGrund(error) };
    },
  );
  const findings = befundeDerWoche(report, fehler, rewritten ? { seq: lastSeq, jetzt: lastNow, vorher: lastHash ?? null } : null);
  const mitBefund = findings.length > 0 || Boolean(report?.files?.problemCount);
  if (report && !changed && !mitBefund && !report.files?.orphanCount) {
    quietCheckAt = now.getTime();
    return null;
  }

  const erklaert = erklaertAbsatz(report?.erklaert ?? [], await vermerkeSeit(known ? lastSeq : 0), !known);
  const systemversand = "system" in settings;
  const { subject, text, html } = pruefwertNachricht({ head, now, report, findings, mitBefund, erklaert, systemversand });
  const result = await send(MAIL_ACTOR, {
    kind: "pruefwert",
    to: settings.reminderTo,
    systemversand,
    subject,
    text,
    html,
    reminderKeys: [String(head.seq), head.hash],
  });
  if (!result.ok) throw new MailError(`Prüfwert nicht gesendet: ${result.error}`);
  return {
    seq: head.seq,
    problems: report?.problems.length ?? 0,
    rewritten,
    fileProblems: report?.files?.problemCount ?? 0,
    ...(fehler ? { failed: true } : {}),
  };
}
