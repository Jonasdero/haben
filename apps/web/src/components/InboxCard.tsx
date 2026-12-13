import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useState, type FormEvent } from "react";
import { formatDateTime } from "../lib/format.ts";
import { abrufText } from "../lib/postfach-abruf.ts";
import { useAction, type Notice } from "../lib/use-action.ts";
import { ConfirmDialog } from "./ConfirmDialog.tsx";
import { ErrorBanner } from "./ErrorBanner.tsx";
import { NoticeBanner } from "./NoticeBanner.tsx";
import { fetchInboxNow, removeInbox, saveInbox, type getInbox } from "../server/functions/inbox.ts";
import { Field } from "./Field.tsx";
import { type InboxTransport, InboxZugang } from "./InboxZugang.tsx";
import { Status, type StatusTone } from "./Status.tsx";
import { nachPruefung } from "../lib/felder-pruefen.ts";

type Data = Awaited<ReturnType<typeof getInbox>>;
type Settings = Data["settings"];
type AfterFetch = "seen" | "move" | "delete";

/** Absenderfreigabe aus dem Textfeld: Einträge durch Komma, Semikolon oder Leerraum getrennt */
const absender = (text: string) => text.split(/[\s,;]+/).filter(Boolean);

/** Postfach, aus dem Haben Belege abholt (IMAP oder Microsoft 365), mit dem Protokoll der letzten Abrufe */
export function InboxCard({ data }: { data: Data }) {
  const router = useRouter();
  const save = useServerFn(saveInbox);
  const fetchNow = useServerFn(fetchInboxNow);
  const remove = useServerFn(removeInbox);
  const s = data.settings;
  const [transport, setTransport] = useState<InboxTransport>(s?.transport ?? "imap");
  const [host, setHost] = useState(s?.host ?? "");
  const [port, setPort] = useState(String(s?.port ?? 993));
  const [secure, setSecure] = useState(s?.secure ?? true);
  const [afterFetch, setAfterFetch] = useState<AfterFetch>(s?.afterFetch ?? "seen");
  const action = useAction();
  const [removing, setRemoving] = useState(false);
  /** Das Formular, dessen Speichern noch auf die Rückfrage zu „Löschen“ wartet */
  const [askingDelete, setAskingDelete] = useState<HTMLFormElement | null>(null);
  const { busy, notice } = action;

  const run = (work: () => Promise<Notice>) =>
    action.run(async () => {
      action.setNotice(await work());
      await router.invalidate();
    });

  function preset(key: string) {
    const p = data.presets[key as keyof typeof data.presets];
    if (!p) return;
    setHost(p.host);
    setPort(String(p.port));
    setSecure(p.secure);
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    // Löschen lässt sich nicht zurückholen: beim Umstellen erst fragen
    if (afterFetch === "delete" && s?.afterFetch !== "delete") setAskingDelete(event.currentTarget);
    else submit(event.currentTarget);
  }

  function submit(element: HTMLFormElement) {
    const form = new FormData(element);
    const text = (name: string) => String(form.get(name) ?? "").trim();
    void run(async () => {
      await save({
        data: {
          transport,
          ...(transport === "imap" ? { host, port: Number(port), secure, password: text("password") || undefined } : {}),
          username: text("username"),
          folder: text("folder") || "INBOX",
          outboundFolder: text("outboundFolder") || null,
          allowedSenders: absender(text("allowedSenders")),
          afterFetch,
          archiveFolder: text("archiveFolder") || null,
          enabled: form.get("enabled") === "on",
        },
      });
      const password = element.querySelector<HTMLInputElement>("input[name=password]");
      if (password) password.value = "";
      return { tone: "ok", text: "Postfach gespeichert." };
    });
  }

  return (
    <>
      <ConfirmDialog
        open={askingDelete !== null}
        title="Abgerufene Mails löschen?"
        confirmLabel="Löschen aktivieren"
        danger
        onConfirm={() => askingDelete && submit(askingDelete)}
        onClose={() => setAskingDelete(null)}
      >
        <p>
          Haben löscht ab dem nächsten Abruf jede Mail im Postfach, deren Anhänge in Haben abgelegt sind. Haben behält die Anhänge sowie Absender und Betreff
          (beim Eingang in der Notiz am Beleg, beim Ausgang bei der wartenden Rechnung); Mailtext und Original sind danach weg. Gelöschte Mails lassen sich
          nicht zurückholen, bei manchen Anbietern liegen sie zunächst im Papierkorb.
        </p>
      </ConfirmDialog>
      <form noValidate className="card form-card" onSubmit={nachPruefung(onSubmit)} aria-labelledby="inbox-heading">
        <div className="form-card-head">
          <h2 id="inbox-heading">Belege per E-Mail</h2>
          <p className="small muted">
            Haben holt die Anhänge ungelesener Mails aus einem Postfach (PDF, Fotos, E-Rechnungen) und legt sie als Belege ab: über IMAP oder aus Microsoft 365.
          </p>
          {s?.lastError && <ErrorBanner title="Letzter Abruf" detail={s.lastError} />}
        </div>
        <section className="form-section" aria-labelledby="inbox-zugang">
          <h3 id="inbox-zugang">Zugang zum Postfach</h3>
          <InboxZugang
            data={data}
            transport={transport}
            setTransport={setTransport}
            server={{ host, setHost, port, setPort, secure, setSecure }}
            preset={preset}
          />
        </section>
        <section className="form-section" aria-labelledby="inbox-ordner">
          <h3 id="inbox-ordner">Ordner</h3>
          <OrdnerFelder settings={s} transport={transport} />
        </section>
        <section className="form-section" aria-labelledby="inbox-danach">
          <h3 id="inbox-danach">Nach dem Abruf</h3>
          <NachAbrufFelder settings={s} transport={transport} afterFetch={afterFetch} setAfterFetch={setAfterFetch} />
        </section>
        <section className="form-section" aria-labelledby="inbox-absender">
          <h3 id="inbox-absender">Absender</h3>
          <AbsenderFeld settings={s} />
        </section>
        <section className="form-section" aria-labelledby="inbox-abruf">
          <h3 id="inbox-abruf">Abruf</h3>
          <label className="checkbox">
            <input type="checkbox" name="enabled" defaultChecked={s?.enabled ?? true} />
            Stündlich abrufen
          </label>
          {s?.lastRunAt && (
            <p className="small muted">
              Zuletzt abgerufen {formatDateTime(s.lastRunAt)}
              {s.lastRejected > 0 && `, ${s.lastRejected} ${s.lastRejected === 1 ? "Mail" : "Mails"} nicht freigegebener Absender ungelesen gelassen`}
            </p>
          )}
          <NoticeBanner notice={notice} />
        </section>
        <ConfirmDialog
          open={removing}
          title="Postfach entfernen?"
          confirmLabel="Entfernen"
          danger
          onConfirm={() =>
            void run(async () => {
              await remove();
              return { tone: "ok", text: "Postfach entfernt." };
            })
          }
          onClose={() => setRemoving(false)}
        >
          <p>
            Haben ruft daraus keine Belege mehr ab und vergisst den Zugang (Server, Benutzername und Passwort bzw. das Postfach). Schon abgelegte Belege
            bleiben.
          </p>
        </ConfirmDialog>
        <div className="actions form-footer">
          {s && (
            <>
              <button type="button" className="btn btn-danger" disabled={busy} onClick={() => setRemoving(true)}>
                Entfernen
              </button>
              <button type="button" className="btn" disabled={busy} onClick={() => void run(async () => ({ tone: "ok", text: abrufText(await fetchNow()) }))}>
                Jetzt abrufen
              </button>
            </>
          )}
          <button type="submit" className="btn btn-primary" disabled={busy}>
            Speichern
          </button>
        </div>
      </form>
      <AbgerufeneMails mails={data.last} />
    </>
  );
}

