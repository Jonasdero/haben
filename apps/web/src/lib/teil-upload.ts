import { createMiddleware } from "@tanstack/react-start";
import { darf } from "./rollen.ts";
import { ssoFetch } from "./sso-erneuerung.ts";
import { grosseDateienAuslagern, verweisId } from "./teil-upload-transfer.ts";

/*
 * Große Uploads in Teilen (#1301): Keine Anfrage an den Server wird größer als TEIL_GROESSE und ein wenig Formular drumherum.
 * So geht jeder Upload auch durch Proxys mit fester Grenze, etwa Cloudflare (100 MB) oder ein knapp eingestelltes nginx.
 * Die Middleware hängt an jeder Server Function (start.ts): Der Browser lädt mehrere Dateien einzeln und große in Teilen
 * vorab über /api/hochladen hoch und schickt nur einen Verweis; der Server setzt dort die fertige Datei wieder ein. Ein
 * Formular mit mehreren Dateien liest die Funktion mit `formDateien` (server/teil-upload.ts), eine nach der anderen; eine
 * einzelne Datei bekommt sie als `File`. Ihre Grenzen prüft die Funktion selbst.
 */

const hatVerweise = (form: FormData) => [...form.values()].some((wert) => verweisId(wert) !== null);

export const teilUploadMiddleware = createMiddleware({ type: "function" })
  .client(async ({ data, next }) => {
    if ((data as unknown) instanceof FormData) await grosseDateienAuslagern(data as unknown as FormData, ssoFetch);
    return next();
  })
  .server(async ({ data, next }) => {
    const form = data as unknown;
    if (!(form instanceof FormData) || !hatVerweise(form)) return next();
    // Erst hier geladen: start.ts läuft auch im Browser, und der Server-Teil zöge Dateisystem und Anmeldung mit
    const [{ verweiseAufloesen, uploadsEntfernen }, { sessionUser }, { getRequestHeaders }] = await Promise.all([
      import("../server/teil-upload.ts"),
      import("../server/rollen.ts"),
      import("@tanstack/react-start/server"),
    ]);
    // Ohne Sitzung oder Inhaberrecht bleibt das Formular, wie es ist; die Prüfung der Funktion lehnt dann ab. Uploads legt
    // nur der Inhaber an (/api/hochladen); ein Konto, das seither nur noch lesen darf, setzt so auch keinen alten mehr ein
    const user = await sessionUser(getRequestHeaders());
    if (!user || !darf(user.role, "inhaber")) return next();
    const ids = await verweiseAufloesen(user.id, form);
    try {
      return await next();
    } finally {
      await uploadsEntfernen(ids);
    }
  });
