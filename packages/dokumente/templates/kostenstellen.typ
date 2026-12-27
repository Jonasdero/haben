// Kostenstellenauswertung (#3669) quer auf A4: Kopf mit Datumsbezug und Filtern, die Summen je Kombination aus KOST1 und KOST2,
// darunter die Buchungen. Alle Texte und Beträge kommen fertig formatiert als JSON über sys.inputs.data, hier wird nichts berechnet.

#let d = json(bytes(sys.inputs.data))
#import "barrierefreiheit.typ": titel-h1

#let ink = rgb(d.palette.ink)
#let muted = rgb(d.palette.muted)
#let rule = rgb(d.palette.rule)

#let semibold(body) = text(font: "IBM Plex Sans SmBld", body)

#set document(title: d.docTitle, author: d.author)
#set text(font: "IBM Plex Sans", size: 8pt, fill: ink, lang: "de", region: "de", number-type: "lining", number-width: "tabular")
#set par(leading: 0.5em, spacing: 0.8em)
#set page(
  paper: "a4",
  flipped: true,
  margin: (top: 15mm, bottom: 15mm, left: 15mm, right: 15mm),
  footer: context {
    set text(size: 0.85em, fill: muted)
    grid(
      columns: (1fr, auto),
      [#d.erstellt · #d.title],
      [Seite #counter(page).display() von #counter(page).final().first()],
    )
  },
)

// Eine Zeile bleibt auf einer Seite; nur ungewöhnlich lange Texte brechen um, sonst fehlte, was nicht auf die Seite passt
#let zeilen(liste) = liste.map(z => { let lang = z.any(t => t.clusters().len() > 300); z.map(t => table.cell(breakable: lang, t)) }).flatten()

#show heading.where(level: 2): it => block(above: 1.8em, below: 0.8em, semibold(text(size: 1.3em, it.body)))

#titel-h1[#semibold(text(size: 1.75em, d.title))]

#v(1mm)
#table(
  columns: (auto, 1fr, auto, 1fr),
  stroke: (x, y) => (bottom: 0.4pt + rule),
  inset: (x: 0.6em, y: 0.5em),
  ..d.kopf.map(k => (text(fill: muted, k.label), k.wert)).flatten(),
)

#text(fill: muted, d.hinweis)

#if d.leer != none { block(above: 1.8em, text(fill: muted, d.leer)) } else [
  #heading(level: 2, outlined: false, d.summenTitel)
  #table(
    columns: (1fr, 1fr, 9em, 9em, 9em),
    align: (x, y) => if x >= 2 { right + top } else { left + top },
    stroke: (x, y) => if y == 0 { (bottom: 0.6pt + ink) } else if y == d.summen.len() + 1 { (top: 0.6pt + ink) } else { (bottom: 0.4pt + rule) },
    inset: (x: 0.6em, y: 0.5em),
    table.header(..d.summenSpalten.map(s => text(fill: muted, s))),
    ..zeilen(d.summen.slice(0, -1)),
    // Ein Fuß bleibt zusammen: „Gesamt“ steht nie ohne eine Summenzeile auf einer Seite
    table.footer(repeat: false, ..d.summen.last(), ..d.gesamt.map(semibold)),
  )

  #heading(level: 2, outlined: false)[Buchungen]
  #table(
    // Feste Breiten: Bei tausenden Buchungen müsste Typst sonst jede Zelle für die Spaltenbreite vermessen
    columns: (7em, 1fr, 6em, 15em, 15em, 9em, 9em),
    align: (x, y) => if x >= 5 { right + top } else { left + top },
    stroke: (x, y) => if y == 0 { (bottom: 0.6pt + ink) } else { (bottom: 0.4pt + rule) },
    inset: (x: 0.6em, y: 0.5em),
    table.header(..d.buchungenSpalten.map(s => text(fill: muted, s))),
    ..zeilen(d.buchungen),
  )
]