/** Eingangs- und Ausgangsordner desselben Postfachs nebeneinander */
function OrdnerFelder({ settings, transport }: { settings: Settings; transport: InboxTransport }) {
  return (
    <>
      <p className="small muted">
        Am besten eigene Ordner, in die du Rechnungen weiterleitest oder filterst.
        {transport === "graph" && " Unterordner trennst du mit „/“, etwa „Posteingang/Rechnungen“."}
      </p>
      <div className="form-row cols-2">
        <Field label="Ordner für Eingangsrechnungen" hint="Anhänge werden Belege; was danach mit der Mail geschieht, steht unter „Nach dem Abruf“.">
          {(control) => <input {...control} name="folder" defaultValue={settings?.folder ?? "INBOX"} placeholder="INBOX" />}
        </Field>
        <Field
          label="Ordner für Ausgangsrechnungen (optional)"
          hint={
            <>
              Für Rechnungen aus Shop oder Fremdsystem. PDFs aus ungelesenen Mails landen auf der Seite Rechnungen unter „Zu übernehmen“; gebucht wird erst,
              wenn du die Angaben dort geprüft hast. Der Ordner muss ein anderer sein als der Eingangsordner.
            </>
          }
        >
          {(control) => <input {...control} name="outboundFolder" defaultValue={settings?.outboundFolder ?? ""} placeholder="Ausgang" />}
        </Field>
      </div>
    </>
  );
}

