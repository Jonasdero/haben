import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useId, useState, type FormEvent } from "react";
import { defaultFetchFrom, fetchFromFields, storedFetchFrom } from "../lib/bank-connect.ts";
import { errorMessage, formatDate } from "../lib/format.ts";
import { useSubmitCheck } from "../lib/use-submit-check.ts";
import type { getBankOverview } from "../server/functions/bank.ts";
import { connectFints, disconnectFints, syncFints } from "../server/functions/fints.ts";
import { useHeute } from "../lib/heute.ts";
import { ConfirmDialog } from "./ConfirmDialog.tsx";
import { DatumFeld } from "./DatumFeld.tsx";
import { Field } from "./Field.tsx";
import { type Offen, type Schritt, SchrittForm, useAntwort } from "./FintsSchritt.tsx";
import { NewTabLink } from "./NewTabLink.tsx";
import { type Meldung, MeldungsListe, useMeldungen } from "./MeldungsListe.tsx";

/*
 * Kontoabruf über FinTS (#654) auf der Bankseite: Verbinden mit Bankleitzahl, FinTS-Adresse, Anmeldename und PIN,
 * dann die Schritte aus FintsSchritt.tsx, die Verbindungen mit „Jetzt abrufen“, „Zugang ändern“ und „Trennen“.
 */

type Fints = Awaited<ReturnType<typeof getBankOverview>>["fints"];
type Verbindung = Fints["connections"][number];
/** Offener Schritt der Bank beim Verbinden („neu“) oder an der Zeile einer Verbindung (ihre ID); die Bankseite führt ihn */
export type FintsOffen = { fuer: string; schritt: Offen } | null;

/**
 * Was die Bankseite für FinTS führt, damit der Dialog „Wie verbinden?“ es kennt (#1951): Formular „Über FinTS verbinden“ offen
 * (verbinden) samt Vorlage von „Zugang ändern“, offener Schritt der Bank und die Zeile mit laufender Anfrage (busy: ihre ID
 * beim Abruf, `x-<ID>` beim Trennen). Zugeklappt und mit neuVerbinden („Bank hinzufügen › FinTS“) gilt keine Vorlage mehr.
 * alleLaeuft gilt für den ganzen Durchgang von „Alle abrufen“, auch solange er noch nicht bei FinTS ist (#3863)
 */
export function useFintsZustand() {
  const [verbinden, setFormular] = useState(false);
  const [vorlage, setVorlage] = useState<Verbindung | null>(null);
  const [offen, setOffen] = useState<FintsOffen>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [alleLaeuft, setAlleLaeuft] = useState(false);
  const setVerbinden = (v: boolean) => {
    if (!v) setVorlage(null);
    setFormular(v);
  };
  const neuVerbinden = () => {
    setVorlage(null);
    setFormular(true);
  };
  return { verbinden, setVerbinden, vorlage, setVorlage, neuVerbinden, offen, setOffen, busy, setBusy, alleLaeuft, setAlleLaeuft };
}
export type FintsZustand = ReturnType<typeof useFintsZustand>;

export const FINTS_ANLEITUNG = "https://github.com/Speicherstadt/haben/blob/main/docs/installation-anbindungen.md#kontoabruf-über-fints";

/** Name mit den letzten vier Ziffern der IBAN; neue Konten tragen sie schon im Namen („Testbank Girokonto …2051“) */
const kontoName = (a: { name: string; iban: string }) => (a.name.endsWith(a.iban.slice(-4)) ? a.name : `${a.name} …${a.iban.slice(-4)}`);

/**
 * Name einer Verbindung im Grund gesperrter Knöpfe und in Meldungen. Heißt eine andere Bank genauso, etwa bei zwei Zugängen zur selben
 * Bank, mit der Endung der IBAN ihres ersten Kontos, wie sie an der Zeile steht: „Testbank …2051“ (#1677)
 */
function eindeutigerName(c: Verbindung, connections: readonly Verbindung[]): string {
  const konto = c.accounts[0];
  const gleich = connections.some((d) => d.id !== c.id && d.bankName === c.bankName);
  return gleich && konto ? `${c.bankName} …${konto.iban.slice(-4)}` : c.bankName;
}

/**
 * Worauf die Knöpfe für FinTS warten, solange „Alle abrufen“ oder an der Zeile einer Verbindung ein Abruf läuft oder dort ein
 * Schritt der Bank offen ist: das Satzende nach „sobald“, sonst null. Die Zeile ausser zählt nicht mit; an ihr steht der
 * Schritt direkt darunter, und ihr Knopf zeigt „Rufe ab …“ (#1662)
 */
