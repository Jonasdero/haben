import { decrypt } from "../../crypto.ts";
import { MailError } from "./errors.ts";
import { createGraphTransport } from "./graph/send.ts";
import { type TokenProvider, tokenProviderFor } from "./graph/token.ts";
import type { MailSettingsRow, MailTransport } from "./transport.ts";

export type { TokenProvider };

/**
 * Tokenanbieter für die App aus dem Zugang für Microsoft 365. Ihn nutzen auch die Belege per E-Mail (Abruf aus einem
 * Postfach über Graph), damit eine App-Registrierung für Versand und Abruf reicht.
 */
export function graphTokenProvider(settings: MailSettingsRow): TokenProvider {
  const { transport, graphTenantId, graphClientId, graphAuth, graphThumbprint, ciphertext } = settings;
  // Die Tabelle erzwingt das für `graph` (CHECK mail_settings_transport); die Prüfung ist für die Typen
  if (
    transport !== "graph" ||
    graphTenantId === null ||
    graphClientId === null ||
    graphAuth === null ||
    ciphertext === null ||
    (graphAuth === "certificate" && graphThumbprint === null)
  ) {
    throw new MailError("Der Zugang für Microsoft 365 ist unvollständig.");
  }
  return tokenProviderFor({
    tenantId: graphTenantId,
    clientId: graphClientId,
    auth: graphAuth,
    thumbprint: graphThumbprint,
    secret: new TextDecoder().decode(decrypt(ciphertext)),
  });
}

/**
 * Microsoft Graph (Exchange Online): App-only mit Client Secret oder Zertifikat, Versand als Postfach `graph_mailbox`, sonst
 * als Absenderadresse; das kann ein Benutzerpostfach oder eine Shared Mailbox sein.
 */
export function graphTransport(settings: MailSettingsRow): MailTransport {
  return createGraphTransport(settings.graphMailbox || settings.fromAddress, { tokenProvider: graphTokenProvider(settings) });
}
