import { StrictMode, startTransition } from "react";
import { hydrateRoot } from "react-dom/client";
import { config } from "zod/v4/core";

// Zod prüft beim Anlegen eines Schemas, ob dynamischer Code erlaubt ist. Vor dem Laden der Routen ausschalten.
config({ jitless: true });
const { StartClient } = await import("@tanstack/react-start/client");

startTransition(() => {
  hydrateRoot(
    document,
    <StrictMode>
      <StartClient />
    </StrictMode>,
  );
});
