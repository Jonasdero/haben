// Jahresaufstellung des häuslichen Arbeitszimmers (#2934), A4 hoch: Kopf, je Zeitraum eine Tabelle der gebuchten Aufwendungen
// mit Fläche und betrieblichem/privatem Anteil, darunter die Jahrespauschale, am Ende die Hinweise. Alle Texte und Beträge
// kommen fertig formatiert als JSON über sys.inputs.data; diese Vorlage rechnet nichts und liest nur `d`.

// Beleg-Spalte: Ein Dateiname ohne Leerstelle (#3485) bricht in der Spalte um, statt in die Bezeichnung zu laufen
#import "footer-format.typ": zellentext

#let d = json(bytes(sys.inputs.data))

#let muted = rgb("666666")
#let ink = rgb("111111")
#let rule = rgb("d5d5d5")
#let semibold(body) = text(font: "IBM Plex Sans SmBld", body)

#set document(title: d.docTitle, author: d.firma)
#set text(font: "IBM Plex Sans", size: 9pt, fill: ink, lang: "de", region: "de", number-type: "lining", number-width: "tabular")
#set par(leading: 0.55em, spacing: 0.9em)
#set page(
  paper: "a4",
  margin: (top: 20mm, bottom: 20mm, left: 20mm, right: 20mm),
  footer: context grid(
    columns: (1fr, auto),
    text(size: 7.5pt, fill: muted, [#d.erstellt · #d.title]),
    text(size: 7.5pt, fill: muted, [Seite #counter(page).display() von #counter(page).final().first()]),
  ),
)

// Kopf: Titel, Betrieb und die Zeile der Anlage EÜR, um die es geht
#semibold(text(size: 15pt, d.title))
#linebreak()
#text(size: 9.5pt, [Betrieb: #d.firma])
#linebreak()
#text(size: 8.5pt, fill: muted, d.unterzeile)
#v(4mm)

// "Jahrespauschale oder tatsächliche Kosten": der Satz steht vor den Blöcken, nicht als Summe darunter
#block(fill: rgb("f4f4f4"), inset: 3mm, radius: 1mm, width: 100%, text(size: 8.5pt, d.leitung))

#v(3mm)

#if d.bloecke.len() == 0 {
  text(fill: muted, d.leer)
} else {
  for b in d.bloecke [
    #v(1mm)
    #semibold(text(size: 11pt, [Zeitraum #b.titel]))
    #v(1mm)
    #table(
      columns: (21mm, 22mm, 1fr, 32mm, 22mm, 22mm),
      align: (left + bottom, left + bottom, left + bottom, left + bottom, right + bottom, right + bottom),
      stroke: (x, y) => if y == 0 { (bottom: 0.6pt + ink) } else { (bottom: 0.4pt + rule) },
      inset: (x: 1.5mm, y: 1.1mm),
      table.header(
        text(size: 8pt, fill: muted, [Datum]),
        text(size: 8pt, fill: muted, [Beleg]),
        text(size: 8pt, fill: muted, [Bezeichnung]),
        text(size: 8pt, fill: muted, [Fläche]),
        text(size: 8pt, fill: muted, [betrieblich]),
        text(size: 8pt, fill: muted, [privat]),
      ),
      ..b.zeilen.map(z => (
        z.datum,
        zellentext(z.beleg),
        [#z.bezeichnung #text(size: 7.5pt, fill: muted, [#z.vermerk])],
        [#z.flaeche #if z.prozent != none [\ #text(size: 7.5pt, fill: muted, z.prozent)]],
        z.betrieblich,
        z.privat,
      )).flatten(),
      table.cell(colspan: 4, semibold("Summe " + b.titel)),
      semibold(b.summeBetrieblich),
      semibold(b.summePrivat),
    )
  ]
}

#if d.pauschale != none [
  #v(5mm)
  #semibold(text(size: 11pt, [Jahrespauschale statt tatsächlicher Kosten]))
  #v(1mm)
  #table(
    columns: (1fr, auto),
    align: (left + bottom, right + bottom),
    stroke: (x, y) => (bottom: 0.4pt + rule),
    inset: (x: 1.5mm, y: 1.2mm),
    [Jahrespauschale #d.jahr, gebuchte Monate: #d.pauschale.monate],
    semibold(d.pauschale.betrag),
  )
  #v(1.5mm)
  #text(size: 8pt, fill: muted, d.pauschale.satz)
]

#v(5mm)
#semibold(text(size: 10pt, [Hinweise]))
#v(1mm)
#for h in d.hinweise [
  #block(above: 0.2em, below: 0.6em)[– #h]
]

#v(4mm)
#text(size: 7.5pt, fill: muted, d.fussnote)
