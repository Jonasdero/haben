import { currentYear } from "@haben/core";
import { Link, useRouteContext, useRouterState } from "@tanstack/react-router";
import type { KeyboardEvent, ReactNode } from "react";
import { EINKLAPP_KUERZEL } from "../lib/tastenkuerzel.ts";
import { jahrText, laufendesJahr } from "../lib/jahre.ts";
import { ariaKuerzel } from "../lib/tastatur.ts";
import {
  NAV_GROUPS,
  STEUERBERATUNG_NAV,
  sichtbareNavGruppen,
  navRechtsform,
  aktiverNavLink,
  type EigeneSeiteNav as EigeneSeite,
  type NavGroup,
  type NavLink,
} from "../lib/navigation.ts";
import { releaseNotesUrl } from "../lib/release-notes.ts";
import { ROLLEN_LABEL, STEUERBERATUNG_START } from "../lib/rollen.ts";
import { BetreiberAngaben } from "./BetreiberAngaben.tsx";
import { EigeneSeiteLink } from "./EigeneSeiteLink.tsx";
import { FirmaListe, FirmaWechsler, ZumFirmenportal } from "./FirmaWechsler.tsx";
import { Icon } from "./Icon.tsx";
import { Kuerzel } from "./Kuerzel.tsx";
import { type FlyoutWeg, NavFlyout, weiter } from "./NavFlyout.tsx";
import { ThemePicker } from "./ThemePicker.tsx";
import { NewTabLink } from "./NewTabLink.tsx";

/** Name eines Symbols der eingeklappten Leiste, beim Überfahren und mit Fokus (styles.css, .nav-tip); der Name für
 * Hilfstechnik steht im aria-label des Elements */
export function NavTip({ children }: { children: ReactNode }) {
  return (
    <span className="nav-tip" aria-hidden="true">
      {children}
    </span>
  );
}

interface CollapseButtonProps {
  collapsed: boolean;
  onToggleCollapse: () => void;
}

function CollapseSidebarButton({ collapsed, onToggleCollapse }: CollapseButtonProps) {
  return (
    <button
      type="button"
      className="nav-link nav-collapse-btn nav-tip-anker"
      aria-expanded={!collapsed}
      // Ausgeklappt kommt der Name aus dem Text, sonst passte das sichtbare Kürzel nicht zu einem aria-label
      // (axe: label-content-name-mismatch, WCAG 2.5.3); das Kürzel steht in aria-keyshortcuts
      aria-label={collapsed ? "Seitenleiste ausklappen" : undefined}
      aria-keyshortcuts={ariaKuerzel(EINKLAPP_KUERZEL)}
      onClick={onToggleCollapse}
    >
      <Icon name={collapsed ? "sidebar-open" : "sidebar-close"} />
      <span className="nav-collapse-label">
        <span className="visually-hidden">Seitenleiste </span>Einklappen
      </span>
      {!collapsed && <Kuerzel tasten={EINKLAPP_KUERZEL} className="nav-kbd" aria-hidden="true" />}
      {collapsed && (
        <NavTip>
          Seitenleiste ausklappen <Kuerzel tasten={EINKLAPP_KUERZEL} />
        </NavTip>
      )}
    </button>
  );
}

interface NavBodyProps extends CollapseButtonProps {
  onSignOut: () => void;
}

interface NavRailProps extends NavBodyProps {
  openFlyout: { key: string; weg: FlyoutWeg } | null;
  onFlyoutOpen: (key: string, weg: FlyoutWeg) => void;
  /** Schließt nur das Flyout mit diesem Schlüssel, nie ein inzwischen geöffnetes anderes */
  onFlyoutClose: (key: string) => void;
}

function routeAktiv(pathname: string, to: string): boolean {
  return pathname === to || pathname.startsWith(`${to}/`);
}