export function wartetAuf(
  connections: readonly Verbindung[],
  { offen, busy, alleLaeuft }: Pick<FintsZustand, "offen" | "busy" | "alleLaeuft">,
  ausser?: string,
): string | null {
  if (alleLaeuft) return "„Alle abrufen“ fertig ist";
  const schritt = connections.find((c) => c.id === offen?.fuer && c.id !== ausser);
  if (schritt) return `die Freigabe für ${eindeutigerName(schritt, connections)} gesendet oder abgebrochen ist`;
  const abruf = connections.find((c) => c.id === busy && c.id !== ausser);
  return abruf ? `der Abruf für ${eindeutigerName(abruf, connections)} fertig ist` : null;
}

/**
 * Satzende, solange „Trennen“ an einer anderen Zeile als ausser läuft (busy `x-<ID>`); ihr Knopf zeigt „Trenne …“. Nur die
 * Zeilen warten darauf, „Über FinTS verbinden“ nicht (#1677)
 */
function trenntAndere(connections: readonly Verbindung[], busy: string | null, ausser: string): string | null {
  const c = connections.find((d) => busy === `x-${d.id}` && d.id !== ausser);
  return c ? `die Verbindung zu ${eindeutigerName(c, connections)} getrennt ist` : null;
}

/** Gesperrte Knöpfe einer Zeile, „Trennen“ nur mit trennen; ohne FINTS_PRODUKT_ID nur „Trennen“ */
const knoepfe = (trennen: boolean, configured: boolean) => [...(trennen ? ["Trennen"] : []), ...(configured ? ["Zugang ändern", "Jetzt abrufen"] : [])];

function sperrSatz(namen: string[], sobald: string): string {
  const liste = new Intl.ListFormat("de").format(namen.map((k) => `„${k}“`));
  return `${liste} ${namen.length > 1 ? "gehen" : "geht"} wieder, sobald ${sobald}.`;
}

type Sperre = Pick<FintsZustand, "verbinden" | "offen" | "busy" | "alleLaeuft">;

/**
 * Grund an einer Zeile mit gesperrten Knöpfen, mit trennen, wenn er auch „Trennen“ nennt. Solange oben „Über FinTS
 * verbinden“ offen ist, stünde ein Schritt der Bank an der Zeile sonst neben dem Formular, und dessen Schritt ersetzte ihn,
 * ohne dass Haben den Vorgang bei der Bank verwirft (#1660); „Trennen“ nur, solange die Bank beim Verbinden auf einen
 * Schritt wartet. Ebenso ersetzte ein Schritt an der Zeile den offenen an einer anderen oder den, mit dem die Bank auf
 * deren Abruf antwortet (#1662). Während „Trennen“ an einer anderen Zeile sind alle Knöpfe kurz gesperrt (#1677); bei
 * offenem Formular nennt ein zweiter Satz dann „Trennen“
 */
export function zeilenGrund(c: Verbindung, connections: readonly Verbindung[], z: Sperre, configured = true) {
  const getrennt = trenntAndere(connections, z.busy, c.id);
  if (z.verbinden) {
    const schritt = z.offen?.fuer === "neu";
    const text = sperrSatz(knoepfe(schritt, configured), "das Verbinden über FinTS oben fertig oder abgebrochen ist");
    if (getrennt && !schritt) return { text: `${text} ${sperrSatz(["Trennen"], getrennt)}`, trennen: true };
    return { text, trennen: schritt };
  }
  const sobald = wartetAuf(connections, z, c.id) ?? getrennt;
  return sobald ? { text: sperrSatz(knoepfe(true, configured), sobald), trennen: true } : null;
}

/**
 * Grund am gesperrten „Alle abrufen“ (#3863): Hielte es an der Freigabe einer Bank an, ersetzte sie das offene Formular oder
 * den offenen Schritt. Solange nur ein Abruf läuft, ist es wie jeder laufende Knopf ohne Satz gesperrt
 */
export function alleGrund(connections: readonly Verbindung[], { verbinden, offen }: Sperre): string | null {
  const sobald = verbinden ? "das Verbinden über FinTS fertig oder abgebrochen ist" : wartetAuf(connections, { offen, busy: null, alleLaeuft: false });
  return sobald && sperrSatz(["Alle abrufen"], sobald);
}

