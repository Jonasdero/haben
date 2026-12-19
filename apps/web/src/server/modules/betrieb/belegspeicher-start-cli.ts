import { routeConsoleThroughLogger } from "../../log.ts";
import { storageContents, storageKeyId } from "../../storage.ts";
import { belegspeicherPruefen } from "./belegspeicher-start.ts";

// Läuft vor dem Server (deploy/entrypoint.sh, deploy/dev/start.sh): Passt der Bestand nicht, endet es mit Code 1, der Container startet nicht
routeConsoleThroughLogger({ component: "storage_check" });

const meldung = belegspeicherPruefen(await storageContents(), storageKeyId());
if (meldung) {
  console.error(meldung);
  process.exit(1);
}
