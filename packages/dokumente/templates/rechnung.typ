// Rechnung nach DIN 5008 Form B. Alle Texte und Beträge kommen fertig
// formatiert als JSON über sys.inputs.data; hier wird nichts berechnet.

#let d = json(bytes(sys.inputs.data))
#import "entwurf.typ": entwurf-vermerk, girocode-feld
#import "footer-format.typ": footer-wrap, fussspalten, umbrechbar, zellentext, nummernfeld
#import "text-bloecke.typ": zellenbloecke
#import "angebot-zeile.typ": angebots-zeile, plan-tabelle
#import "barrierefreiheit.typ": logo-bild, titel-h1
#import "raender.typ": anschrift-hub, satzspiegel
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
      let labels = d.at("labels", default: (page: ("Seite", "von", "")))
      align(right, text(size: 7pt, fill: muted)[#labels.page.at(0) #counter(page).display() #labels.page.at(1) #total#labels.page.at(2)])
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
  ..zeilen.map(m => (text(fill: muted, m.label), align(right, m.value))).flatten()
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
  text(fill: muted, d.reference)
}

#v(5mm)

// Einleitung (Kopftext) über den Positionen
#let intro = d.at("intro", default: none)
#if intro != none {
  zellenbloecke(d.introBlocks, footer-wrap, run-style)
  v(4mm)
}

#let head(body) = medium(text(size: 8pt, fill: accent, body))
// Lieferschein: nur Position, Beschreibung und Menge
#let noPrices = d.at("noPrices", default: false)
#let cols = d.at("labels", default: (columns: (pos: "Pos.", itemNumber: "Art.-Nr.", description: "Beschreibung", quantity: "Menge", unitPrice: "Einzelpreis", vat: "USt", net: "Netto"))).columns
// Spalte „Art.-Nr.“ hinter der Position, nur wenn eine Position eine Artikelnummer hat (BT-155)
#let itemNumbers = d.at("itemNumbers", default: false)
// Neben breiten Rändern steht die Nummer klein über der Beschreibung (raender.typ)
#let item-spalte = itemNumbers and not spiegel.schmal
#let withItem(cells, item) = if item-spalte { (cells.at(0), item) + cells.slice(1) } else { cells }
// Spalte USt entfällt nur bei einem einzigen Steuersatz (showsVatColumn in packages/core)
#let hideVat = d.at("hideVatColumn", default: false)
#table(
  columns: withItem(if noPrices { (auto, 1fr, auto) } else if hideVat { (auto, 1fr, auto, auto, auto) } else { (auto, 1fr, auto, auto, auto, auto) }, auto),
  align: withItem(if noPrices { (left, left, right) } else if hideVat { (left, left, right, right, right) } else { (left, left, right, right, right, right) }, left),
  stroke: (x, y) => if y == 0 { (bottom: 0.6pt + accent) } else { (bottom: 0.4pt + rule) },
  inset: (x: 1.6mm, y: 2.2mm),
  table.header(
    ..withItem(if noPrices {
      (head(cols.pos), head(cols.description), head(cols.quantity))
    } else if hideVat {
      (head(cols.pos), head(cols.description), head(cols.quantity), head(cols.unitPrice), head(cols.net))
    } else {
      (head(cols.pos), head(cols.description), head(cols.quantity), head(cols.unitPrice), head(cols.vat), head(cols.net))
    }, head(cols.at("itemNumber", default: "Art.-Nr."))),
  ),
  ..d.lines.map(l => {
    // Bezeichnung, darunter die mehrzeilige Beschreibung der Position
    let detail = l.at("detail", default: none)
    // Kennzeichen optionaler und alternativer Positionen im Angebot, Positionsrabatt unter dem Text
    let tag = l.at("kindLabel", default: none)
    let discount = l.at("discount", default: none)
    let item = if itemNumbers and not item-spalte { l.at("itemNumber", default: "") } else { "" }
    let desc = if detail == none and tag == none and discount == none and item == "" { zellentext(l.description) } else {
      let parts = ()
      if item != "" { parts.push(text(size: 8pt, fill: muted, zellentext(cols.at("itemNumber", default: "Art.-Nr.") + " " + item))) }
      if tag != none { parts.push(medium(text(size: 8pt, fill: muted, zellentext(tag)))) }
      parts.push(if detail == none and tag == none { zellentext(l.description) } else { medium(zellentext(l.description)) })
      if detail != none { parts.push(text(size: 8.5pt, fill: muted, zellenbloecke(l.detailBlocks, footer-wrap, run-style))) }
      if discount != none { parts.push(text(size: 8.5pt, fill: muted, zellentext(discount))) }
      stack(spacing: 1.4mm, ..parts)
    }
    let zeile = angebots-zeile(l, withItem(if noPrices { (l.pos, desc, l.quantity) } else if hideVat { (l.pos, desc, l.quantity, l.unitPrice, l.net) } else { (l.pos, desc, l.quantity, l.unitPrice, l.rate, l.net) }, nummernfeld(l.at("itemNumber", default: ""), 25mm)), muted, d.labels.at("notInTotal", default: none), beschreibung: if item-spalte { 2 } else { 1 }, betrag: if noPrices { none } else { auto })
    // Überschrift als eigene Zeile über die ganze Breite, Zwischensumme als eigene Zeile unter der Beschreibung mit dem
    // Betrag in der letzten Spalte (#2084), dazwischen die Textzeile (#1210); ohne die Felder bleibt eine Position eine Zeile
    let n = zeile.len()
    let ueberschrift = l.at("heading", default: none)
    let zwischen = l.at("subtotal", default: none)
    let textzeile = l.at("textAfterBlocks", default: none)
    // Mehr Luft darüber und keine Linie darunter: Die Überschrift beginnt ihre Gruppe (#2259)
    (if ueberschrift != none { (table.cell(colspan: n, stroke: (bottom: none), pad(top: 3mm, medium(zellentext(ueberschrift)))),) } else { () }) + zeile + (
      if textzeile != none { ("", table.cell(colspan: n - 1, align: left, zellenbloecke(textzeile, footer-wrap, run-style))) } else { () }
    ) + (
      if zwischen != none { ("", table.cell(colspan: n - 2, medium(zwischen.label)), medium(zwischen.value)) } else { () }
    )
  }).flatten()
)

