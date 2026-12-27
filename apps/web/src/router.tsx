import { getGlobalStartContext } from "@tanstack/react-start";
import { createRouter } from "@tanstack/react-router";
import { NichtGefunden, SeitenFehler } from "./components/Fehlerseiten.tsx";
import { routeTree } from "./routeTree.gen.ts";

export function getRouter() {
  const router = createRouter({
    routeTree,
    ssr: { nonce: getGlobalStartContext()?.nonce },
    scrollRestoration: true,
    defaultPreload: "intent",
    defaultNotFoundComponent: NichtGefunden,
    defaultErrorComponent: SeitenFehler,
    // Jede Seite entsteht je Pfad-Parameter neu: Beim Wechsel zu einem anderen Eintrag (etwa über die Schnellsuche) gehören
    // Formular, Meldungen und Rückfragen sonst weiter zum vorigen (#1839, #1843). Suchparameter wie ?jahr= lassen die Seite stehen
    defaultRemountDeps: ({ params }) => params,
  });
  // Beim Neuladen derselben Seite (`router.invalidate()` nach dem Speichern) merkt sich der Router die Rollposition zu Beginn
  // und setzt sie nach dem nächsten Aufbau: Wer dazwischen weiterrollt, spränge zurück. `onLoad` kommt unmittelbar vor dem
  // Aufbau; das zweite `onBeforeLoad` lässt ihn die Position dort noch einmal merken.
  // Mit TanStack/router#9416 setzt er beim Neuladen nichts mehr. Dann entfallen diese Zeilen, und eine Seite, die beim
  // Speichern wächst, oder ein neu gebauter Bereich braucht eine andere Lösung (rollposition.spec.ts)
  router.subscribe("onLoad", (geladen) => {
    if (!geladen.hrefChanged) router.emit({ ...geladen, type: "onBeforeLoad" });
  });
  return router;
}

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof getRouter>;
  }
}