/**
 * Link der Navigation; aktiv ist nur der eine, der am genauesten zur Adresse passt (aktiverNavLink). Der Router markiert
 * selbst nur den genauen Pfad, sonst stünde auf /lieferscheine/… kein Link als aktiv. Wie beim Router zählt die
 * Adresse, zu der es geht, damit nie zwei Links zugleich markiert sind.
 */
function NavEintrag({ link, gruppen }: { link: NavLink; gruppen: readonly NavGroup[] }) {
  const aktiv = useRouterState({ select: (state) => aktiverNavLink(state.location.pathname, gruppen) === link.to });
  return (
    <Link
      to={link.to}
      className="nav-link"
      activeOptions={{ exact: true, includeSearch: false }}
      data-status={aktiv ? "active" : undefined}
      aria-current={aktiv ? "page" : undefined}
    >
      <Icon name={link.icon} />
      {link.label}
    </Link>
  );
}

interface EigeneSeitenProps {
  seiten: readonly EigeneSeite[];
  position: EigeneSeite["position"];
  leiste?: { pathname: string; open: FlyoutWeg | null; onOpen: (weg: FlyoutWeg) => void; onClose: () => void };
}

function EigeneSeiten({ seiten, position, leiste }: EigeneSeitenProps) {
  const gruppe = seiten.filter((seite) => seite.position === position);
  if (!gruppe.length) return null;
  const davor = position === "before";
  const label = davor ? "Eigene Seiten vor der Navigation" : "Eigene Seiten";
  const links = gruppe.map((seite) => <EigeneSeiteLink key={seite.id} seite={seite} imMenue />);
  if (leiste) {
    const { pathname, ...flyout } = leiste;
    const aktiv = gruppe.some((seite) => pathname === `/seiten/${seite.id}`);
    return (
      <NavFlyout label={label} icon={davor ? "link" : "embed"} active={aktiv} {...flyout}>
        {links}
      </NavFlyout>
    );
  }
  return (
    <div className="nav-group" role="group" aria-label={label}>
      {!davor && (
        <div className="nav-group-label" aria-hidden="true">
          Eigene Seiten
        </div>
      )}
      {links}
    </div>
  );
}

function NavAccountActions({ onSignOut }: { onSignOut: () => void }) {
  const { betreiber } = useRouteContext({ from: "/_app" });
  return (
    <>
      <NewTabLink href="https://haben.app/" className="nav-link nav-foot-link">
        <Icon name="docs" />
        Dokumentation
      </NewTabLink>
      {/* AGPL § 13: Nutzer im Netz bekommen den Quellcode */}
      <a href="https://github.com/Speicherstadt/haben" className="nav-link nav-foot-link">
        <Icon name="code" />
        Quellcode (AGPL)
      </a>
      <button type="button" className="nav-link nav-foot-link" onClick={onSignOut}>
        <Icon name="logout" />
        Abmelden
      </button>
      <ThemePicker />
      <BetreiberAngaben betreiber={betreiber} ort="navigation" />
      <a className="nav-version" href={releaseNotesUrl(__HABEN_VERSION__)} title="Versionshinweise auf GitHub">
        Haben {__HABEN_VERSION__}
      </a>
    </>
  );
}

function NavUser({ flyout = false }: { flyout?: boolean }) {
  const { user, wirtschaftsjahrBeginn } = useRouteContext({ from: "/_app" });
  return (
    <div className={flyout ? "nav-user nav-flyout-user" : "nav-user"}>
      <Avatar />
      <span className="nav-user-text">
        <span className="nav-user-name">{user.name}</span>
        <span className="nav-user-meta">
          {user.role === "inhaber"
            ? `Geschäftsjahr ${jahrText(laufendesJahr(wirtschaftsjahrBeginn), wirtschaftsjahrBeginn)}`
            : `${ROLLEN_LABEL[user.role]} · nur lesen`}
        </span>
      </span>
    </div>
  );
}

