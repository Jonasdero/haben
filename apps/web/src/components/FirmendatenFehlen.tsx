import { Link } from "@tanstack/react-router";

/**
 * Was in den Firmendaten fehlt, wie auf der Jahreserklärung: die Sätze vom Server („In den Firmendaten fehlen Firmenname
 * und Steuernummer.“) und ein Link in die Firmendaten. Steht im Text eines Banners oder eines Sperrgrunds.
 */
export function FirmendatenFehlen({ saetze }: { saetze: string[] }) {
  return (
    <>
      {saetze.join(" ")}{" "}
      <Link to="/einstellungen" search={{ bereich: "firma" }}>
        Zu den Firmendaten
      </Link>
    </>
  );
}
