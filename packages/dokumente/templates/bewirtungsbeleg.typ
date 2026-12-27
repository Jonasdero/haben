// Bewirtungsbeleg (#4055), A4 hoch: Betrieb, Angaben zur Bewirtung, Platz für eine Unterschrift auf Papier, danach je Seite
// der Rechnung ein Blatt. Alle Texte kommen fertig formatiert als JSON über sys.inputs.data.

#let d = json(bytes(sys.inputs.data))
#import "barrierefreiheit.typ": titel-h1

#let ink = rgb(d.palette.ink)
#let muted = rgb(d.palette.muted)
#let rule = rgb(d.palette.rule)

#let semibold(body) = text(font: "IBM Plex Sans SmBld", body)
#let zeilen(lines) = lines.map(line => [#line]).join(linebreak())

#set document(title: d.docTitle, author: d.author)
#set text(font: "IBM Plex Sans", size: 10.5pt, fill: ink, lang: "de", region: "de", number-type: "lining")
#set page(
  paper: "a4",
  margin: (top: 25mm, bottom: 20mm, left: 25mm, right: 20mm),
  footer: context text(size: 0.8em, fill: muted, [#d.docTitle #h(1fr) Seite #counter(page).display() von #counter(page).final().first()]),
)

#for line in d.company { block(above: 0.6em, below: 0.6em, line) }
#v(8mm)
#titel-h1[#semibold(text(size: 1.75em, d.title))]
#v(4mm)
#table(
  columns: (42mm, 1fr),
  stroke: (x: none, top: none, bottom: 0.4pt + rule),
  inset: (x: 0pt, y: 2.6mm),
  ..d.rows.map(r => (text(fill: muted, r.label), zeilen(r.lines))).flatten(),
)
#v(4mm)
#text(size: 0.8em, fill: muted, zeilen(d.original))
#v(18mm)
#block(breakable: false, grid(
  columns: (1fr,) * d.signature.len(),
  gutter: 8mm,
  ..d.signature.map(s => block(width: 100%, stroke: (top: 0.6pt + ink), inset: (top: 2mm), text(size: 0.85em, fill: muted, s))),
))

#for bild in d.images {
  pagebreak()
  text(size: 0.85em, fill: muted, bild.alt)
  v(2mm)
  block(height: 1fr, width: 100%, image(bild.file, width: 100%, height: 100%, fit: "contain", alt: bild.alt))
}
