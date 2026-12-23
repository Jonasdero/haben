import { tabTitel } from "../../lib/tab-titel.ts";
import {
  amountError,
  bareinnahmeText,
  bwaZeitraumText,
  cashBookTotals,
  CASH_BOOKINGS,
  cashBookingLabel,
  cashEntryLabel,
  formatEuro,
  isKapitalgesellschaft,
  kleinunternehmerImMonat,
  parseEuro,
  type BareinnahmeAngabe,
  type CashBooking,
  type WirtschaftsjahrEinstellung,
} from "@haben/core";
import { Link, createFileRoute, useNavigate, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useId, useState, type FormEvent } from "react";
import { z } from "zod/mini";
import { errorMessage, formatDate } from "../../lib/format.ts";
import { BareinnahmeFelder, bareinnahmeWahl } from "../../components/BareinnahmeFelder.tsx";
import { CashInvoiceFields } from "../../components/CashInvoiceFields.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import type { Notice } from "../../lib/use-action.ts";
import type { BankKostenwahl } from "./-bank-kostenstellen.tsx";
import { KasseKostenstellen } from "./-kasse-kostenstellen.tsx";
import { kindHint, type Mode } from "./-kasse-hinweis.ts";
import { NotizFeld } from "./-kasse-notiz.tsx";
import { KassenzeileText } from "./-kasse-zeile.tsx";
import { createCashEntryFn, createCashIncomeFn, createCashInvoiceEntryFn, getCashBook, reverseCashEntryFn } from "../../server/functions/cash.ts";
import { ConfirmDialog } from "../../components/ConfirmDialog.tsx";
import { GbrPartnerSelect } from "../../components/GbrPartnerSelect.tsx";
import { Field } from "../../components/Field.tsx";
import { Select } from "../../components/Select.tsx";
import { zeitraeume } from "../../components/Ledger.tsx";
import { JahrAuswahl, ZeitraumAuswahl, Zeitraumwahl } from "../../components/Zeitraumwahl.tsx";
import { artZuCode, codeZuArt, laufendesJahr, naheJahre, zeitraumSchritt } from "../../lib/jahre.ts";
import { kasseDateiAdresse, kasseWahl, kasseZeitraumFelder, type KasseWahl } from "../../lib/kasse-auswahl.ts";
import { menueGruppe } from "../../lib/menue-gruppe.ts";
import { DatumFeld } from "../../components/DatumFeld.tsx";
import { nachPruefung } from "../../lib/felder-pruefen.ts";

export const Route = createFileRoute("/_app/kasse")({
  validateSearch: z.object({
    ...kasseZeitraumFelder,
    /** Von der Rechnung aus: diese Rechnung bar kassieren */
    rechnung: z.optional(z.string()),
  }),
  loaderDeps: ({ search }) => ({ jahr: search.jahr, zeitraum: search.zeitraum }),
  loader: ({ deps, context }) => getCashBook({ data: kasseWahl(deps, context.wirtschaftsjahrBeginn).zeitraum }),
  head: () => ({ meta: [{ title: tabTitel("Kasse") }] }),
  component: CashPage,
});

type Data = Awaited<ReturnType<typeof getCashBook>>;

const KINDS = Object.keys(CASH_BOOKINGS) as CashBooking[];

