// Strukturiert (#113): Tabellen mit Gitterlinien, Infoblock und weitere Referenzen als Tabelle oder im Kasten,
// Gesamtbetrag im Kasten. Für B2B und öffentliche Auftraggeber. Vorgabe IBM Plex Sans. Nach DIN 5008 Form B.
#import "layout-basis.typ": *

#show: seite.with(groesse: 9pt)

// Option „Tabelle“: mit Gitter (Vorgabe) oder mit Streifen: Kopf und Gesamtbetrag auf voller Akzentfarbe, jede zweite Position
// hell hinterlegt, keine Linien, ebenso der Zahlungsplan
#let mit-streifen = option("tabelle", "gitter") == "streifen"
#let kopf(body, farbe: ink) = medium(text(size: 7.8pt, fill: farbe, body))
#let gitter = 0.4pt + rule
#let flaeche(x, y) = if y == 0 { accent.lighten(90%) } else { none }
#let auf-akzent = schrift-auf(accent)
#let kasten(inhalt) = block(width: 100%, inset: 2.4mm - ueberstand(2.4mm), outset: ueberstand(2.4mm), stroke: gitter, inhalt)

// Option „infoblock“: als Tabelle mit Gitter (Vorgabe) oder im Kasten
#let form = option("infoblock", "gitter")

#logo()
#anschrift()
#if form == "kasten" { infoblock(rahmen: kasten) } else {
  place(top + left, dx: spiegel.info-links - links, dy: info-oben - oben - 1.4mm, box(width: spiegel.info-breite, {
    set text(size: 8.3pt)
    info-tabelle(info-rechts, stroke: gitter)
  }))
}
#bis-betreff()
#if form == "kasten" { info-ueberlauf(trenner: gitter, innen: 2.4mm, rahmen: inhalt => block(width: 100%, inset: (x: 2.4mm - ueberstand(2.4mm)), outset: (x: ueberstand(2.4mm)), stroke: gitter, inhalt)) } else if info-rest.len() > 0 {
  set text(size: 8.3pt)
  info-tabelle(info-rest, paare: 2, stroke: gitter)
  v(5mm)
}
#titel(groesse: 15pt)
#einleitung()
#if mit-streifen {
  let hinterlegt = jede-zweite(d.lines)
  positionen(kopf: kopf.with(farbe: auf-akzent), stroke: none, fill: streifen(accent, hinterlegt: y => hinterlegt.at(y - 1, default: false)))
  // Alle Flächen enden an derselben Kante
  summen(stil: "kasten", flaeche: accent, kasten-text: auf-akzent, kasten-innen: 1.6mm)
  abschluss(kopf: kopf.with(farbe: auf-akzent), stroke: none, fill: streifen(accent))
} else {
  positionen(kopf: kopf, stroke: gitter, fill: flaeche, inset: (x: 1.8mm, y: 1.9mm))
  summen(stil: "kasten", flaeche: accent.lighten(90%))
  abschluss(kopf: kopf, stroke: gitter)
}