/** Banken, die nach „Alle abrufen“ noch fehlen (#3863); nach abgelehntem Zugang („fehler“) könnte noch ein Versuch ihn sperren */
export function nichtAbgerufen(ids: readonly string[], connections: readonly Verbindung[]): string | null {
  const fehlen = connections.filter((c) => ids.includes(c.id) && c.status !== "fehler" && c.accounts.some((a) => !a.ohneAbruf));
  if (fehlen.length === 0) return null;
  const namen = new Intl.ListFormat("de").format(fehlen.map((c) => eindeutigerName(c, connections)));
  return `${namen} noch nicht abgerufen. Hole sie mit „Jetzt abrufen“.`;
}

const meldungenAus = (s: Extract<Schritt, { art: "fertig" }>): Meldung[] => [
  { tone: s.ok ? "ok" : "danger", text: s.meldung },
  ...s.hinweise.map((text) => ({ tone: "info" as const, text })),
];

/** Zugang zum Online-Banking; mit vorlage für „Zugang ändern“ schon ausgefüllt, nur die PIN fehlt */
function VerbindenForm({ vorlage, onSchritt, onAbbrechen }: { vorlage: Verbindung | null; onSchritt: (s: Schritt) => Promise<void>; onAbbrechen: () => void }) {
  const connect = useServerFn(connectFints);
  const antwort = useAntwort(onSchritt);
  const today = useHeute();
  const [blz, setBlz] = useState(vorlage?.bankCode ?? "");
  const [url, setUrl] = useState(vorlage?.url ?? "");
  const [benutzer, setBenutzer] = useState(vorlage?.login ?? "");
  const [kundenId, setKundenId] = useState(vorlage?.customerId ?? "");
  const [pin, setPin] = useState("");
  const [storedFrom] = useState(vorlage && storedFetchFrom(vorlage.accounts, today));
  const [fetchFrom, setFetchFrom] = useState(storedFrom ?? defaultFetchFrom(today));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const {
    form,
    error: fehler,
    check,
  } = useSubmitCheck({
    blz: /^\d{8}$/.test(blz.replace(/\s/g, "")) ? null : "Die Bankleitzahl hat acht Ziffern.",
    url: /^https:\/\/\S+$/i.test(url.trim()) || /^http:\/\/(127\.0\.0\.1|localhost)[:/]/i.test(url.trim()) ? null : "Die FinTS-Adresse beginnt mit https://.",
    benutzer: benutzer.trim() ? null : "Der Anmeldename fehlt.",
    pin: pin ? null : "Die PIN fehlt.",
    fetchFrom: fetchFrom > today ? `Wähle einen Tag bis ${formatDate(today)} oder lass das Feld leer.` : null,
  });

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !check()) return;
    setBusy(true);
    setError(null);
    try {
      const data = {
        blz: blz.replace(/\s/g, ""),
        url: url.trim(),
        benutzer,
        kundenId: kundenId.trim() || undefined,
        pin,
        ...fetchFromFields(fetchFrom, storedFrom, today),
      };
      await antwort(await connect({ data }));
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form ref={form} onSubmit={onSubmit} className="stack" style={{ gap: 12, maxWidth: 560 }} aria-label="Über FinTS verbinden" noValidate>
      <Field label="Bankleitzahl" error={fehler("blz")} hint="Acht Ziffern; in deiner IBAN die Stellen 5 bis 12.">
        {(control) => <input {...control} value={blz} onChange={(e) => setBlz(e.target.value)} inputMode="numeric" required autoFocus />}
      </Field>
      <Field
        label="FinTS-Adresse der Bank"
        error={fehler("url")}
        hint={
          <>
            Steht bei deiner Bank unter HBCI oder FinTS, etwa für Banking-Programme. <NewTabLink href={FINTS_ANLEITUNG}>Anleitung</NewTabLink>
          </>
        }
      >
        {(control) => <input {...control} type="url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://" required spellCheck={false} />}
      </Field>
      <Field label="Anmeldename" error={fehler("benutzer")} hint="Wie im Online-Banking, auch Benutzerkennung, Legitimations-ID oder Zugangsnummer.">
        {(control) => <input {...control} value={benutzer} onChange={(e) => setBenutzer(e.target.value)} autoComplete="off" required spellCheck={false} />}
      </Field>
      <Field label="Kunden-ID (optional)" hint="Nur, wenn deine Bank sie getrennt vom Anmeldenamen nennt.">
        {(control) => <input {...control} value={kundenId} onChange={(e) => setKundenId(e.target.value)} autoComplete="off" spellCheck={false} />}
      </Field>
      <Field label="PIN" error={fehler("pin")} hint="Haben speichert die PIN verschlüsselt, damit der tägliche Abruf ohne dich läuft.">
        {(control) => <input {...control} type="password" value={pin} onChange={(e) => setPin(e.target.value)} autoComplete="off" required />}
      </Field>
      <Field
        label="Umsätze abrufen ab"
        error={fehler("fetchFrom")}
        hint="Gilt für Konten, die Haben noch nicht abruft, auch für ein wieder angehaktes. Lässt du den Tag stehen, schließt Haben an Umsätze an, die schon da sind."
      >
        {(control) => <DatumFeld {...control} value={fetchFrom} max={today} onChange={setFetchFrom} />}
      </Field>
      {error && (
        <div className="banner banner-danger" role="alert">
          {error}
        </div>
      )}
      <div className="actions">
        <button type="button" className="btn" onClick={onAbbrechen} disabled={busy}>
          Abbrechen
        </button>
        <button type="submit" className="btn btn-primary" disabled={busy}>
          {busy ? "Verbinde …" : "Verbinden"}
        </button>
      </div>
    </form>
  );
}