/** Zeitraum und Jahr im Seitenkopf; die Pfeile blättern um den gewählten Zeitraum, auch über den Jahreswechsel */
function ZeitraumImKopf({ jahr, art, wj }: KasseWahl & { wj: WirtschaftsjahrEinstellung }) {
  const navigate = useNavigate();
  const ziel = (schritt: 1 | -1) => {
    const s = zeitraumSchritt({ jahr, code: artZuCode(art) }, schritt, wj);
    return s ? { label: s.label, link: { to: "/kasse" as const, search: { jahr: s.ziel.jahr, zeitraum: codeZuArt(s.ziel.code) } } } : null;
  };
  return (
    <Zeitraumwahl label="Zeitraum wählen" zurueck={ziel(-1)} vor={ziel(1)}>
      <ZeitraumAuswahl
        label="Zeitraum"
        wert={art}
        optionen={zeitraeume(jahr, wj.beginnMonat)}
        onWahl={(zeitraum) => void navigate({ to: "/kasse", search: { jahr, zeitraum } })}
      />
      <JahrAuswahl
        jahr={jahr}
        jahre={naheJahre(jahr, laufendesJahr(wj.beginnMonat))}
        wj={wj}
        onWahl={(j) => void navigate({ to: "/kasse", search: { jahr: j, zeitraum: art } })}
      />
    </Zeitraumwahl>
  );
}

function CashPage() {
  const data = Route.useLoaderData();
  const { wirtschaftsjahrBeginn, wirtschaftsjahr } = Route.useRouteContext();
  const wahl = kasseWahl(Route.useSearch(), wirtschaftsjahrBeginn);
  const zeitraum = bwaZeitraumText(data.zeitraum);
  const summen = cashBookTotals(data.entries);
  const [notice, setNotice] = useState<Notice>(null);

  return (
    <>
      <div className="page-head">
        <div>
          <div className="eyebrow">{menueGruppe("/kasse")}</div>
          <h1>Kassenbuch {zeitraum}</h1>
        </div>
        <div className="actions">
          <ZeitraumImKopf {...wahl} wj={wirtschaftsjahr} />
          <a className="btn" href={kasseDateiAdresse("csv", wahl)} download>
            CSV
          </a>
          <a className="btn" href={kasseDateiAdresse("pdf", wahl)} download>
            PDF
          </a>
        </div>
      </div>
      <p className="muted small" style={{ margin: 0, maxWidth: 760 }}>
        Das Kassenbuch führt dein Bargeld: Einnahmen, Ausgaben und den Bestand.
      </p>
      <p className="muted small" style={{ margin: 0, maxWidth: 760 }}>
        Bar bezahlte <Link to="/belege">Belege</Link> landen beim Buchen automatisch hier; Bareinnahmen auf <Link to="/rechnungen">Rechnungen</Link> und ohne
        Rechnung, {isKapitalgesellschaft(data.rechtsform) ? "Geld vom und an den Gesellschafter" : "Einlagen, Entnahmen"} und Geld von oder zur Bank trägst du
        ein. Einträge lassen sich nur stornieren, der Bestand darf nie negativ werden.
      </p>

      <div className="grid-3">
        <div className="card">
          <div className="kpi-label">Bestand heute</div>
          <div className="kpi-value">{formatEuro(data.current)}</div>
          <UngebuchteBelege {...data.unbookedDocuments} />
        </div>
        <div className="card">
          <div className="kpi-label">Bestand {zeitraum}</div>
          <div className="kpi-value" style={{ fontSize: 18 }}>
            {formatEuro(data.opening)} → {formatEuro(data.closing)}
          </div>
          <div className="small muted">Anfang → Ende des Zeitraums</div>
        </div>
        <div className="card">
          <div className="kpi-label">Einnahmen und Ausgaben {zeitraum}</div>
          <div className="kpi-value" style={{ fontSize: 18 }}>
            +{formatEuro(summen.income)} / −{formatEuro(summen.expense)}
          </div>
          <div className="small muted">
            {data.entries.length} {data.entries.length === 1 ? "Eintrag" : "Einträge"}
          </div>
        </div>
      </div>

      <div className="stack" style={{ gap: 16 }}>
        <CashForm data={data} onNotice={setNotice} />
        <NoticeBanner notice={notice} />
        <CashList data={data} onNotice={setNotice} />
      </div>
    </>
  );
}

