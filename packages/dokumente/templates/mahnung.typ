// Mahnung nach DIN 5008 Form B, im Aufbau wie die Rechnung. Alle Texte und Beträge kommen
// fertig formatiert als JSON über sys.inputs.data; hier wird nichts berechnet.

#let d = json(bytes(sys.inputs.data))
#import "entwurf.typ": entwurf-vermerk, girocode-feld
#import "footer-format.typ": footer-wrap, fussspalten, umbrechbar, zellentext
#import "text-bloecke.typ": zellenbloecke
#import "barrierefreiheit.typ": logo-bild, titel-h1
#import "raender.typ": anschrift-hub, satzspiegel, schluss-zusammen
// Pflichtangaben einer GmbH oder UG (§ 35a GmbHG); ohne sie bleibt der Fuß wie bisher. Hier ab Werk als Zeile unter den
// Spalten, mit look.legalPosition „spalte“ als eigene Spalte daneben, je Angabe eine Zeile
#let legal = d.at("legal", default: none)

// Grautöne für Text, Beschriftungen und Linien, aus der Akzentfarbe abgeleitet (accentPalette in packages/core)
#let ink = rgb(d.palette.ink)
#let muted = rgb(d.palette.muted)
#let rule = rgb(d.palette.rule)
// Akzentfarbe aus den Einstellungen (Überschriften, Linien), immer gesetzt
#let accent = rgb(d.accent)
// Logo und Marken aus dem Briefkopf-Profil, Maße in mm (templateInputs in pdf.ts)
#let look = d.at("look", default: (logoHeight: 18, logoWidth: 60, logoLeft: false, foldMarks: true, backgroundPages: "erste"))
// 165 mm breit oder schmaler neben dem Briefpapier (raender.typ)
#let spiegel = satzspiegel(look)
#let satzbreite = spiegel.breite
// Schrift aus dem Profil, Vorgabe IBM Plex Sans
#let font = d.at("font", default: (regular: "IBM Plex Sans", medium: "IBM Plex Sans Medm", semibold: "IBM Plex Sans SmBld"))

// Familien aus LETTERHEAD_FONTS (packages/core); das Gewicht wählt den Schnitt
#let medium(body) = text(font: font.medium, weight: 500, body)
#let semibold(body) = text(font: font.semibold, weight: 600, body)

// Auszeichnungen aus parseTextFormatting (packages/core)
#let run-style(run, inhalt) = {
  let body = inhalt
  if run.bold { body = semibold(body) }
  if run.italic { body = emph(body) }
  if run.underline { body = underline(body) }
  body
}
#let legal-spalte = legal != none and d.at("look", default: (:)).at("legalPosition", default: "layout") == "spalte"
#set document(title: d.docTitle, author: d.author)
#set text(font: font.regular, size: 9.5pt, fill: ink, lang: "de", region: "de", number-type: "lining", number-width: "tabular")
#set par(leading: 0.55em, spacing: 0.9em)

// Pflichtangaben als eine Zeile: Jede Angabe, die in die Breite passt, hält zusammen; umbrochen wird dann nur an einem
// Trenner, und der bleibt am Ende der Zeile
#let legal-text(breite) = {
  set text(size: 7pt, fill: muted)
  set par(leading: 0.45em)
  context legal.split(" · ").map(teil => if measure(text(teil)).width <= breite { teil.replace(" ", "\u{00A0}") } else { umbrechbar(teil, breite) }).join("\u{00A0}· ")
}

// Pflichtangaben als Zeile über die ganze Breite unter den Spalten, durch eine feine Linie abgesetzt. Umbrochen wird erst,
// wenn sie nicht in die Breite passt (legal-text).
#let legal-foot = if legal == none or legal-spalte { none } else {
  set block(spacing: 0pt)
  v(2.4mm)
  line(length: 100%, stroke: 0.25pt + rule)
  v(1.8mm)
  legal-text(satzbreite)
}

