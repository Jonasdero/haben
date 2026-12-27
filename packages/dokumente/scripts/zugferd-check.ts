// Erzeugt die ZUGFeRD-PDFs aller Beispielrechnungen, dazu eine Rechnung je Variante der eingebauten Layouts, und prüft sie
// mit dem Mustang-Validator (PDF/A-3 mit veraPDF, dazu das eingebettete factur-x.xml gegen Schema und Schematron von
// Factur-X).
// Aufruf: MUSTANG_JAR=… bun scripts/zugferd-check.ts [ausgabeverzeichnis]
import { execFile } from "node:child_process";
import { linkSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { DEFAULT_OPTIONS, EINGEBAUTE_LAYOUTS, layoutVarianten } from "@haben/core";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { BEISPIELRECHNUNGEN } from "../src/beispielrechnungen.ts";
import { buildEInvoice } from "../src/xml.ts";
import { briefpapierUnterlegen, pruefeBriefpapierPdf } from "../src/briefpapier-pdf.ts";
import { renderInvoicePdf } from "../src/pdf.ts";
import { sampleDocument } from "../src/samples.ts";

const run = promisify(execFile);
const jar = process.env.MUSTANG_JAR ?? "/var/tmp/mustang/Mustang-CLI.jar";
const outDir = process.argv[2] ?? join(tmpdir(), "haben-zugferd");
// Vier warme JVMs parallel (so viele Kerne hat der Runner); --action validateExpectValid prüft einen ganzen
// Unterordner in einer JVM, statt je PDF eine eigene JVM samt veraPDF und Schematron zu starten.
const PARALLEL = 4;

/** Die Uploadprüfung muss auf dem CI-Validator-Job die drei vereinbarten Problemfälle zurückweisen. */
async function pruefeAbgelehnteBriefpapiere(): Promise<void> {
  const ohneEingebetteteSchrift = await PDFDocument.create();
  ohneEingebetteteSchrift.addPage().drawText("Nicht eingebettet", { font: await ohneEingebetteteSchrift.embedFont(StandardFonts.Helvetica) });

  const cmyk = await PDFDocument.create();
  cmyk.addPage().node.addContentStream(cmyk.context.register(cmyk.context.stream(new TextEncoder().encode("/DeviceCMYK cs 0 0 0 1 scn"))));

  const formular = await PDFDocument.create();
  formular.addPage();
  formular.getForm().createTextField("name");

  const faelle = [
    ["nicht eingebettete Schrift", await ohneEingebetteteSchrift.save(), "Schrift ist nicht in das PDF eingebettet"],
    ["CMYK", await cmyk.save(), "CMYK-Farben"],
    ["Formularfeld", await formular.save(), "Formularfelder"],
  ] as const;
  for (const [label, pdf, grund] of faelle) {
    const pruefung = await pruefeBriefpapierPdf(pdf);
    if (pruefung.geeignet || !pruefung.gruende.some((eintrag) => eintrag.includes(grund))) {
      throw new Error(`Briefpapier mit ${label} wurde nicht aus dem erwarteten Grund abgelehnt: ${pruefung.gruende.join(" ")}`);
    }
  }
  console.log("Briefpapierprüfung lehnt nicht eingebettete Schriften, CMYK und Formularfelder ab");
}

await pruefeAbgelehnteBriefpapiere();

rmSync(outDir, { recursive: true, force: true });
mkdirSync(join(outDir, "reports"), { recursive: true });

const files: { name: string; file: string }[] = [];
for (const [name, doc] of Object.entries(BEISPIELRECHNUNGEN)) {
  if (doc.format !== "zugferd") continue;
  const { pdf } = await buildEInvoice(doc);
  const file = join(outDir, `${name}.pdf`);
  writeFileSync(file, pdf);
  files.push({ name, file });
  if (files.length === 1) {
    const briefpapier = renderInvoicePdf(sampleDocument());
    const pruefung = await pruefeBriefpapierPdf(briefpapier);
    if (!pruefung.geeignet) throw new Error(`Das Test-Briefpapier ist ungeeignet: ${pruefung.gruende.join(" ")}`);
    // Mit eigenem Rand neben dem Briefpapier (#665)
    const { pdf: schmal } = await buildEInvoice({ ...doc, backgroundPdf: briefpapier, options: { ...DEFAULT_OPTIONS, backgroundMarginRight: 55 } });
    const hinterlegt = await briefpapierUnterlegen(schmal, briefpapier);
    const briefpapierDatei = join(outDir, `${name}-briefpapier.pdf`);
    writeFileSync(briefpapierDatei, hinterlegt);
    files.push({ name: `${name}-briefpapier`, file: briefpapierDatei });
  }
}
// Jede Wahl, die die Gestaltung anbietet (#1953)
for (const layout of EINGEBAUTE_LAYOUTS) {
  for (const optionen of layoutVarianten(layout)) {
    const name = ["layout", layout.id, ...Object.values(optionen)].join("-");
    const file = join(outDir, `${name}.pdf`);
    writeFileSync(file, (await buildEInvoice({ ...sampleDocument(), layout: { id: layout.id, optionen } })).pdf);
    files.push({ name, file });
  }
}
// Mit Zahlungslink (#1912): zweiter QR-Code und Verweis im PDF
const mitLink = join(outDir, "zahlungslink.pdf");
const paymentLink = { vorlage: "https://paypal.me/mustermann/{betrag}{waehrung}", text: "Bezahlen per PayPal" };
writeFileSync(mitLink, (await buildEInvoice({ ...sampleDocument(), paymentLink })).pdf);
files.push({ name: "zahlungslink", file: mitLink });
console.log(`${files.length} ZUGFeRD-PDFs in ${outDir}`);

/** Bericht eines einzelnen PDFs; Mustang meldet ein ungültiges PDF auch über den Exit-Code, maßgeblich ist der Bericht */
async function validateOne(file: string): Promise<string> {
  try {
    return (await run("java", ["-jar", jar, "--disable-file-logging", "--action", "validate", "--source", file], { maxBuffer: 64 * 1024 * 1024 })).stdout;
  } catch (error) {
    const { stdout, stderr } = error as { stdout?: string; stderr?: string };
    return stdout || stderr || String(error);
  }
}

/** Prüft einen Ordner in einer JVM; true nur wenn Mustang mit Exit 0 und „Overall test result: valid“ endet */
async function validateBatch(dir: string): Promise<boolean> {
  try {
    const { stdout } = await run("java", ["-jar", jar, "--disable-file-logging", "--action", "validateExpectValid", "--directory", dir], {
      maxBuffer: 64 * 1024 * 1024,
    });
    return /Overall test result:\s*valid\b/.test(stdout);
  } catch {
    return false;
  }
}

const batchesDir = join(outDir, "_batches");
const batches = Array.from({ length: Math.min(PARALLEL, files.length) }, () => [] as { name: string; file: string }[]);
for (const [i, entry] of files.entries()) batches[i % batches.length]!.push(entry);

const rejected = await (async () => {
  try {
    const counts = await Promise.all(
      batches.map(async (batch, i) => {
        const dir = join(batchesDir, String(i));
        mkdirSync(dir, { recursive: true });
        for (const { name, file } of batch) linkSync(file, join(dir, `${name}.pdf`));
        if (await validateBatch(dir)) {
          for (const { name } of batch) console.log(`GÜLTIG   ${name}`);
          return 0;
        }
        // Nur bei einem Befund im Stapel Einzelberichte je Datei sequenziell ziehen (höchstens PARALLEL JVMs gleichzeitig)
        const results: boolean[] = [];
        for (const { name, file } of batch) {
          const report = await validateOne(file);
          writeFileSync(join(outDir, "reports", `${name}.xml`), report);
          const valid = /<summary status="valid"\s*\/>/.test(report);
          console.log(`${valid ? "GÜLTIG  " : "UNGÜLTIG"} ${name}`);
          if (!valid) {
            for (const [message] of report.matchAll(/<(error|exception)\b[\s\S]*?<\/\1>/g)) console.log(`    ${message.replace(/\s+/g, " ")}`);
          }
          results.push(valid);
        }
        return results.filter((valid) => !valid).length;
      }),
    );
    return counts.reduce((sum, n) => sum + n, 0);
  } finally {
    rmSync(batchesDir, { recursive: true, force: true });
  }
})();

if (rejected > 0) {
  console.error(`${rejected} von ${files.length} PDFs ungültig; Berichte in ${join(outDir, "reports")}`);
  process.exit(1);
}
console.log("Alle PDFs gültig");
