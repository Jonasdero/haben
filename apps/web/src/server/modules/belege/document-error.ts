import { UserError } from "../../errors.ts";

/** Fehler an Belegen, die die Person lesen soll; eigene Datei, damit die Teile von documents.ts ihn ohne Ring importieren */
export class DocumentError extends UserError {}
