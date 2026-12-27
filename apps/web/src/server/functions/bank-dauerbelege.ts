import { createServerFn } from "@tanstack/react-start";
import { authMiddleware } from "../middleware.ts";
import { umsaetzeMitNeuemPreis } from "../modules/bank/index.ts";

/** Für „Zu erledigen“ in der Übersicht: Abbuchungen mit anderem Betrag als im Dauerbeleg (#4053). Ein Fehler hier lässt nur die Aufgabe weg, nicht die Seite */
export const getDauerbelegPreise = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(() =>
    umsaetzeMitNeuemPreis().catch((error: unknown) => {
      console.error("Dauerbelege: Abbuchungen mit anderem Betrag nicht ermittelt", error);
      return null;
    }),
  );
