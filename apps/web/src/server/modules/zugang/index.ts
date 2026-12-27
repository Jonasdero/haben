/*
 * Zugänge (Roadmap Platz 10, Stufe 1): Einladungen für weitere Zugänge, Konten sperren und entfernen, Links für ein
 * neues Passwort, Änderungen seit dem letzten Besuch, Karten der Übersicht je Benutzer. Rollen, Sitzung und Einlösen von
 * Einladung und Link stehen in der Infrastruktur (server/rollen.ts, server/anmeldung.ts, server/passwort-link.ts), weil
 * Better Auth und die Middleware sie brauchen.
 *
 * Öffentliche Schnittstelle des Moduls: Andere Module, Server Functions und Routen importieren nur von hier
 * (Modulgrenzen, scripts/modulgrenzen/regel.ts).
 */
export {
  createInvitation,
  EINLADUNG_GUELTIG_STUNDEN,
  invitationInputSchema,
  listInvitations,
  revokeInvitation,
  type InvitationStatus,
} from "./einladungen.ts";
export { requireFreshForOwner, requireLocalManagement, ZugangError } from "./verwaltung.ts";
export { allowPasswordLogin, listAccounts, listSsoAccounts, lockAccount, recentLogins, removeAccount, unlockAccount } from "./zugaenge.ts";
export { createPasswordLink, openPasswordLinks, PASSWORT_LINK_GUELTIG_STUNDEN, revokePasswordLink } from "./passwort-links.ts";
export { changesSince, changesSinceLastVisit, type Aenderungen } from "./aenderungen.ts";
export { loadOverviewCards, overviewCardsSchema, saveOverviewCards } from "./uebersicht-karten.ts";