/** Rückfrage vor „Trennen“ an der Zeile einer Verbindung */
function TrennenDialog({ verbindung, onTrennen, onClose }: { verbindung: Verbindung | null; onTrennen: (id: string) => void; onClose: () => void }) {
  return (
    <ConfirmDialog
      open={verbindung !== null}
      title={`FinTS-Verbindung zu ${verbindung?.bankName} trennen?`}
      confirmLabel="Trennen"
      danger
      onConfirm={() => verbindung && onTrennen(verbindung.id)}
      onClose={onClose}
    >
      <p>Haben löscht die gespeicherte PIN. Die abgerufenen Umsätze bleiben erhalten.</p>
    </ConfirmDialog>
  );
}

/**
 * FinTS an den Zeilen der Konten (#1951): Abruf, „Zugang ändern“ und „Trennen“ für die Knöpfe einer Zeile, der Grund
 * gesperrter Knöpfe je Verbindung und der Bereich mit Formular, offenem Schritt der Bank und Meldungen. Die Seite ruft
 * den Hook einmal auf und stellt `bereich` dorthin, wo Schritte und Meldungen erscheinen sollen.
 */
export function useFintsAbruf(fints: Fints, z: FintsZustand) {
  const { verbinden, setVerbinden, vorlage, setVorlage, offen, setOffen, busy, setBusy, alleLaeuft } = z;
  const router = useRouter();
  const sync = useServerFn(syncFints);
  const disconnect = useServerFn(disconnectFints);
  const grundId = useId();
  const mitBank = (id: string, text: string) =>
    fints.connections.filter((c) => c.id === id).map((c) => `${eindeutigerName(c, fints.connections)}: ${text}`)[0] ?? text;
  const { meldungen, setMeldungen, melden, run } = useMeldungen(setBusy, mitBank);
  const [trennt, setTrennt] = useState<Verbindung | null>(null);
  /** Verbindungen, die „Alle abrufen“ nicht zu Ende abgerufen hat, weil es an einem Schritt der Bank anhielt */
  const [ausstehend, setAusstehend] = useState<readonly string[]>([]);
  const gesperrt = busy !== null || offen !== null || alleLaeuft;
  const alle = alleGrund(fints.connections, z);
  const fehlen = gesperrt || verbinden ? null : nichtAbgerufen(ausstehend, fints.connections);

  /** Grund gesperrter Knöpfe an der Zeile mit seiner ID für aria-describedby; mitTrennen, wenn er „Trennen“ nennen muss */
  function grund(c: Verbindung, mitTrennen = false): { id: string; text: string } | null {
    const g = zeilenGrund(c, fints.connections, z, fints.configured);
    return g && (g.trennen || !mitTrennen) ? { id: `${grundId}-${c.id}`, text: g.text } : null;
  }

  async function ergebnis(fuer: string, s: Schritt) {
    if (s.art !== "fertig") {
      setOffen({ fuer, schritt: s });
      return;
    }
    // Erst neu laden, dann Formular schließen und melden: Nach dem ersten Verbinden steht die Verbindung erst dann auf der
    // Seite. Ohne sync endete invalidate schon mit den alten Daten und lüde im Hintergrund nach
    await router.invalidate({ sync: true });
    setOffen(null);
    if (fuer === "neu") setVerbinden(false);
    if (s.ok) setAusstehend((ids) => ids.filter((id) => id !== s.verbindungId));
    const neue = meldungenAus(s).map((m) => (m.tone === "ok" ? m : { ...m, text: mitBank(fuer, m.text) }));
    if (fuer === "neu") setMeldungen(neue);
    else melden(neue);
  }

  /** Ruft ab; true, wenn die Bank auf einen Schritt wartet */
  const abrufen = (c: Verbindung, dazu?: boolean) =>
    run(
      c.id,
      async () => {
        const s = await sync({ data: c.id });
        await ergebnis(c.id, s);
        return s.art !== "fertig";
      },
      dazu,
    );

  /** Ruft die Banken nacheinander ab, bis eine auf einen Schritt wartet; die übrigen nennt danach der Hinweis im Bereich */
  async function alleAbrufen() {
    setAusstehend(fints.connections.map((c) => c.id));
    setMeldungen([]);
    for (const c of fints.connections) if (await abrufen(c, true)) return;
    setAusstehend([]);
  }

  const trennen = (id: string) =>
    void run(`x-${id}`, async () => {
      await disconnect({ data: id });
      await router.invalidate();
    });

  const schliessen = () => {
    setVerbinden(false);
    setOffen(null);
  };

  // „Abbrechen“ bei einem Schritt der Bank: Ab dem Abruf der Umsätze hat Verbinden den Zugang schon gespeichert, beim
  // ersten Verbinden als neue Verbindung. Erst neu laden, dann schließen; solange ein Schritt offen ist, sind die Knöpfe
  // an den Zeilen gesperrt
  const schrittAbbrechen = () => void router.invalidate({ sync: true }).then(schliessen);

  const zeile = offen && offen.fuer !== "neu" ? fints.connections.find((c) => c.id === offen.fuer) : undefined;

  // Ein offener Schritt beim Verbinden schließt nur über seine eigenen Knöpfe; kommt die Antwort der Bank erst nach dem
  // Verlassen der Seite oder einem neuen Formular, verwirft useAntwort den Vorgang
  const bereich = (
    <>
      {verbinden &&
        (offen?.fuer === "neu" ? (
          <SchrittForm key={offen.schritt.vorgang} schritt={offen.schritt} onSchritt={(s) => ergebnis("neu", s)} onAbbrechen={schrittAbbrechen} />
        ) : (
          // Nicht die ID der Verbindung allein: mit demselben Schlüssel blieb das Formular nach „Zugang ändern“ im DOM stehen
          <VerbindenForm key={vorlage ? `zugang-${vorlage.id}` : "neu"} vorlage={vorlage} onSchritt={(s) => ergebnis("neu", s)} onAbbrechen={schliessen} />
        ))}
      {zeile && offen && (
        <section className="stack" style={{ gap: 8 }} aria-label={`FinTS: ${zeile.bankName}`}>
          <span className="small muted">
            {zeile.bankName}: {zeile.accounts.map(kontoName).join(" · ")}
          </span>
          <SchrittForm key={offen.schritt.vorgang} schritt={offen.schritt} onSchritt={(s) => ergebnis(zeile.id, s)} onAbbrechen={() => setOffen(null)} />
        </section>
      )}
      <TrennenDialog verbindung={trennt} onTrennen={trennen} onClose={() => setTrennt(null)} />
      <MeldungsListe meldungen={meldungen} />
      {fehlen && <div className="banner banner-info">{fehlen}</div>}
    </>
  );

  return {
    configured: fints.configured,
    fehlen,
    gesperrt,
    /** „Über FinTS verbinden“ ist offen: „Zugang ändern“ und „Jetzt abrufen“ warten */
    verbinden,
    grund,
    /** Knöpfe der Zeile während einer Anfrage an diese Verbindung: „Rufe ab …“, „Trenne …“ */
    laeuft: (c: Verbindung) => (busy === c.id ? "abruf" : busy === `x-${c.id}` ? "trennen" : null),
    abrufen,
    alleAbrufen,
    /** Grund am gesperrten „Alle abrufen“ mit seiner ID für aria-describedby */
    alleGrund: alle ? { id: `${grundId}-alle`, text: alle } : null,
    zugangAendern: (c: Verbindung) => {
      setVorlage(c);
      setVerbinden(true);
    },
    trennenFragen: (c: Verbindung) => setTrennt(c),
    /** Der Bereich hat Inhalt: Formular, Schritt oder Meldungen */
    sichtbar: verbinden || zeile !== undefined || meldungen.length > 0 || fehlen !== null,
    bereich,
  };
}
export type FintsAbrufAktionen = ReturnType<typeof useFintsAbruf>;