function Avatar() {
  const { user } = useRouteContext({ from: "/_app" });
  return (
    <span className="nav-avatar" aria-hidden="true">
      {user.name.trim().charAt(0).toUpperCase() || "?"}
    </span>
  );
}

type Gruppen = { sichtbareGruppen: readonly NavGroup[] };

function NavRailBody({ collapsed, onToggleCollapse, sichtbareGruppen, openFlyout, onFlyoutOpen, onFlyoutClose, onSignOut }: NavRailProps & Gruppen) {
  const { firma, firmen, firmenportal, eigeneSeiten, user } = useRouteContext({ from: "/_app" });
  const inhaber = user.role === "inhaber";
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const flyout = (key: string) => ({
    open: openFlyout?.key === key ? openFlyout.weg : null,
    onOpen: (weg: FlyoutWeg) => onFlyoutOpen(key, weg),
    onClose: () => onFlyoutClose(key),
  });
  return (
    <>
      {firmenportal ? (
        // Kein Flyout: Der Link führt aus Haben hinaus, die Liste der Firmen kennt nur das Ziel
        <a href={`${firmenportal}/?von=haben`} className="nav-link nav-rail-link nav-tip-anker" aria-label="Zum Firmenportal">
          <Icon name="company" />
          <NavTip>Zum Firmenportal</NavTip>
        </a>
      ) : (
        firmen.length > 0 && (
          <NavFlyout label="Firma wechseln" icon="company" zusatz={firma} {...flyout("firma")}>
            <FirmaListe key={openFlyout?.key === "firma" ? "open" : "closed"} andere={firmen} />
          </NavFlyout>
        )
      )}
      <EigeneSeiten seiten={eigeneSeiten} position="before" leiste={{ pathname, ...flyout("eigene-seiten-davor") }} />
      <Link to={inhaber ? "/" : STEUERBERATUNG_START} className="nav-link nav-rail-link nav-tip-anker" aria-label="Übersicht" activeOptions={{ exact: true }}>
        <Icon name="overview" />
        <NavTip>Übersicht</NavTip>
      </Link>
      {sichtbareGruppen.map((group) => (
        <NavFlyout
          key={group.label}
          label={group.label}
          icon={group.icon}
          hinweis={group.hinweis}
          active={group.links.some((link) => routeAktiv(pathname, link.to))}
          {...flyout(group.label)}
        >
          {group.links.map((link) => (
            <NavEintrag key={link.to} link={link} gruppen={sichtbareGruppen} />
          ))}
        </NavFlyout>
      ))}
      <EigeneSeiten seiten={eigeneSeiten} position="after" leiste={{ pathname, ...flyout("eigene-seiten") }} />
      <div className="nav-spacer" />
      <div className="nav-foot nav-foot-rail">
        {inhaber && (
          <Link to="/einstellungen" className="nav-link nav-rail-link nav-tip-anker" aria-label="Einstellungen">
            <Icon name="settings" />
            <NavTip>Einstellungen</NavTip>
          </Link>
        )}
        <NavFlyout label={`${user.name} · Konto & Darstellung`} icon="info" {...flyout("konto")} triggerContent={<Avatar />}>
          <NavUser flyout />
          <NavAccountActions onSignOut={onSignOut} />
        </NavFlyout>
      </div>
      {/* Ganz unten, an derselben Stelle wie ausgeklappt */}
      <CollapseSidebarButton collapsed={collapsed} onToggleCollapse={onToggleCollapse} />
    </>
  );
}