#v(3mm)

#if d.totals != none { context {
  // Mindestens 80 mm, sonst so breit wie die längste Zeile: Breite Schriften und große Beträge brächen sonst um.
  // Beide Spalten richten sich nach ihrer breitesten Zeile; 3 mm Abstand dazwischen, 1,6 mm Innenabstand je Zellenseite
  let zeilen = (..d.totals.rows, d.totals.gross)
  let breitest(werte) = calc.max(0pt, ..werte.map(wert => measure(text(wert)).width))
  let inhalt = breitest(zeilen.map(zeile => zeile.label)) + breitest(zeilen.map(zeile => zeile.value)) + 4 * 1.6mm + 3mm
  let breite = calc.min(satzbreite.to-absolute(), calc.max(80mm.to-absolute(), inhalt.to-absolute()))
  align(right, block(width: breite, {
  set block(spacing: 0pt)
  if d.totals.rows.len() > 0 {
    grid(
      columns: (1fr, auto),
      align: (left, right),
      row-gutter: 2.2mm,
      inset: (x: 1.6mm),
      ..d.totals.rows.map(r => (text(fill: muted, r.label), r.value)).flatten()
    )
    v(2.2mm)
  }
  line(length: 100%, stroke: 0.6pt + accent)
  v(2.2mm)
  grid(
    columns: (1fr, auto),
    align: (left, right),
    inset: (x: 1.6mm),
    semibold(d.totals.gross.label),
    semibold(d.totals.gross.value),
  )
  // Bruttopreise: Netto und Umsatzsteuer je Satz, die im Gesamtbetrag enthalten sind
  let included = d.totals.at("included", default: none)
  if included != none and included.rows.len() > 0 {
    v(2.2mm)
    set text(size: 8.5pt)
    grid(
      columns: (1fr, auto),
      align: (left, right),
      row-gutter: 1.8mm,
      inset: (x: 1.6mm),
      grid.cell(colspan: 2, text(fill: muted, included.label + ":")),
      ..included.rows.map(r => (text(fill: muted, r.label), text(fill: muted, r.value))).flatten()
    )
  }
  // Fremdwährung: Umsatzsteuer in Euro mit dem Kurs
  let euro-tax = d.totals.at("euroTax", default: none)
  if euro-tax != none and euro-tax.rows.len() > 0 {
    v(2.2mm)
    set text(size: 8.5pt)
    grid(
      columns: (1fr, auto),
      align: (left, right),
      row-gutter: 1.8mm,
      inset: (x: 1.6mm),
      grid.cell(colspan: 2, text(fill: muted, euro-tax.label + ":")),
      ..euro-tax.rows.map(r => (text(fill: muted, r.label), text(fill: muted, r.value))).flatten()
    )
  }
}))
} }

#v(8mm)

// Zahlungsplan im Angebot und auf Wunsch in der Auftragsbestätigung
#let plan = d.at("plan", default: none)
#if plan != none {
  block(breakable: false, {
    semibold(plan.title)
    v(1mm)
    plan-tabelle(plan, head, zellentext, table, stroke: (x, y) => if y == 0 { (bottom: 0.6pt + accent) } else { (bottom: 0.4pt + rule) })
  })
  v(4mm)
}

#if d.taxNote != none {
  block(breakable: false, semibold(d.taxNote))
  v(2mm)
}
// GiroCode: Banking-App scannen statt abtippen
#let girocode = girocode-feld(d, muted)
#if girocode != none {
  block(breakable: false, grid(columns: (1fr, 24mm), column-gutter: 8mm, align: (left + top, right + top), d.payment, girocode))
} else if d.payment != none {
  block(breakable: false, d.payment)
}
#let signature = d.at("signature", default: none)
#if signature != none {
  // Empfangsbestätigung auf dem Lieferschein
  block(breakable: false, {
    signature.text
    v(14mm)
    block(width: 80mm, {
      line(length: 100%, stroke: 0.5pt + muted)
      v(1.5mm)
      text(size: 8pt, fill: muted, signature.label)
    })
  })
}
#if d.note != none {
  v(2mm)
  zellenbloecke(d.noteBlocks, footer-wrap, run-style)
}