/** Was mit einer abgelegten Mail im Postfach geschieht: gelesen, in einen Ordner verschoben oder gelöscht */
function NachAbrufFelder({
  settings,
  transport,
  afterFetch,
  setAfterFetch,
}: {
  settings: Settings;
  transport: InboxTransport;
  afterFetch: AfterFetch;
  setAfterFetch: (value: AfterFetch) => void;
}) {
  return (
    <>
      <Field
        label="Mail im Postfach"
        hint="Gilt für beide Ordner, erst wenn die Anhänge in Haben abgelegt sind. Mails nicht freigegebener Absender und Mails, die sich nicht verarbeiten lassen, bleiben liegen."
      >
        {(control) => (
          <select {...control} value={afterFetch} onChange={(e) => setAfterFetch(e.target.value as AfterFetch)}>
            <option value="seen">Als gelesen markieren</option>
            <option value="move">In einen Ordner verschieben</option>
            <option value="delete">Löschen</option>
          </select>
        )}
      </Field>
      {afterFetch === "move" && (
        <Field label="Zielordner" hint="Muss im Postfach schon bestehen und ein anderer sein als die Ordner oben.">
          {(control) => <input {...control} name="archiveFolder" defaultValue={settings?.archiveFolder ?? ""} placeholder="Belege/Abgeholt" required />}
        </Field>
      )}
      {afterFetch === "delete" && (
        <p className="small muted">
          Haben behält die Anhänge (als Belege bzw. als wartende Ausgangsrechnungen) sowie Absender und Betreff; Mailtext und Original sind danach weg. Mails
          ohne möglichen Beleg bleiben ungelesen im Postfach. Mails mit einem Anhang, den Haben nicht ablegen kann, und zu große Mails löscht Haben nicht; sie
          bleiben als gelesen markiert.{" "}
          {transport === "graph"
            ? "Microsoft 365 legt eine gelöschte Mail in „Gelöschte Elemente“."
            : "Bei manchen Anbietern landet eine gelöschte Mail zunächst im Papierkorb. Der Server muss gezieltes Löschen (UIDPLUS) beherrschen, sonst bricht der Abruf mit einer Meldung ab."}
        </p>
      )}
    </>
  );
}

/** Freigegebene Absender, mit den Weiterleitungen als aufklappbarer Hinweis */
function AbsenderFeld({ settings }: { settings: Settings }) {
  return (
    <>
      <Field
        label="Freigegebene Absender (optional)"
        hint="Adresse oder Domain, eine je Zeile oder durch Komma getrennt. Leer: jeder Absender. Mails anderer Absender bleiben ungelesen. Geprüft wird nur die Absenderadresse, nicht ihre Echtheit."
      >
        {(control) => (
          <textarea
            {...control}
            name="allowedSenders"
            rows={3}
            defaultValue={(settings?.allowedSenders ?? []).join("\n")}
            placeholder={"rechnung@lieferant.example\nshop.example"}
          />
        )}
      </Field>
      <details>
        <summary className="small">Bei weitergeleiteten Mails</summary>
        <p className="small muted">
          Es zählt der Absender, der im Postfach ankommt. Je nach Anbieter ist das die weiterleitende oder die ursprüngliche Adresse; im Zweifel trägst du beide
          ein.
        </p>
      </details>
    </>
  );
}

/** Wie ein protokollierter Abruf in der Liste heißt: Belege, übersprungen oder fehlgeschlagen */
function mailStatus(m: Data["last"][number]): { tone: StatusTone; text: string; detail?: string } {
  if (m.documentIds.length > 0) return { tone: "ok", text: `${m.documentIds.length} ${m.documentIds.length === 1 ? "Beleg" : "Belege"}` };
  // Aus dem Ausgangsordner entsteht kein Beleg: ohne Dublette und ohne Grund wartet jede Datei auf „Übernehmen“
  if (m.direction === "ausgang" && m.skipped.length === 0 && m.duplicates === 0) return { tone: "ok", text: "Zum Übernehmen" };
  const grund = m.skipped.join("; ");
  if (grund.startsWith("Verarbeitung fehlgeschlagen"))
    return { tone: "danger", text: "Fehlgeschlagen", detail: grund.replace(/^Verarbeitung fehlgeschlagen: /, "") };
  return { tone: "neutral", text: m.duplicates > 0 ? "Schon vorhanden" : "Übersprungen", detail: grund || undefined };
}

/** Die zuletzt abgerufenen Mails mit dem, was daraus wurde */
function AbgerufeneMails({ mails }: { mails: Data["last"] }) {
  if (mails.length === 0) return null;
  return (
    <section className="card" aria-labelledby="inbox-mails">
      <h2 id="inbox-mails">Abgerufene Mails</h2>
      <ul className="stack small" style={{ margin: 0, padding: 0, listStyle: "none" }}>
        {mails.map((m) => {
          const status = mailStatus(m);
          return (
            <li key={m.id} style={{ overflowWrap: "anywhere" }}>
              <span className="muted">{formatDateTime(m.createdAt)}</span> · {m.subject || "(ohne Betreff)"} <span className="muted">von {m.sender}</span>{" "}
              <Status tone={status.tone} inline detail={status.detail}>
                {status.text}
              </Status>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
