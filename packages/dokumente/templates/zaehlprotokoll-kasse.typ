// Zählprotokoll der Kasse (#3364), A4 hoch, je Zählung ein Blatt: Betrieb, die drei Beträge, wer wann gezählt hat und die
// Anzahl je Schein und Münze. Alle Texte kommen fertig formatiert als JSON über sys.inputs.data.

#let d = json(bytes(sys.inputs.data))
#import "barrierefreiheit.typ": titel-h1

#let ink = rgb(d.palette.ink)
#let muted = rgb(d.palette.muted)
#let rule = rgb(d.palette.rule)

#let semibold(body) = text(font: "IBM Plex Sans SmBld", body)

#set document(title: d.docTitle, author: d.author)
#set text(font: "IBM Plex Sans", size: 9.5pt, fill: ink, lang: "de", region: "de", number-type: "lining", number-width: "tabular")
#set par(leading: 0.5em, spacing: 0.8em)
#set page(
  paper: "a4",
  margin: (top: 20mm, bottom: 20mm, left: 20mm, right: 20mm),
  footer: context {
    set text(size: 0.85em, fill: muted)
    grid(
      columns: (1fr, auto),
      column-gutter: 5mm,
      [#d.docTitle, #d.created],
      [Seite #counter(page).display() von #counter(page).final().first()],
    )
  },
)

#let blatt(c) = [
  #titel-h1[#semibold(text(size: 1.75em, c.title))]
  #if d.firma != "" { text(size: 1.2em, d.firma) }
  #block(above: 0.7em, text(fill: muted, c.account))

  #v(3mm)
  #grid(
    columns: (1fr,) * c.figures.len(),
    gutter: 3mm,
    ..c.figures.map(f => block(stroke: 0.4pt + rule, inset: 2.5mm, radius: 1mm, width: 100%)[
      #text(fill: muted, f.label) \
      #semibold(text(size: 1.4em, f.value))
    ])
  )

  #v(3mm)
  #table(
    columns: (48mm, 1fr),
    stroke: none,
    inset: (x: 0pt, y: 0.35em),
    ..c.facts.map(((label, value)) => (text(fill: muted, label), value)).flatten(),
  )

  #v(3mm)
  #table(
    columns: (1fr, 30mm, 40mm),
    align: (x, y) => if x == 0 { left } else { right },
    stroke: (x, y) => if y == 0 { (bottom: 0.6pt + ink) } else if y == c.rows.len() + 1 { (top: 0.6pt + ink) } else { (bottom: 0.4pt + rule) },
    inset: (x: 0.6em, y: 0.5em),
    table.header(..c.columns.map(t => text(fill: muted, t))),
    ..c.rows.flatten(),
    ..c.total.map(semibold),
  )

  #v(3mm)
  #for n in c.notes { block(text(fill: muted, n)) }
]

#d.counts.map(blatt).join(pagebreak())