// Leer, wenn das Briefpapier selbst den Fuß trägt
#let foot-spalten = if d.footer.len() == 0 { none } else {
  set block(spacing: 0pt)
  line(length: 100%, stroke: 0.4pt + rule)
  v(3mm)
  fussspalten(d, satzbreite, muted, run-style, register: if legal-spalte { legal.split(" · ") } else { () })
  if legal-foot != none { legal-foot }
}

#set page(
  paper: "a4",
  margin: (top: 20mm, bottom: 34mm, left: spiegel.links, right: spiegel.rechts),
  // Entwurf: Vermerk über jeder Seite (entwurf.typ)
  foreground: entwurf-vermerk(d.at("draft", default: none)),
  // Fest statt 30 % des Rands: Wächst der Rand um die Pflichtangaben, bekommt der Fuß den ganzen Zuwachs
  footer-descent: 10.2mm,
  background: context {
    // Briefpapier hinter allem; PNG oder JPEG auf die ganze Seite
    let bild = d.at("background", default: none)
    if bild != none and (look.backgroundPages == "alle" or counter(page).get().first() == 1) {
      place(top + left, image(bild, width: 100%, height: 100%, fit: "cover"))
    }
    if look.foldMarks {
      // Falz- und Lochmarken (Form B)
      place(top + left, dx: 4mm, dy: 105mm, line(length: 4mm, stroke: 0.4pt + rule))
      place(top + left, dx: 4mm, dy: 148.5mm, line(length: 6mm, stroke: 0.4pt + rule))
      place(top + left, dx: 4mm, dy: 210mm, line(length: 4mm, stroke: 0.4pt + rule))
    }
  },
  footer: context {
    foot-spalten
    let total = counter(page).final().first()
    if total > 1 {
      v(2.5mm)
      align(right, text(size: 7pt, fill: muted)[Seite #counter(page).display() von #total])
    }
  },
)

// Der Fuß hängt oben im unteren Rand und wächst nach unten: Mit festem Rand liefe er über das Blatt, wenn die Zeile mit den
// Pflichtangaben oder eigene Spalten umbrechen. Darum wächst der Rand mit.
#let hoehe(inhalt) = measure(block(width: satzbreite, inhalt)).height
#show: doc => context {
  let pflicht = if legal-foot == none { 0mm } else { hoehe(legal-foot) }
  // 5 mm für die Seitenzahl, 10,2 mm wie footer-descent, 3 mm Abstand zur Blattkante
  let rand = calc.max((34mm + pflicht).to-absolute(), hoehe(foot-spalten) + 5mm + 10.2mm + 3mm)
  set page(margin: (top: 20mm, bottom: rand, left: spiegel.links, right: spiegel.rechts))
  doc
}

// Logo oben im Briefkopf, Seite und größte Maße aus dem Profil
#if d.at("logo", default: none) != none {
  // look.logoPosition kam nach logoLeft in den Vertrag; „mitte“ steht mittig auf dem Blatt, mit eigenen Rändern mittig dazwischen
  let stelle = look.at("logoPosition", default: if look.logoLeft { "links" } else { "rechts" })
  let mitte = if spiegel.eigen { 0mm } else { 105mm - (25mm + satzbreite / 2) }
  place(top + if stelle == "links" { left } else if stelle == "mitte" { center } else { right }, dx: if stelle == "mitte" { mitte } else { 0mm }, logo-bild(d.logo, d.author, look.logoHeight * 1mm, look.logoWidth * 1mm))
}

// Anschriftfeld 45 mm von oben, 85 × 45 mm ab 20 mm von links (DIN 5008 Form B); der Text steht wie Betreff und Tabelle
// auf der Fluchtlinie 25 mm, im Fenster bleibt links 5 mm Luft
#place(top + left, dx: spiegel.anschrift, dy: 45mm - 20mm, box(width: 80mm, height: 45mm, context {
  set block(spacing: 0pt)
  box(height: 17.7mm - anschrift-hub(d.recipient), align(bottom, pad(bottom: 2mm, text(size: 7pt, fill: muted, d.senderLine))))
  set par(leading: 0.5em)
  d.recipient.join(linebreak())
}))

