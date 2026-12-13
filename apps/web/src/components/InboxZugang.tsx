import type { getInbox } from "../server/functions/inbox.ts";
import { Field } from "./Field.tsx";

type Data = Awaited<ReturnType<typeof getInbox>>;
type Settings = Data["settings"];
export type InboxTransport = "imap" | "graph";

export interface ServerState {
  host: string;
  setHost: (value: string) => void;
  port: string;
  setPort: (value: string) => void;
  secure: boolean;
  setSecure: (value: boolean) => void;
}

/** Zugang zum Postfach für Belege: IMAP mit Server und Passwort oder Microsoft 365 mit der App aus dem E-Mail-Versand */
export function InboxZugang({
  data,
  transport,
  setTransport,
  server,
  preset,
}: {
  data: Data;
  transport: InboxTransport;
  setTransport: (value: InboxTransport) => void;
  server: ServerState;
  preset: (key: string) => void;
}) {
  return (
    <>
      <Field label="Zugang">
        {(control) => (
          <select {...control} value={transport} onChange={(e) => setTransport(e.target.value as InboxTransport)}>
            <option value="imap">IMAP</option>
            <option value="graph">Microsoft 365 (Graph)</option>
          </select>
        )}
      </Field>
      {transport === "graph" ? <GraphFelder settings={data.settings} bereit={data.graphBereit} /> : <ImapFelder data={data} server={server} preset={preset} />}
    </>
  );
}

/** Nur die Adresse des Postfachs; angemeldet wird mit der App aus dem E-Mail-Versand */
function GraphFelder({ settings, bereit }: { settings: Settings; bereit: boolean }) {
  return (
    <>
      {!bereit && (
        <div className="banner banner-info" role="status">
          <span>
            Haben meldet sich mit derselben App an wie beim Versand. Richte zuerst unter <a href="#mail-heading">E-Mail-Versand</a> den Versand über Microsoft
            365 ein.
          </span>
        </div>
      )}
      <Field
        label="Postfach"
        hint="Adresse eines Postfachs in deinem Microsoft 365, am besten ein freigegebenes Postfach nur für Rechnungen. Die App braucht dafür die Berechtigung Mail.ReadWrite."
      >
        {(control) => (
          <input
            {...control}
            name="username"
            type="email"
            defaultValue={settings?.transport === "graph" ? settings.username : ""}
            placeholder="rechnungen@firma.de"
            autoComplete="off"
            required
          />
        )}
      </Field>
    </>
  );
}

/** Anbieter, Server, Port, Verschlüsselung, Benutzername und Passwort */
function ImapFelder({ data, server, preset }: { data: Data; server: ServerState; preset: (key: string) => void }) {
  const { host, setHost, port, setPort, secure, setSecure } = server;
  const settings = data.settings?.transport === "imap" ? data.settings : null;
  return (
    <>
      <Field label="Anbieter" hint="Füllt Server, Port und Verschlüsselung aus.">
        {(control) => (
          <select {...control} defaultValue="" onChange={(e) => preset(e.target.value)}>
            <option value="">Eigener Server</option>
            {Object.entries(data.presets).map(([key, p]) => (
              <option key={key} value={key}>
                {p.label}
              </option>
            ))}
          </select>
        )}
      </Field>
      <div className="form-row cols-server">
        <Field label="IMAP-Server">
          {(control) => <input {...control} name="host" value={host} onChange={(e) => setHost(e.target.value)} placeholder="imap.gmail.com" required />}
        </Field>
        <Field label="Port">
          {(control) => (
            <input {...control} name="port" value={port} onChange={(e) => setPort(e.target.value.replace(/\D/g, ""))} inputMode="numeric" required />
          )}
        </Field>
        <Field label="Verschlüsselung">
          {(control) => (
            <select {...control} value={secure ? "tls" : "starttls"} onChange={(e) => setSecure(e.target.value === "tls")}>
              <option value="tls">TLS (meist Port 993)</option>
              <option value="starttls">STARTTLS (meist Port 143)</option>
            </select>
          )}
        </Field>
      </div>
      <div className="form-row cols-2">
        <Field label="Benutzername">
          {(control) => <input {...control} name="username" defaultValue={settings?.username ?? ""} autoComplete="off" required />}
        </Field>
        <Field label="Passwort" hint="Gmail, GMX und web.de: App-Passwort bzw. freigeschaltetes IMAP.">
          {(control) => (
            <input {...control} name="password" type="password" autoComplete="new-password" placeholder={settings ? "unverändert lassen" : undefined} />
          )}
        </Field>
      </div>
    </>
  );
}
