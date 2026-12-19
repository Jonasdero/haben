import { compareWisoGoBd, WisoParseError } from "@haben/import";
import { createServerFn } from "@tanstack/react-start";
import { UserError } from "../errors.ts";
import { authMiddleware } from "../middleware.ts";
import { MAX_WISO_CSV_SIZE } from "../modules/archiv/index.ts";
import { formDateien } from "../teil-upload.ts";

function files(input: unknown) {
  if (!(input instanceof FormData)) throw new UserError("FormData erwartet");
  // Zwei Dateien in einem Formular stellt die Middleware zurück (server/teil-upload.ts); die Grenze gilt vor dem Lesen
  const [bookings] = formDateien(input, "bookings");
  const [trialBalance] = formDateien(input, "trialBalance");
  if (!bookings || bookings.size === 0) throw new UserError("Bitte die GoBD-Buchungsliste auswählen.");
  if (!trialBalance || trialBalance.size === 0) throw new UserError("Bitte die GoBD-SuSa auswählen.");
  if (bookings.size + trialBalance.size > MAX_WISO_CSV_SIZE) throw new UserError("Die beiden Dateien sind zusammen größer als 100 MB.");
  return { bookings, trialBalance };
}

export const checkWisoGoBd = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(files)
  .handler(async ({ data }) => {
    const bookings = new Uint8Array(await data.bookings.arrayBuffer());
    const trialBalance = new Uint8Array(await data.trialBalance.arrayBuffer());
    try {
      return compareWisoGoBd(bookings, trialBalance);
    } catch (error) {
      if (error instanceof WisoParseError) throw new UserError(error.message);
      throw error;
    }
  });
