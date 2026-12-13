import { getRouteApi } from "@tanstack/react-router";
import { type FormEvent, useId } from "react";
import { authClient } from "../lib/auth-client.ts";
import { PASSWORT_MIN } from "../lib/passwort.ts";
import { useAction } from "../lib/use-action.ts";
import { Field } from "./Field.tsx";
import { NoticeBanner } from "./NoticeBanner.tsx";
import { nachPruefung } from "../lib/felder-pruefen.ts";

const errorMessages: Partial<Record<string, string>> = {
  INVALID_PASSWORD: "Das bisherige Passwort stimmt nicht.",
  PASSWORD_TOO_SHORT: `Das neue Passwort muss mindestens ${PASSWORT_MIN} Zeichen lang sein.`,
  PASSWORD_TOO_LONG: "Das neue Passwort darf höchstens 128 Zeichen lang sein.",
  PASSWORD_UNCHANGED: "Wähle ein anderes neues Passwort.",
  CREDENTIAL_ACCOUNT_NOT_FOUND: "Für dieses Konto ist kein Passwort hinterlegt.",
};

const app = getRouteApi("/_app");

export function PasswordCard() {
  const { busy, notice, run } = useAction();
  // „Nur mit Passkey anmelden“ (#2280): Der Wechsel geht weiter, das neue Passwort gilt aber erst nach dem Wiederzulassen (#2302)
  const { nurPasskey } = app.useRouteContext().user;
  const hinweisId = useId();

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const values = new FormData(event.currentTarget);
    const newPassword = String(values.get("newPassword"));
    await run(async () => {
      if (newPassword !== values.get("confirmPassword")) throw new Error("Die neuen Passwörter stimmen nicht überein.");
      const { error } = await authClient.changePassword({
        currentPassword: String(values.get("currentPassword")),
        newPassword,
        revokeOtherSessions: true,
      });
      if (error) {
        if (error.status === 401) throw new Error("Bitte erneut anmelden.");
        throw new Error(errorMessages[error.code ?? ""] ?? "Das Passwort konnte nicht geändert werden.");
      }
      window.location.assign("/login");
    });
  }

  return (
    <section className="card" aria-labelledby="password-heading">
      <h2 id="password-heading">Passwort ändern</h2>
      <p className="small muted">Beim Ändern des Passworts wirst du auf allen Geräten abgemeldet, auch in diesem Browser.</p>
      {nurPasskey && (
        // Ein Element: .banner ist ein Flex-Container und setzte Text und Hervorhebung sonst in Spalten
        <div id={hinweisId} className="banner banner-info">
          <span>
            Die Anmeldung mit Passwort ist abgeschaltet. Das neue Passwort gilt erst, wenn du oben unter Passkeys <strong>Passwort wieder zulassen</strong>{" "}
            wählst.
          </span>
        </div>
      )}
      <form noValidate className="stack" method="post" onSubmit={nachPruefung(onSubmit)}>
        <Field label="Bisheriges Passwort">
          {(control) => <input {...control} name="currentPassword" type="password" autoComplete="current-password" required />}
        </Field>
        <Field label="Neues Passwort" hint="Mindestens 12 Zeichen.">
          {(control) => <input {...control} name="newPassword" type="password" autoComplete="new-password" minLength={PASSWORT_MIN} maxLength={128} required />}
        </Field>
        <Field label="Neues Passwort bestätigen">
          {(control) => <input {...control} name="confirmPassword" type="password" autoComplete="new-password" required />}
        </Field>
        <div className="actions">
          <button type="submit" className="btn btn-primary" disabled={busy} aria-describedby={nurPasskey ? hinweisId : undefined}>
            Passwort ändern
          </button>
        </div>
      </form>
      <NoticeBanner notice={notice} />
    </section>
  );
}
