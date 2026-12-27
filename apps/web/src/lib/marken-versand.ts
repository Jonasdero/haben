/* Eigene E-Mail-Angaben eines Markenprofils (#245): Wo sie fehlen, gelten Absender, Vorlagen und Signatur für alle Marken. */

export const hatAbsender = (p: { mailFromAddress: string; mailFromName: string; mailReplyTo: string }) =>
  Boolean(p.mailFromAddress || p.mailFromName || p.mailReplyTo);

export const hatVorlagen = (p: { mailTemplates: object }) => Object.keys(p.mailTemplates).length > 0;

export const hatSignatur = (p: { mailSignature: string }) => p.mailSignature !== "";