// Informationsblock: ab 125 mm von links, 58 mm von oben wie in den übrigen Layouts (DIN 5008 nennt 50 mm), rechtsbündig
// mit Tabelle und Fuß (bis 190 mm). Passt er nicht bis vor den Betreff, stehen die Bezüge (Auftrag, Lieferschein,
// Leitweg-ID …) zweispaltig vor dem Betreff, ebenso alle Angaben, wenn eigene Ränder rechts keinen Platz lassen
#let info-grid(zeilen) = grid(
  columns: (auto, 1fr),
  column-gutter: 4mm,
  row-gutter: 2.2mm,
  ..zeilen.map(m => (text(fill: muted, m.label), align(right, zellentext(m.value)))).flatten()
)
#let ist-referenz(m) = m.at("group", default: none) == "referenz"
#let info-block(zeilen) = box(width: spiegel.info-breite, { set text(size: 8.5pt); info-grid(zeilen) })
#let info-passt() = not spiegel.info-unten and measure(info-block(d.meta)).height <= 98.46mm - 58mm - 6mm
#context if not spiegel.info-unten {
  let zeilen = if info-passt() { d.meta } else { d.meta.filter(m => not ist-referenz(m)) }
  place(top + left, dx: spiegel.info-links - spiegel.links, dy: 58mm - 20mm, info-block(zeilen))
}

// Betreffzeile bei 98,46 mm von oben; davor die Bezüge, wenn der Infoblock zu lang wäre
#v(98.46mm - 20mm)
#context if not info-passt() {
  let rest = if spiegel.info-unten { d.meta } else { d.meta.filter(ist-referenz) }
  if rest.len() > 0 {
    set text(size: 8.5pt)
    let haelfte = calc.ceil(rest.len() / 2)
    grid(columns: (1fr, 1fr), column-gutter: 10mm, info-grid(rest.slice(0, haelfte)), info-grid(rest.slice(haelfte)))
    v(5mm)
  }
}

#titel-h1(groesse: 16pt, semibold(d.title))
#if d.reference != none {
  v(-1mm)
  text(fill: muted, zellentext(d.reference))
}

#v(5mm)

#if d.salutation != "" { d.salutation + parbreak() }

#zellenbloecke(d.introBlocks, footer-wrap, run-style)

#v(3mm)

#let head(body) = medium(text(size: 8pt, fill: accent, body))
#let titel = d.at("invoiceLabels", default: (number: "Rechnung", date: "Rechnungsdatum"))
#table(
  columns: (1fr, auto, auto, auto),
  align: (left, right, right, right),
  stroke: (x, y) => if y == 0 { (bottom: 0.6pt + accent) } else { (bottom: 0.4pt + rule) },
  inset: (x: 1.6mm, y: 2.2mm),
  table.header(head(titel.number), head(titel.date), head[Fällig seit], head[Offen]),
  ..d.invoices.map(i => (zellentext(i.number), i.date, i.due, i.open)).flatten()
)

#v(3mm)

#align(right, block(width: 95mm, {
  set block(spacing: 0pt)
  grid(
    columns: (1fr, auto),
    align: (left, right),
    row-gutter: 2.2mm,
    inset: (x: 1.6mm),
    ..d.rows.map(r => (text(fill: muted, r.label), r.value)).flatten()
  )
  v(2.2mm)
  line(length: 100%, stroke: 0.6pt + accent)
  v(2.2mm)
  grid(
    columns: (1fr, auto),
    align: (left, right),
    inset: (x: 1.6mm),
    semibold(d.total.label),
    semibold(d.total.value),
  )
}))

#v(8mm)

// GiroCode über den offenen Gesamtbetrag
#let girocode = girocode-feld(d, muted)
#if girocode != none {
  block(breakable: false, grid(
    columns: (1fr, 24mm),
    column-gutter: 8mm,
    align: (left + top, right + top),
    semibold(zellentext(d.payment)),
    girocode,
  ))
} else {
  block(breakable: false, semibold(zellentext(d.payment)))
}
#v(2mm)
#let schluss = {
  zellenbloecke(d.closingBlocks, footer-wrap, run-style)
  parbreak()
  v(4mm)
  d.greeting.split("\n").join(linebreak())
}
#schluss-zusammen(spiegel, schluss)
