// Flächen und Hervorhebungen der Layoutoptionen (#1953): Schrift auf vollen Flächen, Streifen, Kacheln und betonte Beträge.
// Ohne Belegdaten, alles kommt als Argument; layout-basis.typ reicht sie an die Layouts weiter.

// Schrift auf einer vollen Fläche: weiß oder schwarz, was sich nach WCAG 2.2 besser liest; dieselbe Regel wie inkOnAccent
// (packages/core/src/accent.ts)
#let schrift-auf(farbe) = {
  let kanal(anteil) = {
    let wert = anteil / 100%
    if wert <= 0.04045 { wert / 12.92 } else { calc.pow((wert + 0.055) / 1.055, 2.4) }
  }
  let (r, g, b, ..) = farbe.components()
  let hell = 0.2126 * kanal(r) + 0.7152 * kanal(g) + 0.0722 * kanal(b) + 0.05
  if 1.05 / hell >= hell / 0.05 { white } else { black }
}

// Flächen einer Tabelle mit Streifen: Kopf in voller Farbe, danach hell, wo hinterlegt(y) gilt; Vorgabe ist jede zweite Zeile
#let streifen(farbe, hinterlegt: calc.even) = (x, y) => if y == 0 { farbe } else if hinterlegt(y) { farbe.lighten(92%) }

// Je Zeile unter dem Tabellenkopf, ob sie zu jeder zweiten Position gehört. Überschrift, Textzeile und Zwischensumme
// (gegliedert) stehen in eigenen Zeilen und teilen die Fläche ihrer Position
#let jede-zweite(positionen) = positionen.enumerate().map(((i, l)) => {
  let zeilen = 1 + ("heading", "textAfterBlocks", "subtotal").filter(feld => l.at(feld, default: none) != none).len()
  (calc.odd(i),) * zeilen
}).flatten()

// Eine Angabe auf einer eigenen hellen Fläche
#let kachel(farbe, innen) = inhalt => block(width: 100%, fill: farbe.lighten(90%), inset: (x: innen, y: 2.2mm), radius: 1.2mm, inhalt)

// Betrag rechts neben der Überschrift. Haben beide nebeneinander keinen Platz, etwa bei eigenen Rändern, steht er rechts darunter
#let neben-ueberschrift(ueberschrift, betrag, abstand: 8mm) = layout(platz => {
  let rechts = align(right, betrag)
  let passt = measure(ueberschrift).width + abstand + measure(rechts).width <= platz.width
  if passt {
    grid(columns: (1fr, auto), column-gutter: abstand, align: (left + bottom, right + bottom), ueberschrift, rechts)
  } else {
    ueberschrift
    v(3mm)
    rechts
  }
})

// Betrag doppelt unterstrichen, wie der Abschluss einer Rechnung in der Buchhaltung
#let doppelt-unterstrichen(betrag, farbe) = context {
  let breite = measure(betrag).width
  stack(spacing: 0pt, betrag, v(1.4mm), line(length: breite, stroke: 0.5pt + farbe), v(0.9mm), line(length: breite, stroke: 0.5pt + farbe))
}
