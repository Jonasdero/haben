import { useState } from "react";
import { ForeignInvoiceImport } from "./ForeignInvoiceImport.tsx";
import { PostfachAusgang } from "./PostfachAusgang.tsx";

/** „Ausgangsrechnung hochladen“ und „Zu übernehmen“ auf der Seite Rechnungen; nach einem Upload lädt die Liste neu (#4170) */
export function AusgangsrechnungEingang({ importing, onClose, eingehend }: { importing: boolean; onClose: () => void; eingehend: string | undefined }) {
  const [stand, setStand] = useState(0);
  return (
    <>
      {importing && <ForeignInvoiceImport onClose={onClose} onEingeliefert={() => setStand((n) => n + 1)} />}
      <PostfachAusgang eingehend={eingehend} stand={stand} />
    </>
  );
}
