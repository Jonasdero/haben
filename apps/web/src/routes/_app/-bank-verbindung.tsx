import { useNavigate, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useState, type FormEvent, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { defaultFetchFrom, fetchFromForConnect } from "../../lib/bank-connect.ts";
import { errorMessage, formatDate } from "../../lib/format.ts";
import { useSubmitCheck } from "../../lib/use-submit-check.ts";
import { connectBank, disconnectBank, getEnableBanks, syncBankConnection } from "../../server/functions/bank.ts";
import { useHeute } from "../../lib/heute.ts";
import { ConfirmDialog } from "../../components/ConfirmDialog.tsx";
import { DatumFeld } from "../../components/DatumFeld.tsx";
import { Field } from "../../components/Field.tsx";
import type { Data } from "./-bank-daten.ts";
import { KontenwahlForm } from "./-bank-kontenwahl.tsx";
import { FieldGroup } from "../../components/FieldGroup.tsx";
import { type Meldung, MeldungsListe, useMeldungen } from "../../components/MeldungsListe.tsx";

export type Sync = Data["sync"];
type Verbindung = Sync["connections"][number];

/**
 * Abruf über Enable Banking an den Zeilen der Konten (#1951): „Jetzt abrufen“, „Konten wählen“ (#2168), „Neu anmelden“
 * (Zustimmung erneuern) und „Trennen“, dazu der Bereich mit dem Formular „Bank verbinden“, der Rückmeldung der Bank nach
 * der Anmeldung, der Wahl der Konten und den Meldungen. Die Seite ruft den Hook einmal auf und stellt `bereich` dorthin,
 * wo Formular und Meldungen erscheinen.
 */
export function useEnableBankingAbruf({
  sync,
  connecting,
  setConnecting,
  result,
  wahl,
  von,
}: {
  sync: Sync;
  connecting: boolean;
  setConnecting: (v: boolean) => void;
  /** Rückmeldung nach der Anmeldung bei der Bank aus der Adresse (abruf, meldung) */
  result: { ok: boolean; message: string } | null;
  /** Nach der Rückleitung: Die Zustimmung wartet auf die Wahl der Konten (wahl, meldung mit Hinweisen zu den Konten) */
  wahl: { id: string; hinweis: string | null } | null;
  von: "/bank" | "/einstellungen";
}) {
  const router = useRouter();
  const navigate = useNavigate({ from: von });
  const syncFn = useServerFn(syncBankConnection);
  const disconnectFn = useServerFn(disconnectBank);
  const connectFn = useServerFn(connectBank);
  const [busy, setBusy] = useState<string | null>(null);
  const [trennt, setTrennt] = useState<Verbindung | null>(null);
  const mitBank = (id: string, text: string) => [sync.connections.find((c) => c.id === id)?.aspspName, text].filter(Boolean).join(": ");
  const { meldungen, setMeldungen, melden, run } = useMeldungen(setBusy, mitBank);
  // Die Rückleitung der Bank lädt die Seite neu; danach öffnet „Konten wählen“ an einer Zeile die Wahl
  const [waehlt, setWaehlt] = useState(wahl);

  /** Schließt „Konten wählen“; die Wahl aus der Rückleitung fällt aus der Adresse, sonst käme sie beim Neuladen wieder */
  function wahlSchliessen() {
    setWaehlt(null);
    if (wahl) void navigate({ search: (prev) => ({ ...prev, wahl: undefined, meldung: undefined }), replace: true });
  }

  const abrufen = (c: Verbindung, dazu?: boolean) =>
    run(
      c.id,
      async () => {
        const r = await syncFn({ data: c.id });
        const ergebnis: Meldung = r.error ? { tone: "danger", text: r.error } : { tone: "ok", text: `${r.added} neue Umsätze.` };
        const luecken = r.gaps.map((text): Meldung => ({ tone: "danger", text }));
        melden([ergebnis, ...luecken].map((m) => ({ ...m, text: mitBank(c.id, m.text) })));
        await router.invalidate();
      },
      dazu,
    );

  /** Ruft alle Banken mit gültiger Zustimmung nacheinander ab */
  async function alleAbrufen() {
    setMeldungen([]);
    for (const c of sync.connections.filter((c) => c.status === "aktiv")) await abrufen(c, true);
  }

  const erneuern = (c: Verbindung) =>
    run(`renew-${c.id}`, async () => {
      const { url } = await connectFn({ data: { aspspName: c.aspspName, psuType: c.psuType, renewedConnectionId: c.id } });
      window.location.assign(url);
      await router.invalidate();
    });

  const kontenWaehlen = (c: Verbindung) => {
    setMeldungen([]);
    setWaehlt({ id: c.id, hinweis: null });
  };

  const bereich = (
    <>
      {result && (
        <div className={`banner banner-${result.ok ? "ok" : "danger"} banner-aktion`} role="status">
          <span>{result.message || (result.ok ? "Bank verbunden." : "Die Verbindung ist fehlgeschlagen.")}</span>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => void navigate({ search: (prev) => ({ ...prev, abruf: undefined, meldung: undefined }), replace: true })}
          >
            Schließen
          </button>
        </div>
      )}
      {connecting && <ConnectForm onCancel={() => setConnecting(false)} callbackUrl={sync.callbackUrl} connect={connectFn} />}
      {waehlt && (
        <KontenwahlForm
          key={waehlt.id}
          id={waehlt.id}
          hinweis={waehlt.hinweis}
          onAbbrechen={wahlSchliessen}
          onFertig={(r) => {
            setMeldungen([{ tone: r.ok ? "ok" : "danger", text: r.message }]);
            wahlSchliessen();
            void router.invalidate();
          }}
        />
      )}
      <ConfirmDialog
        open={trennt !== null}
        title={`Verbindung zu ${trennt?.aspspName} trennen?`}
        confirmLabel="Trennen"
        danger
        onConfirm={() => {
          const c = trennt;
          if (c)
            void run(`x-${c.id}`, async () => {
              await disconnectFn({ data: c.id });
              await router.invalidate();
            });
        }}
        onClose={() => setTrennt(null)}
      >
        <p>Die abgerufenen Umsätze bleiben erhalten.</p>
      </ConfirmDialog>
      <MeldungsListe meldungen={meldungen} />
    </>
  );

  return {
    configured: sync.configured,
    gesperrt: busy !== null,
    laeuft: (c: Verbindung) => (busy === c.id ? "abruf" : busy === `x-${c.id}` ? "trennen" : null),
    abrufen,
    alleAbrufen,
    erneuern,
    kontenWaehlen,
    trennenFragen: (c: Verbindung) => setTrennt(c),
    sichtbar: result !== null || connecting || waehlt !== null || meldungen.length > 0,
    bereich,
  };
}
export type EnableBankingAktionen = ReturnType<typeof useEnableBankingAbruf>;