function NavExpandedBody({ collapsed, onToggleCollapse, sichtbareGruppen, onSignOut }: NavBodyProps & Gruppen) {
  const { firmen, firmenportal, eigeneSeiten, user } = useRouteContext({ from: "/_app" });
  const inhaber = user.role === "inhaber";
  return (
    <>
      {/* Firma wechseln (#504), mit HABEN_FIRMENPORTAL_URL stattdessen der Link „Zum Firmenportal“; sonst nur mit anderen Firmen. Als Erstes im rollenden Menü */}
      {firmenportal ? <ZumFirmenportal url={firmenportal} /> : firmen.length > 0 && <FirmaWechsler andere={firmen} />}
      <EigeneSeiten seiten={eigeneSeiten} position="before" />
      <Link to={inhaber ? "/" : STEUERBERATUNG_START} className="nav-link" activeOptions={{ exact: true }}>
        <Icon name="overview" />
        <span className="nav-collapse-label">Übersicht</span>
      </Link>
      {sichtbareGruppen.map((group) => (
        <div key={group.label} className="nav-group" role="group" aria-label={group.label}>
          <div className="nav-group-label" aria-hidden="true">
            {group.label}
          </div>
          {group.links.map((link) => (
            <NavEintrag key={link.to} link={link} gruppen={sichtbareGruppen} />
          ))}
        </div>
      ))}
      <EigeneSeiten seiten={eigeneSeiten} position="after" />
      <div className="nav-spacer" />
      <div className="nav-foot">
        <NavUser />
        {inhaber && (
          <Link to="/einstellungen" className="nav-link nav-foot-link">
            <Icon name="settings" />
            Einstellungen
          </Link>
        )}
        <NavAccountActions onSignOut={onSignOut} />
      </div>
      {/* Ganz unten, wie eingeklappt; am Handy verborgen */}
      <CollapseSidebarButton collapsed={collapsed} onToggleCollapse={onToggleCollapse} />
    </>
  );
}

// Die Symbole der eingeklappten Leiste von oben nach unten: Marke und Lupe stehen vor den Fassungen in der Navigation
const SYMBOLE = ".brand, .nav-search-btn, .nav-variante-rail :is(.nav-rail-trigger, .nav-rail-link, .nav-collapse-btn)";

/** Eingeklappt am Desktop wandern ↑/↓ von Symbol zu Symbol, Marke und Lupe eingeschlossen; im Flyout übernimmt NavFlyout.
 * Kein Pfeil aus der Leiste erreicht die Seite (die Beleg-Ansicht blättert sonst mit ← →). An der Navigation (`<nav>`) */
export function symbolWechseln(event: KeyboardEvent<HTMLElement>) {
  if (!event.key.startsWith("Arrow") || !document.documentElement.dataset.nav || !window.matchMedia("(min-width: 861px)").matches) return;
  const ziel = event.target as HTMLElement;
  const symbole = [...event.currentTarget.querySelectorAll<HTMLElement>(SYMBOLE)].filter((symbol) => !symbol.closest(".nav-flyout"));
  const amSymbol = symbole.includes(ziel);
  if (!amSymbol && !ziel.closest(".nav-flyout")) return;
  event.stopPropagation();
  const schritt = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
  if (!schritt || !amSymbol) return;
  event.preventDefault();
  weiter(symbole, schritt);
}

/** Beide Fassungen im DOM, CSS zeigt eine (display: contents, die Kinder bleiben Teil von .nav-body); so liefert der
 * Server die eingeklappte Leiste schon fertig */
export function NavVarianten(props: NavRailProps) {
  const kontext = useRouteContext({ from: "/_app" });
  const inhaber = kontext.user.role === "inhaber";
  const sichtbareGruppen = sichtbareNavGruppen(inhaber ? NAV_GROUPS : STEUERBERATUNG_NAV, {
    ...navRechtsform(kontext, currentYear()),
    hatMitarbeiter: kontext.hatMitarbeiter,
    ausgeblendet: inhaber ? kontext.ausgeblendet : [],
  });
  return (
    <>
      <div className="nav-variante nav-variante-voll">
        <NavExpandedBody {...props} sichtbareGruppen={sichtbareGruppen} />
      </div>
      <div className="nav-variante nav-variante-rail">
        <NavRailBody {...props} sichtbareGruppen={sichtbareGruppen} />
      </div>
    </>
  );
}