/**
 * Ein bar bezahlter Beleg steht erst nach dem Buchen im Kassenbuch; bis dahin ist der Bestand höher als das Geld in der
 * Kasse. Belege, die auf den Kurs der Fremdwährung warten, stehen in der Liste unter „Gebucht“.
 */
function UngebuchteBelege({ open, waiting }: { open: number; waiting: number }) {
  const belege = (anzahl: number) => (anzahl === 1 ? "1 bar bezahlten Beleg" : `${anzahl} bar bezahlte Belege`);
  return (
    <>
      {open > 0 && (
        <div className="small muted">
          Ohne{" "}
          <Link to="/belege" search={{ status: "pruefen" }}>
            {belege(open)}
          </Link>
          , {open === 1 ? "der noch nicht gebucht ist" : "die noch nicht gebucht sind"}
        </div>
      )}
      {waiting > 0 && (
        <div className="small muted">
          Ohne{" "}
          <Link to="/belege" search={{ status: "gebucht" }}>
            {belege(waiting)}
          </Link>
          , {waiting === 1 ? "der auf den Umrechnungskurs wartet" : "die auf den Umrechnungskurs warten"}
        </div>
      )}
    </>
  );
}

function CashForm({ data, onNotice }: { data: Data; onNotice: (n: Notice) => void }) {
  const router = useRouter();
  const create = useServerFn(createCashEntryFn);
  const createForInvoice = useServerFn(createCashInvoiceEntryFn);
  const createIncome = useServerFn(createCashIncomeFn);
  const [gewaehlt, setSteuer] = useState<BareinnahmeAngabe | null>(null);
  const [kostenwahl, setKostenwahl] = useState<BankKostenwahl>({});
  const { rechnung } = Route.useSearch();
  const [kind, setKind] = useState<Mode>(rechnung ? "rechnung" : "einlage");
  const hintId = useId();
  const kindOptions: { value: Mode; label: string }[] = [
    ...KINDS.map((k) => ({ value: k, label: cashBookingLabel(k, data.rechtsform) })),
    { value: "rechnung", label: "Rechnung bar bezahlt" },
    { value: "einnahme", label: "Bareinnahme ohne Rechnung" },
  ];
  const [busy, setBusy] = useState(false);
  // Vorbelegt mit dem letzten Tag des gezeigten Zeitraums, bis jemand selbst ein Datum wählt
  const [eigenesDatum, setDate] = useState<string | null>(null);
  const date = eigenesDatum ?? [data.zeitraum.bis, data.today].sort()[0]!;
  // Stand am Ende des Monats der Bareinnahme, wie ihn der Server prüft; nach dem Ende von § 19 gilt er für Monate davor weiter
  const kleinunternehmer = kleinunternehmerImMonat(data.kleinunternehmer, date || data.today);
  const steuer = bareinnahmeWahl(gewaehlt, kleinunternehmer);
  /** Neu aufbauen nach dem Buchen: Die bar kassierte Rechnung ist danach womöglich nicht mehr offen */
  const [round, setRound] = useState(0);

  async function book(values: FormData, amount: number): Promise<string> {
    const text = String(values.get("text") ?? "").trim();
    if (kind === "einnahme") {
      const result = await createIncome({ data: { date, amount, text, steuer, ...kostenwahl } });
      return `Nr. ${result.number} gebucht: Bareinnahme über ${formatEuro(amount)}, ${bareinnahmeText(steuer)}.`;
    }
    if (kind !== "rechnung") {
      const result = await create({ data: { kind, date, amount, text, partnerNumber: Number(values.get("partnerNumber")) || undefined } });
      return `Nr. ${result.number} gebucht: ${cashBookingLabel(kind, data.rechtsform)} über ${formatEuro(amount)}.`;
    }
    const invoiceId = String(values.get("invoiceId") ?? "");
    const skonto = values.get("skonto") === "on";
    const invoice = data.openInvoices.find((i) => i.id === invoiceId);
    const number = invoice?.number ?? "";
    // Mehr als offen: Rechnung voll, der Rest als weitere Einnahme mit der gewählten Steuer (#455)
    if (invoice && amount > invoice.open) {
      const [behandlung, satz] = String(values.get("extraSteuer") ?? "").split(":");
      const extra = {
        amount: amount - invoice.open,
        steuer: { behandlung: behandlung as BareinnahmeAngabe["behandlung"], steuersatz: Number(satz) },
        text: String(values.get("extraText") ?? "").trim(),
        ...kostenwahl,
      };
      const result = await createForInvoice({ data: { invoiceId, date, amount: invoice.open, text, extra } });
      return `Nr. ${result.number} gebucht: Bareinnahme Rechnung ${number} über ${formatEuro(invoice.open)}, dazu ${formatEuro(extra.amount)} als weitere Einnahme (${bareinnahmeText(extra.steuer)}).`;
    }
    const result = await createForInvoice({ data: { invoiceId, date, amount, text, skonto } });
    return `Nr. ${result.number} gebucht: Bareinnahme Rechnung ${number} über ${formatEuro(amount)}${skonto ? ", Rest als Skonto ausgebucht" : ""}.`;
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = new FormData(form);
    const amount = parseEuro(String(values.get("amount") ?? ""));
    if (amount === null || amount <= 0) {
      onNotice({ tone: "danger", text: amountError("einen Betrag über 0") });
      return;
    }
    setBusy(true);
    onNotice(null);
    try {
      const text = await book(values, amount);
      await router.invalidate();
      form.reset();
      setKostenwahl({});
      setRound((r) => r + 1);
      const gezeigt = date >= data.zeitraum.von && date <= data.zeitraum.bis;
      onNotice({ tone: "ok", text: gezeigt ? text : `${text} Das Datum liegt außerhalb des gezeigten Zeitraums.` });
    } catch (error) {
      onNotice({ tone: "danger", text: errorMessage(error) });
    } finally {
      setBusy(false);
    }
  }

  function waehleArt(art: string) {
    setKind(art as Mode);
    // Die Kostenstellen gelten der einen Einnahme und gehen nicht auf die nächste Art über
    setKostenwahl({});
  }

  const kostenstellen = <KasseKostenstellen art={kind} kostenstellen={data.kostenstellen} wert={kostenwahl} onChange={setKostenwahl} />;

  return (
    <form noValidate className="card" onSubmit={nachPruefung(onSubmit)} aria-label="Kassenbuchung eintragen">
      <h2 style={{ margin: 0, fontSize: 16 }}>Eintragen</h2>
      <div className="form-grid">
        <Field label="Art" describedBy={hintId}>
          {(control) => <Select {...control} value={kind} options={kindOptions} onChange={waehleArt} />}
        </Field>
        <Field label="Datum">
          {(control) => <DatumFeld {...control} name="date" value={date} onChange={(wert) => setDate(wert)} max={data.today} required />}
        </Field>
        {kind === "rechnung" ? (
          <CashInvoiceFields
            key={round}
            invoices={data.openInvoices}
            preselected={rechnung}
            date={date}
            kleinunternehmer={kleinunternehmer}
            extraKostenstellen={kostenstellen}
          />
        ) : (
          <Field label="Betrag (€)">{(control) => <input {...control} name="amount" inputMode="decimal" placeholder="0,00" required />}</Field>
        )}
        {data.gbrPartners && (kind === "einlage" || kind === "entnahme") && <GbrPartnerSelect partners={data.gbrPartners} />}
        {kind === "einnahme" && <BareinnahmeFelder kleinunternehmer={kleinunternehmer} value={steuer} onChange={setSteuer} />}
        {kind === "einnahme" && kostenstellen}
        <NotizFeld kind={kind} rechtsform={data.rechtsform} key={kind === "einnahme" ? "notiz" : "text"} />
      </div>
      <p id={hintId} className="small muted" style={{ margin: 0 }}>
        {kindHint(kind, data.rechtsform)}
      </p>
      <div className="actions">
        <button type="submit" className="btn btn-primary" disabled={busy || (kind === "rechnung" && data.openInvoices.length === 0)}>
          Buchen
        </button>
      </div>
    </form>
  );
}