/** Höchstens so viele Banken stehen in der Auswahl; mehr findet die Suche */
export const MAX_BANK_OPTIONS = 300;

/** Die Banken, deren Name den Suchbegriff enthält, in der Reihenfolge der Liste */
export function matchingBanks<T extends { name: string }>(banks: T[], query: string): T[] {
  const term = query.trim().toLowerCase();
  return banks.filter((b) => !term || b.name.toLowerCase().includes(term)).slice(0, MAX_BANK_OPTIONS);
}

export function ConnectForm({
  onCancel,
  callbackUrl,
  connect,
}: {
  onCancel: () => void;
  callbackUrl: string;
  connect: (args: { data: { aspspName: string; psuType: "personal" | "business"; fetchFrom?: string | null } }) => Promise<{ url: string }>;
}) {
  const loadBanks = useServerFn(getEnableBanks);
  const [banks, setBanks] = useState<Awaited<ReturnType<typeof getEnableBanks>> | null>(null);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState("");
  const [psuType, setPsuType] = useState<"business" | "personal">("business");
  const today = useHeute();
  const [fetchFrom, setFetchFrom] = useState(defaultFetchFrom(today));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    loadBanks()
      .then(setBanks)
      .catch((e: unknown) => setError(errorMessage(e)));
  }, [loadBanks]);

  // Safari legt die Seite beim Zurückgehen aus dem Cache wieder auf, samt „Weiterleiten …“
  useEffect(() => {
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) setBusy(false);
    };
    window.addEventListener("pageshow", onPageShow);
    return () => window.removeEventListener("pageshow", onPageShow);
  }, []);

  const visible = matchingBanks(banks ?? [], query);
  // Gewählt ist, was die Liste markiert zeigt: Passt der Zustand zu keiner Zeile, markiert React von sich aus die
  // erste. Ohne diesen Rückfall sah die einzige Bank nach der Suche gewählt aus, der Knopf blieb aber grau, und ein
  // Klick auf sie änderte nichts, weil der Browser sie schon für gewählt hielt (#555)
  const bank = visible.find((b) => b.name === selected) ?? visible[0];
  const {
    form,
    error: fehler,
    check,
  } = useSubmitCheck({
    bank: bank
      ? null
      : banks === null
        ? "Die Liste der Banken lädt noch."
        : query.trim()
          ? `Keine Bank passt zu „${query.trim()}“. Ändere die Suche.`
          : "Keine Bank verfügbar.",
    // Leer heißt Vorgabe (fetchFromForConnect); max prüft der Browser mit noValidate nicht mehr
    fetchFrom: fetchFrom > today ? `Wähle einen Tag bis ${formatDate(today)} oder lass das Feld leer.` : null,
  });

  // Fällt die gewählte Bank aus den Treffern, rückt der erste Treffer nach und bleibt, wenn die Suche wieder weiter wird
  function onQueryChange(value: string) {
    setQuery(value);
    const next = matchingBanks(banks ?? [], value);
    const keep = next.find((b) => b.name === bank?.name) ?? next[0];
    if (keep) setSelected(keep.name);
  }

  // Enter im Suchfeld schickt das Formular nicht ab; gewählt ist schon der erste Treffer
  function onSearchKeyDown(event: ReactKeyboardEvent<HTMLInputElement>) {
    if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
    event.preventDefault();
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !check() || !bank) return;
    setBusy(true);
    setError(null);
    try {
      const { url } = await connect({ data: { aspspName: bank.name, psuType, fetchFrom: fetchFromForConnect(fetchFrom, today) } });
      window.location.assign(url);
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  }

  return (
    <form ref={form} onSubmit={onSubmit} className="stack" style={{ gap: 12, maxWidth: 560 }} noValidate>
      <Field label="Bank suchen">
        {(control) => (
          <input
            {...control}
            type="search"
            value={query}
            onChange={(e) => onQueryChange(e.target.value)}
            onKeyDown={onSearchKeyDown}
            placeholder="z. B. DKB, Sparkasse, N26"
            autoFocus
          />
        )}
      </Field>
      <Field label="Bank" error={fehler("bank")}>
        {(control) => (
          <select {...control} size={8} value={bank?.name ?? ""} onChange={(e) => setSelected(e.target.value)} required aria-busy={banks === null}>
            {banks === null && !error && <option disabled>Lade Banken …</option>}
            {visible.map((b) => (
              <option key={b.name} value={b.name}>
                {b.name}
              </option>
            ))}
          </select>
        )}
      </Field>
      {bank && bank.psuTypes.length > 1 && (
        <FieldGroup label="Kontoart">
          <label className="checkbox">
            <input type="radio" name="psuType" checked={psuType === "business"} onChange={() => setPsuType("business")} />
            Geschäftskonto
          </label>
          <label className="checkbox">
            <input type="radio" name="psuType" checked={psuType === "personal"} onChange={() => setPsuType("personal")} />
            Privatkonto (auch Einzelunternehmer mit Privatzugang)
          </label>
        </FieldGroup>
      )}
      <Field
        label="Umsätze abrufen ab"
        error={fehler("fetchFrom")}
        hint={
          <>
            Gilt für Konten, die noch nie abgerufen wurden. Mit der Vorgabe holt Haben ab Jahresbeginn oder schließt an Umsätze an, die schon da sind (etwa aus
            einer Datei). Beginnt die Buchhaltung in Haben später im Jahr, etwa nach einem Umzug, trage diesen Tag ein.
          </>
        }
      >
        {(control) => <DatumFeld {...control} value={fetchFrom} max={today} onChange={setFetchFrom} />}
      </Field>
      {bank && (
        <p className="small muted" style={{ margin: 0 }}>
          Du wirst zu {bank.name} weitergeleitet und gibst dort den Lesezugriff für {bank.maxConsentDays} Tage frei. Danach geht es zurück zu Haben (
          {callbackUrl}).
        </p>
      )}
      {error && (
        <div className="banner banner-danger" role="alert">
          {error}
        </div>
      )}
      <div className="actions">
        <button type="button" className="btn" onClick={onCancel} disabled={busy}>
          Abbrechen
        </button>
        <button type="submit" className="btn btn-primary" disabled={busy}>
          {busy ? "Weiterleiten …" : "Weiter zur Bank"}
        </button>
      </div>
    </form>
  );
}
