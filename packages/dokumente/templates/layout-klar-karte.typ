// Klar mit Kerndaten auf Karte oder als Kacheln (#113, #1953, Option „Kerndaten“ von Klar): die Kerndaten rechts auf hellen Flächen in der
// Akzentfarbe, der Absender groß links oben.
// Vorgabe Inter. Anschriftfeld nach DIN 5008 Form B.
#import "layout-basis.typ": *

#show: seite.with(groesse: 9.5pt)

// Ohne Logo steht der Name groß links oben
#if d.at("logo", default: none) == none { place(top + left, dy: 2mm, kopf-name(semibold(text(size: 15pt, fill: accent, d.author)))) }
// Logo rechtsbündig mit Infoblock und Tabelle
#logo()
#anschrift()
#let karte(inhalt) = block(width: 100%, fill: accent.lighten(90%), inset: 3.5mm - ueberstand(3.5mm), outset: ueberstand(3.5mm), radius: 1.6mm, inhalt)
// Option „Kerndaten“: alle auf einer Karte oder je Angabe eine Kachel
#if option("kerndaten", "karte") == "kacheln" {
  let kacheln = info-kacheln()
  place(top + left, dx: spiegel.info-links - links, dy: info-oben - oben, kacheln)
  bis-betreff(ueber: kacheln)
} else {
  infoblock(label-farbe: accent, wert-gewicht: "medium", dy: 0mm, rahmen: karte)
  bis-betreff()
}
#info-ueberlauf(label-farbe: accent, rahmen: karte)
#titel(groesse: 18pt)
#einleitung()
#positionen()
#summen()
#abschluss()