function CashList({ data, onNotice }: { data: Data; onNotice: (n: Notice) => void }) {
  const rolle = Route.useRouteContext().user.role;
  const router = useRouter();
  const reverse = useServerFn(reverseCashEntryFn);
  const [confirming, setConfirming] = useState<(typeof data.entries)[number] | null>(null);

  async function reverseNow(id: string) {
    try {
      const result = await reverse({ data: id });
      await router.invalidate();
      onNotice({ tone: "ok", text: `Storniert mit Nr. ${result.number}.` });
    } catch (error) {
      onNotice({ tone: "danger", text: errorMessage(error) });
    }
  }

  return (
    <section className="card" aria-label="Kassenbuch">
      <ConfirmDialog
        open={confirming !== null}
        title="Eintrag in der Kasse stornieren?"
        facts={
          confirming
            ? [
                { label: "Nummer", value: String(confirming.number) },
                { label: "Text", value: confirming.text },
                { label: "Betrag", value: `${confirming.amount > 0 ? "+" : ""}${formatEuro(confirming.amount)}`, strong: true },
              ]
            : undefined
        }
        confirmLabel="Stornieren"
        danger
        onConfirm={() => confirming && void reverseNow(confirming.id)}
        onClose={() => setConfirming(null)}
      >
        <p>Haben schreibt eine Gegenzeile mit neuer Nummer und heutigem Datum und bucht gegen.</p>
      </ConfirmDialog>
      {data.entries.length === 0 ? (
        <p className="muted" style={{ margin: 0 }}>
          Keine Einträge im gewählten Zeitraum; Bareinnahmen und Barausgaben trägst du oben im Formular „Eintragen“ ein.
        </p>
      ) : (
        <div className="table">
          <div className="table-row head cash-cols">
            <div>Nr.</div>
            <div>Datum</div>
            <div>Text</div>
            <div className="num">Betrag</div>
            <div className="num">Bestand</div>
            <div />
          </div>
          {data.entries.map((e) => (
            <div key={e.id} className="table-row cash-cols">
              <div className="mono small muted">{e.number}</div>
              <div className="small muted">{formatDate(e.date)}</div>
              <div style={{ minWidth: 0, overflowWrap: "anywhere" }}>
                <KassenzeileText zeile={e} rolle={rolle} />
                <span className="small muted" style={{ display: "block" }}>
                  {cashEntryLabel(e.kind, data.rechtsform)}
                  {e.partnerName && ` · ${e.partnerNumber} ${e.partnerName}`}
                  {e.invoiceNumber && ` ${e.invoiceNumber}`}
                  {e.taxTreatment && e.taxRate !== null && ` · ${bareinnahmeText({ behandlung: e.taxTreatment, steuersatz: e.taxRate })}`}
                  {e.recordedOn !== e.date && ` · erfasst am ${formatDate(e.recordedOn)}`}
                  {e.reversed && " · storniert"}
                </span>
              </div>
              <div className="num" style={{ fontWeight: 600, color: e.amount < 0 ? "var(--ink)" : "var(--accent-ink)" }}>
                {e.amount > 0 ? "+" : ""}
                {formatEuro(e.amount)}
              </div>
              <div className="num muted">{formatEuro(e.balance)}</div>
              <div style={{ justifySelf: "end" }}>
                {e.kind !== "beleg" && e.kind !== "import" && !e.reversesId && !e.reversed && (
                  <button type="button" className="btn btn-sm" onClick={() => setConfirming(e)} aria-label={`Nr. ${e.number} stornieren`}>
                    Stornieren
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
