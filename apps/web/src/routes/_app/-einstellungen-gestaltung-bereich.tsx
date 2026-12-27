import { getRouteApi, useNavigate } from "@tanstack/react-router";
import { Fragment } from "react";
import { AccentColorCard } from "../../components/AccentColorCard.tsx";
import { FooterCard } from "../../components/FooterCard.tsx";
import { LetterheadBackgroundCard, LetterheadOptionsCard } from "../../components/GestaltungCards.tsx";
import { LayoutsCard } from "../../components/LayoutsCard.tsx";
import { MarkenprofileCard } from "../../components/MarkenprofileCard.tsx";
import { MarkenprofilKontext } from "../../components/markenprofil-kontext.ts";

const route = getRouteApi("/_app/einstellungen");

/**
 * Bereich Beleggestaltung: die Markenprofile (#245), darunter die Gestaltung des gewählten Profils. Mit dem Profil
 * beginnen die Karten neu, damit keine offene Eingabe des einen Profils im anderen landet.
 */
export function GestaltungBereich() {
  const navigate = useNavigate();
  const profil = route.useSearch().profil ?? null;
  const { company, logo, background, design, layouts, layoutHints, fonts, footerPreview, markenprofile, bankverbindungen, costCenters } = route.useLoaderData();
  const waehlen = (neu: string | null) =>
    void navigate({ to: "/einstellungen", search: { bereich: "gestaltung", ...(neu ? { profil: neu } : {}) }, replace: true, resetScroll: false });
  return (
    <MarkenprofilKontext.Provider value={profil}>
      <MarkenprofileCard profile={markenprofile} bankverbindungen={bankverbindungen} kostenstellen={costCenters} gewaehlt={profil} onWaehlen={waehlen} />
      <Fragment key={profil ?? ""}>
        <LetterheadOptionsCard design={design} logo={logo?.sha256 ?? null} hints={layoutHints} />
        <LetterheadBackgroundCard design={design} background={background?.sha256 ?? null} hints={layoutHints} />
        <AccentColorCard color={design.accent} fromLayout={design.accentFromLayout} hint={layoutHints.accent} />
        <FooterCard design={design} seller={company} preview={footerPreview} hints={layoutHints} hidden={design.footerHidden && background !== null} />
        <LayoutsCard design={design} layouts={layouts} fonts={fonts} logo={logo?.sha256 ?? null} background={background?.sha256 ?? null} />
      </Fragment>
    </MarkenprofilKontext.Provider>
  );
}
