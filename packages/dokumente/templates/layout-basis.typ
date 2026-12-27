// Gemeinsamer Unterbau der eingebauten Layouts (#113): Seite nach DIN 5008 Form B, Fuß, Anschriftfeld, Infoblock,
// Positionen, Summen und Abschluss. Jedes Layout setzt darauf seinen Stil; die Daten kommen fertig formatiert als JSON über
// sys.inputs.data (Feldvertrag v1, packages/dokumente/src/layout-schema.ts). Hier wird nichts berechnet.

#import "entwurf.typ": entwurf-vermerk, girocode-feld
#import "footer-format.typ": footer-wrap, fussspalten, umbrechbar, zellentext, nummernfeld
#import "text-bloecke.typ": zellenbloecke
#import "angebot-zeile.typ": angebots-zeile, plan-tabelle
#import "flaechen.typ": doppelt-unterstrichen, jede-zweite, kachel, neben-ueberschrift, schrift-auf, streifen
#import "barrierefreiheit.typ": logo-bild, titel-h1
#import "raender.typ": anschrift-hub, satzspiegel, schluss-zusammen

#let d = json(bytes(sys.inputs.data))
#let legal = d.at("legal", default: none)
#let ink = rgb(d.palette.ink)
#let muted = rgb(d.palette.muted)
#let rule = rgb(d.palette.rule)
#let accent = rgb(d.accent)
// Helle Fläche in der Akzentfarbe, etwa hinter dem Gesamtbetrag
#let accent-soft = accent.lighten(88%)
#let look = d.at("look", default: (logoHeight: 18, logoWidth: 60, logoLeft: false, foldMarks: true, backgroundPages: "erste"))
// Optionen des Layouts aus dem Katalog (packages/core/src/layout-katalog.ts), schon aufgelöst; fehlt eine, gilt der erste Wert
#let optionen = look.at("options", default: (:))
#let option(name, standard) = optionen.at(name, default: standard)
#let font = d.at("font", default: (regular: "Inter", medium: "Inter", semibold: "Inter"))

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
#let formatted(runs) = {
  for run in runs { run-style(run, text(run.text)) }
}

// Firmenname groß im Briefkopf, der Namenszusatz (authorAddition, #1361) klein darunter; ohne Zusatz nur der Name
// `breite` begrenzt nur den Zusatz: Neben einem Logo links bricht er um, statt darüber zu laufen
#let kopf-name(name, breite: auto) = {
  let zusatz = d.at("authorAddition", default: none)
  if zusatz == none { name } else { stack(spacing: 3mm, name, box(width: breite, text(size: 8.5pt, fill: muted, zusatz))) }
}

// Satzspiegel: 25 mm links, 20 mm rechts oder eigene Ränder neben dem Briefpapier (raender.typ), Anschriftfeld und
// Infoblock nach DIN 5008 Form B
#let spiegel = satzspiegel(look)
#let links = spiegel.links
#let rechts = spiegel.rechts
#let oben = 20mm
#let satzbreite = spiegel.breite
#let ueberstand = spiegel.ueberstand

// Unter den Spalten nur noch, wenn ein Layout es so will (legal-unten); die Basis setzt die Zeile im Fuß selbst (legal-zeile)
#let legal-foot = none

// Pflichtangaben als eine Zeile: Jede Angabe, die in die Breite passt, hält zusammen; umbrochen wird dann nur an einem
// Trenner, und der bleibt am Ende der Zeile
#let legal-text(breite) = {
  set text(size: 7pt, fill: muted)
  set par(leading: 0.45em)
  context legal.split(" · ").map(teil => if measure(text(teil)).width <= breite { teil.replace(" ", "\u{00A0}") } else { umbrechbar(teil, breite) }).join("\u{00A0}· ")
}

// Pflichtangaben als Zeile über die ganze Breite unter den Spalten, durch eine feine Linie abgesetzt. Umbrochen wird erst,
// wenn sie nicht in die Breite passt (legal-text). Ohne Linie über dem Fuß
// (etwa Modern) auch ohne Linie darunter, nur mit Abstand.
#let legal-zeile(linie: true, linie-farbe: rule) = {
  set block(spacing: 0pt)
  v(2.4mm)
  if linie { line(length: 100%, stroke: 0.25pt + linie-farbe); v(1.8mm) } else { v(0.6mm) }
  legal-text(satzbreite)
}

// Fuß: Spalten aus d.footer (oder d.footerFormatted), darunter die Angaben nach § 35a GmbHG; leer, wenn das Briefpapier ihn trägt
#let fuss(linie: true, linie-farbe: rule) = if d.footer.len() == 0 { none } else {
  let legal-als-zeile = legal != none and look.at("legalPosition", default: "layout") == "zeile"
  set block(spacing: 0pt)
  if linie { line(length: 100%, stroke: 0.4pt + linie-farbe) }
  v(3mm)
  fussspalten(d, satzbreite, muted, run-style, register: if legal == none or legal-als-zeile { () } else { legal.split(" · ") })
  if legal-als-zeile { legal-zeile(linie: linie, linie-farbe: linie-farbe) }
}

#let seitenzahl() = context {
  let total = counter(page).final().first()
  if total > 1 {
    v(2.5mm)
    let labels = d.at("labels", default: (page: ("Seite", "von", "")))
    align(right, text(size: 7pt, fill: muted)[#labels.page.at(0) #counter(page).display() #labels.page.at(1) #total#labels.page.at(2)])
  }
}

// Seite: Schrift, Briefpapier, Falz- und Lochmarken, Entwurfsvermerk, Fuß. hintergrund ist ein Stück Gestaltung des Layouts
// hinter allem außer dem Briefpapier (etwa eine Fläche in der Akzentfarbe); der untere Rand wächst mit dem Fuß.
#let seite(groesse: 9.5pt, leading: 0.55em, fuss-linie: true, fuss-farbe: rule, hintergrund: none, body) = {
  set document(title: d.docTitle, author: d.author)
  set text(font: font.regular, size: groesse, fill: ink, lang: "de", region: "de", number-type: "lining", number-width: "tabular")
  set par(leading: leading, spacing: 0.9em)
  let fuss-inhalt = fuss(linie: fuss-linie, linie-farbe: fuss-farbe)
  set page(
    paper: "a4",
    margin: (top: oben, bottom: 34mm, left: links, right: rechts),
    foreground: entwurf-vermerk(d.at("draft", default: none)),
    footer-descent: 10.2mm,
    background: context {
      let bild = d.at("background", default: none)
      if bild != none and (look.backgroundPages == "alle" or counter(page).get().first() == 1) {
        place(top + left, image(bild, width: 100%, height: 100%, fit: "cover"))
      } else if hintergrund != none {
        hintergrund
      }
      if look.foldMarks {
        place(top + left, dx: 4mm, dy: 105mm, line(length: 4mm, stroke: 0.4pt + rule))
        place(top + left, dx: 4mm, dy: 148.5mm, line(length: 6mm, stroke: 0.4pt + rule))
        place(top + left, dx: 4mm, dy: 210mm, line(length: 4mm, stroke: 0.4pt + rule))
      }
    },
    footer: { fuss-inhalt; seitenzahl() },
  )
  context {
    let hoehe(inhalt) = measure(block(width: satzbreite, inhalt)).height
    let pflicht = if legal-foot == none { 0mm } else { hoehe(legal-foot) }
    let rand = calc.max((34mm + pflicht).to-absolute(), hoehe(fuss-inhalt) + 5mm + 10.2mm + 3mm)
    set page(margin: (top: oben, bottom: rand, left: links, right: rechts))
    body
  }
}

// Logo oben im Briefkopf, Stelle und größte Maße aus dem Profil; dy verschiebt es etwa unter eine Kopffläche. „mitte“
// steht mittig auf dem Blatt, mit eigenen Rändern mittig dazwischen; rand ist der rechte Rand der Seite, wo er vom üblichen abweicht.
// Mit unten steht die Unterkante des Logos so weit unter dy, bei jeder Größe; das Logo wächst dann nach oben
#let logo-stelle = look.at("logoPosition", default: if look.logoLeft { "links" } else { "rechts" })
#let logo(dy: 0mm, rand: rechts, unten: none) = if d.at("logo", default: none) != none {
  let ecke = if logo-stelle == "links" { left } else if logo-stelle == "mitte" { center } else { right }
  let dx = if logo-stelle == "mitte" and not spiegel.eigen { 105mm - (links + (210mm - links - rand) / 2) } else { 0mm }
  place(top + ecke, dx: dx, dy: dy, context {
    let bild = logo-bild(d.logo, d.author, look.logoHeight * 1mm, look.logoWidth * 1mm)
    if unten == none { bild } else { move(dy: unten - measure(bild).height, bild) }
  })
}

// Anschriftfeld 45 mm von oben, 85 × 45 mm ab 20 mm von links (DIN 5008 Form B); der Text steht wie Betreff und Tabelle
// auf der Fluchtlinie 25 mm, im Fenster bleibt links 5 mm Luft
#let anschrift(absender-farbe: muted, absender-linie: false) = place(top + left, dx: spiegel.anschrift, dy: 45mm - oben, box(width: 80mm, height: 45mm, context {
  set block(spacing: 0pt)
  box(height: 17.7mm - anschrift-hub(d.recipient), width: 80mm, align(bottom, pad(bottom: 2mm, {
    text(size: 7pt, fill: absender-farbe, d.senderLine)
    if absender-linie { v(1mm); line(length: 75mm, stroke: 0.4pt + rule) }
  })))
  set par(leading: 0.5em)
  d.recipient.join(linebreak())
}))

// Infoblock: Kerndaten rechts neben der Anschrift (ab 125 mm, Oberkante info-oben), Bezüge zweispaltig über die volle Breite unter
// dem Anschriftfeld. So verträgt jedes Layout jede Länge, auch alle Referenzen nach EN 16931.
// Kerndaten rechts, weitere Referenzen (group „referenz“: Auftrag, Lieferschein, Leitweg-ID …) darunter. Ohne Gruppen (ältere Daten)
// die ersten sechs rechts, der Rest darunter. Lassen eigene Ränder rechts keinen Platz, stehen alle darunter (info-unten).
#let rechts-max = 6
// Oberkante des Infoblocks: auf Höhe der Absenderzeile im Anschriftfeld (DIN 5008 Form B sähe 50 mm vor, darüber
// stünde er höher als die Anschrift). Bis zum Betreff bei 98,46 mm bleibt Platz für etwa neun Zeilen
#let info-oben = 58mm
#let mit-gruppen = d.meta.any(m => m.at("group", default: none) != none)
#let info-rechts = if spiegel.info-unten { () } else if mit-gruppen { d.meta.filter(m => m.at("group", default: none) != "referenz") } else { d.meta.slice(0, calc.min(rechts-max, d.meta.len())) }
#let info-rest = if spiegel.info-unten { d.meta } else if mit-gruppen { d.meta.filter(m => m.at("group", default: none) == "referenz") } else { d.meta.slice(calc.min(rechts-max, d.meta.len())) }

// Ein Zeitraum („01.09.2026 – 30.09.2026“) bricht nicht um; der Wert bekommt seine volle Breite, die Beschriftung den Rest
// Eine Zeile, die nicht in die Breite passt (etwa die IBAN in einer schmalen Randspalte), etwas kleiner statt umbrochen
#let einpassen(inhalt, breite, mindestens: 6pt) = context {
  let natuerlich = measure(inhalt).width
  if natuerlich <= breite { inhalt } else { text(size: calc.max(mindestens, text.size * (breite / natuerlich)), inhalt) }
}
// In der Randspalte stehen die Fußzeilenspalten untereinander. Bündige Werte (footerRows) haben dort keinen Platz nebeneinander:
// Die Beschriftung steht über dem Wert, im Stil der Angaben zum Beleg (beschriftung)
#let footer-sidebar-cols(breite, beschriftung, gestapelt: true) = {
  let normal(runs) = einpassen(formatted(runs), breite)
  if gestapelt and d.at("footerRows", default: none) != none {
    d.footerRows.map(zeilen => zeilen.map(zeile => if "label" in zeile {
      (einpassen(beschriftung(formatted(zeile.label)), breite), normal(zeile.runs))
    } else { (normal(zeile.runs),) }).flatten().join(linebreak()))
  } else if d.at("footerFormatted", default: none) != none {
    d.footerFormatted.map(zeilen => zeilen.map(normal).join(linebreak()))
  } else {
    d.footer.map(zeilen => zeilen.map(zeile => einpassen(zeile, breite)).join(linebreak()))
  }
}
// Fuß unten in der Randspalte; reicht der Platz unter den Angaben zum Beleg (meta ab meta-top) für die gestapelten bündigen
// Werte nicht, stehen Beschriftung und Wert in einer Zeile wie ohne „Werte bündig“
#let sidebar-footer(breite, fuss, meta, meta-top) = context {
  let gestapelt = box(width: breite, fuss(true))
  let platz = (297mm - 16mm - 4mm - meta-top).to-absolute() - measure(meta).height
  if d.at("footerRows", default: none) == none or measure(gestapelt).height <= platz { gestapelt } else { box(width: breite, fuss(false)) }
}
#let zusammen(wert) = wert.replace(" – ", "\u{00A0}–\u{00A0}")
// Beschriftung links, Wert rechtsbündig; passt ein Wert nur neben seine eigene Beschriftung, bekommt die Zeile die ganze
// Breite; passt er gar nicht daneben, steht er in einer eigenen Zeile darunter, statt sich in die Beschriftung zu schieben
#let info-zeilen(zeilen, label-farbe: muted, wert-gewicht: "regular", row-gutter: 2.2mm, column-gutter: 4mm) = layout(platz => {
  let wert(inhalt) = if wert-gewicht == "medium" { medium(inhalt) } else { inhalt }
  let label(m) = text(fill: label-farbe, m.label)
  let label-breite = calc.max(0pt, ..zeilen.map(m => measure(label(m)).width))
  let zellen = ()
  for m in zeilen {
    let inhalt = zusammen(m.value)
    let breite = measure(wert(inhalt)).width
    if label-breite + column-gutter + breite <= platz.width {
      zellen.push(label(m))
      zellen.push(align(right, wert(inhalt)))
    } else if measure(label(m)).width + column-gutter + breite <= platz.width {
      // Passt neben die eigene, kürzere Beschriftung (etwa ein langer Leistungszeitraum neben „Leistungsdatum“)
      zellen.push(grid.cell(colspan: 2, grid(columns: (auto, 1fr), column-gutter: column-gutter, label(m), align(right, wert(inhalt)))))
    } else {
      zellen.push(grid.cell(colspan: 2, label(m)))
      zellen.push(grid.cell(colspan: 2, align(right, wert(zellentext(inhalt)))))
    }
  }
  grid(columns: (auto, 1fr), column-gutter: column-gutter, row-gutter: row-gutter, ..zellen)
})

// Rechter Block an seiner Stelle, rechtsbündig mit Tabelle und Logo (bis 190 mm); rahmen umgibt ihn wahlweise (etwa ein Kasten oder eine Linie links)
#let infoblock(groesse: 8.5pt, label-farbe: muted, wert-gewicht: "regular", rahmen: none, dy: 0mm, breite: spiegel.info-breite) = if not spiegel.info-unten {
  place(top + left, dx: spiegel.info-links - links, dy: info-oben - oben + dy, box(width: breite, {
    set text(size: groesse)
    let inhalt = info-zeilen(info-rechts, label-farbe: label-farbe, wert-gewicht: wert-gewicht)
    if rahmen == none { inhalt } else { rahmen(inhalt) }
  }))
}

// Kerndaten zweispaltig, je Angabe Beschriftung über dem Wert; ein Wert, der nicht in die halbe Breite passt (etwa ein
// Leistungszeitraum), bekommt die ganze Breite. angabe(m) setzt eine Angabe, breite ist die Breite des Blocks. kachel setzt
// jede Angabe auf eine eigene Fläche mit dem Abstand innen links und rechts.
#let info-zweispaltig(zeilen, angabe, breite: spiegel.info-breite, column-gutter: 5mm, row-gutter: 3.4mm, kachel: none, innen: 0mm) = context {
  let halb = (breite - column-gutter) / 2
  let zellen = ()
  let spalte = 0
  for m in zeilen {
    let inhalt = angabe(m)
    let breit = measure(inhalt).width > halb - 2 * innen
    if kachel != none { inhalt = kachel(inhalt) }
    if breit {
      // Eine breite Angabe beginnt immer in einer neuen Zeile
      if spalte == 1 { zellen.push([]) }
      zellen.push(grid.cell(colspan: 2, inhalt))
      spalte = 0
    } else {
      zellen.push(inhalt)
      spalte = 1 - spalte
    }
  }
  grid(columns: (1fr, 1fr), column-gutter: column-gutter, row-gutter: row-gutter, ..zellen)
}

// Kerndaten als Kacheln: je Angabe eine helle Fläche in der Akzentfarbe, Beschriftung klein über dem Wert
#let info-kacheln() = box(width: spiegel.info-breite, info-zweispaltig(
  info-rechts,
  m => stack(spacing: 1.5mm, text(size: 7pt, fill: accent, m.label), medium(text(size: 8.8pt, nummernfeld(zusammen(m.value), spiegel.info-breite - 5mm)))),
  column-gutter: 1.6mm,
  row-gutter: 1.6mm,
  innen: 2.5mm,
  kachel: kachel(accent, 2.5mm),
))

// Weitere Angaben im Fluss vor dem Betreff, zweispaltig; leer ohne
// rahmen umgibt den ganzen Block, spalte jede der beiden Spalten (etwa eine Linie davor wie beim Infoblock), trenner ist
// ein Strich zwischen den Spalten; innen ist der Abstand oben und unten, bis zu dem der Strich reicht (bis an einen Rahmen)
#let info-ueberlauf(groesse: 8.5pt, label-farbe: muted, ueberschrift: none, rahmen: none, spalte: none, trenner: none, innen: 0mm) = if info-rest.len() > 0 {
  set text(size: groesse)
  let haelfte = calc.ceil(info-rest.len() / 2)
  let inhalt = {
    if ueberschrift != none { ueberschrift; v(1.5mm) }
    grid(
      columns: (1fr, 1fr),
      column-gutter: if trenner == none { 10mm } else { 5mm },
      // Der Strich ist der linke Rand der zweiten Spalte und reicht so über die volle Höhe beider Spalten
      stroke: (x, y) => if trenner != none and x == 1 { (left: trenner) },
      inset: (x, y) => (top: innen, bottom: innen, left: if trenner != none and x == 1 { 5mm } else { 0pt }),
      ..(info-rest.slice(0, haelfte), info-rest.slice(haelfte)).map(teil => {
        let zeilen = info-zeilen(teil, label-farbe: label-farbe, row-gutter: 1.8mm)
        if spalte == none { zeilen } else { spalte(zeilen) }
      }),
    )
  }
  block(width: 100%, if rahmen == none { inhalt } else { rahmen(inhalt) })
  v(5mm)
}

// Angaben als Tabelle mit Gitter, Beschriftungen auf leichter Fläche (Strukturiert); paare: 2 setzt zwei Paare nebeneinander
#let info-tabelle(zeilen, paare: 1, stroke: 0.4pt + rule, flaeche: accent.lighten(94%), inset: (x: 1.8mm, y: 1.4mm)) = {
  // Ein Zeitraum, der nicht in die Zelle passt, bricht am Strich um statt im Datum
  let wert(m) = layout(platz => {
    let ganz = zusammen(m.value)
    umbrechbar(if measure(text(ganz)).width <= platz.width { ganz } else { m.value }, platz.width)
  })
  let paar(m) = if m == none { ([], []) } else { (text(fill: muted, m.label), align(right, wert(m))) }
  let haelfte = calc.ceil(zeilen.len() / paare)
  let zellen = range(haelfte).map(i => range(paare).map(p => paar(zeilen.at(p * haelfte + i, default: none))).flatten()).flatten()
  // Text auf der Fluchtlinie, das Gitter steht wie bei den Positionen um inset.x davor
  pad(x: -ueberstand(inset.x), table(
    columns: range(paare).map(_ => (auto, 1fr)).flatten(),
    stroke: stroke,
    inset: inset,
    fill: (x, y) => if calc.even(x) { flaeche },
    ..zellen,
  ))
}

// Betreffzeile bei 98,46 mm von oben; davor wenn nötig der Überlauf des Infoblocks. ueber ist ein an info-oben gesetzter
// Block (etwa die Kerndaten); reicht er weiter hinunter, beginnt der Inhalt 5 mm darunter
#let bis-betreff(ueber: none) = context {
  let hoehe = if ueber == none { 0pt } else { measure(ueber).height }
  v(calc.max((98.46mm - oben).to-absolute(), (info-oben - oben + hoehe + 5mm).to-absolute()))
}

#let titel(groesse: 16pt, farbe: ink, schnitt: "semibold", bezug-farbe: muted) = {
  let t = text(fill: farbe, d.title)
  titel-h1(groesse: groesse, if schnitt == "semibold" { semibold(t) } else if schnitt == "medium" { medium(t) } else { t })
  if d.reference != none {
    v(-1mm)
    text(fill: bezug-farbe, zellentext(d.reference))
  }
  v(5mm)
}

// Betrag groß, die Beschriftung klein darüber
#let betrag-gross(betrag, farbe: accent) = stack(spacing: 2.6mm, text(size: 9pt, fill: muted, betrag.label), semibold(text(size: 22pt, fill: farbe, betrag.value)))

#let einleitung() = {
  let intro = d.at("intro", default: none)
  if intro != none {
    zellenbloecke(d.introBlocks, footer-wrap, run-style)
    v(4mm)
  }
}

#let cols = d.at("labels", default: (columns: (pos: "Pos.", itemNumber: "Art.-Nr.", description: "Beschreibung", quantity: "Menge", unitPrice: "Einzelpreis", vat: "USt", net: "Netto"))).columns
#let noPrices = d.at("noPrices", default: false)
#let itemNumbers = d.at("itemNumbers", default: false)
#let hideVat = d.at("hideVatColumn", default: false)
#let item-spalte = itemNumbers and not spiegel.schmal
#let withItem(cells, item) = if item-spalte { (cells.at(0), item) + cells.slice(1) } else { cells }

// Tabellen bündig mit dem Text: Ohne Flächen hat die erste Spalte links und die letzte rechts keinen Innenabstand, so stehen
// „Pos.“ und die Beträge genau an den Kanten der Überschrift. Mit Flächen (Kopf als Fläche, Streifen, Gitter) bleibt der Text
// ebenso bündig, und die Fläche ragt um den Innenabstand in den Rand.
#let satz-tabelle(columns: (), inset: (x: 1.6mm, y: 2.2mm), haengend: false, ..args) = {
  let n = columns.len()
  if haengend {
    pad(x: -ueberstand(inset.x), table(columns: columns, inset: inset, ..args))
  } else {
    table(columns: columns, inset: (x, y) => (left: if x == 0 { 0pt } else { inset.x }, right: if x == n - 1 { 0pt } else { inset.x }, top: inset.y, bottom: inset.y), ..args)
  }
}

// Überschrift als eigene Zeile über die ganze Breite, Zwischensumme als eigene Zeile mit dem Betrag in der letzten Spalte
// (#2084); ohne die Felder bleibt eine Position eine Zeile. Über der Überschrift steht mehr Luft und unter ihr keine Linie,
// damit sie ihre Gruppe beginnt und nicht wie eine weitere Position wirkt (#2259). Eine Textzeile (#1210) steht zwischen ihrer
// Position und der Zwischensumme und beginnt wie diese in der Spalte nach „Pos.“, mit Artikelnummern also unter „Art.-Nr.“
#let ueberschrift-zelle(n, inhalt) = table.cell(colspan: n, stroke: (bottom: none), pad(top: 3mm, inhalt))
#let gegliedert(l, zeile, n, ueber: medium, summe: medium, vor: ()) = {
  let ueberschrift = l.at("heading", default: none)
  let zwischen = l.at("subtotal", default: none)
  let textzeile = l.at("textAfterBlocks", default: none)
  (if ueberschrift != none { (ueberschrift-zelle(n, ueber(zellentext(ueberschrift))),) } else { () }) + zeile + (
    if textzeile != none { vor + (table.cell(colspan: n - vor.len(), align: left, zellenbloecke(textzeile, footer-wrap, run-style)),) } else { () }
  ) + (
    if zwischen != none { vor + (table.cell(colspan: n - 1 - vor.len(), summe(zwischen.label)), summe(zwischen.value)) } else { () }
  )
}

// Positionen. kopf formatiert eine Kopfzelle, stroke und fill kommen vom Layout; Spalte „Art.-Nr.“ nur mit Artikelnummern
// (BT-155), Spalte USt nur bei mehr als einem Satz, auf dem Lieferschein nur Position, Beschreibung und Menge
#let positionen(
  kopf: body => medium(text(size: 8pt, fill: accent, body)),
  stroke: (x, y) => if y == 0 { (bottom: 0.6pt + accent) } else { (bottom: 0.4pt + rule) },
  fill: none,
  inset: (x: 1.6mm, y: 2.2mm),
  haengend: auto,
) = {
  let spalten = withItem(if noPrices { (auto, 1fr, auto) } else if hideVat { (auto, 1fr, auto, auto, auto) } else { (auto, 1fr, auto, auto, auto, auto) }, auto)
  satz-tabelle(
    haengend: if haengend == auto { fill != none } else { haengend },
    columns: spalten,
    align: withItem(if noPrices { (left, left, right) } else if hideVat { (left, left, right, right, right) } else { (left, left, right, right, right, right) }, left),
    stroke: stroke,
    fill: fill,
    inset: inset,
    table.header(
      ..withItem(if noPrices {
        (kopf(cols.pos), kopf(cols.description), kopf(cols.quantity))
      } else if hideVat {
        (kopf(cols.pos), kopf(cols.description), kopf(cols.quantity), kopf(cols.unitPrice), kopf(cols.net))
      } else {
        (kopf(cols.pos), kopf(cols.description), kopf(cols.quantity), kopf(cols.unitPrice), kopf(cols.vat), kopf(cols.net))
      }, kopf(cols.at("itemNumber", default: "Art.-Nr."))),
    ),
    ..d.lines.map(l => {
      let detail = l.at("detail", default: none)
      let tag = l.at("kindLabel", default: none)
      let discount = l.at("discount", default: none)
      let item = if itemNumbers and not item-spalte { l.at("itemNumber", default: "") } else { "" }
      let desc = if detail == none and tag == none and discount == none and item == "" { zellentext(l.description) } else {
        let parts = ()
        if item != "" { parts.push(text(size: 8pt, fill: muted, zellentext(cols.at("itemNumber", default: "Art.-Nr.") + " " + item))) }
        if tag != none { parts.push(medium(text(size: 8pt, fill: muted, zellentext(tag)))) }
        parts.push(if detail == none and tag == none { zellentext(l.description) } else { medium(zellentext(l.description)) })
        if detail != none { parts.push(text(size: 0.9em, fill: muted, zellenbloecke(l.detailBlocks, footer-wrap, run-style))) }
        if discount != none { parts.push(text(size: 0.9em, fill: muted, zellentext(discount))) }
        stack(spacing: 1.4mm, ..parts)
      }
      let zeile = angebots-zeile(l, withItem(if noPrices { (l.pos, desc, l.quantity) } else if hideVat { (l.pos, desc, l.quantity, l.unitPrice, l.net) } else { (l.pos, desc, l.quantity, l.unitPrice, l.rate, l.net) }, nummernfeld(l.at("itemNumber", default: ""), 25mm)), muted, d.labels.at("notInTotal", default: none), beschreibung: if item-spalte { 2 } else { 1 }, betrag: if noPrices { none } else { auto })
      // Die Zwischensumme beginnt unter der Beschreibung, die Spalte Pos. bleibt frei
      gegliedert(l, zeile, spalten.len(), vor: ("",))
    }).flatten()
  )
  v(3mm)
}

#let zeilen-grid(zeilen, label-farbe: muted, wert-farbe: ink, row-gutter: 2.2mm) = grid(
  columns: (1fr, auto),
  align: (left, right),
  row-gutter: row-gutter,
  ..zeilen.map(r => (text(fill: label-farbe, r.label), text(fill: wert-farbe, r.value))).flatten()
)

// Ragt der Kasten um den Gesamtbetrag nicht in den Rand, rücken alle Zeilen der Summen so weit ein
#let kasten-einzug(stil, innen: 2mm) = if stil == "kasten" { innen - ueberstand(innen) } else { 0mm }

// Summenblock rechts, mindestens 80 mm, sonst so breit wie die längste Zeile. stil: "linie" (Linie über dem Gesamtbetrag),
// "kasten" (Gesamtbetrag auf einer Fläche, kasten-innen ist ihr Innenabstand) oder "doppellinie"
#let summen(stil: "linie", farbe: accent, flaeche: accent-soft, kasten-text: ink, kasten-innen: 2mm, gesamt-groesse: 1em) = if d.totals != none { context {
  let zeilen = (..d.totals.rows, d.totals.gross)
  let breitest(werte) = calc.max(0pt, ..werte.map(wert => measure(text(wert)).width))
  let einzug = kasten-einzug(stil, innen: kasten-innen)
  let inhalt = breitest(zeilen.map(zeile => zeile.label)) + breitest(zeilen.map(zeile => zeile.value)) * (gesamt-groesse / 1em) + 8mm + 2 * einzug
  let breite = calc.min(satzbreite.to-absolute(), calc.max(80mm.to-absolute(), inhalt.to-absolute()))
  align(right, block(width: breite, breakable: false, {
    set block(spacing: 0pt)
    if d.totals.rows.len() > 0 {
      pad(x: einzug, zeilen-grid(d.totals.rows))
      v(2.2mm)
    }
    let gesamt = grid(
      columns: (1fr, auto),
      align: (left + horizon, right + horizon),
      semibold(text(size: gesamt-groesse, fill: if stil == "kasten" { kasten-text } else { ink }, d.totals.gross.label)),
      semibold(text(size: gesamt-groesse, fill: if stil == "kasten" { kasten-text } else { ink }, d.totals.gross.value)),
    )
    if stil == "kasten" {
      // Der Text bleibt bündig mit den Zeilen darüber
      block(width: 100%, fill: flaeche, inset: (x: einzug, y: 2.6mm), outset: (x: kasten-innen - einzug), gesamt)
    } else if stil == "doppellinie" {
      line(length: 100%, stroke: 0.6pt + farbe)
      v(2.2mm)
      grid(
        columns: (1fr, auto),
        align: (left + top, right + top),
        semibold(text(size: gesamt-groesse, d.totals.gross.label)),
        doppelt-unterstrichen(semibold(text(size: gesamt-groesse, d.totals.gross.value)), farbe),
      )
    } else {
      line(length: 100%, stroke: 0.6pt + farbe)
      v(2.2mm)
      gesamt
    }
    for extra in (d.totals.at("included", default: none), d.totals.at("euroTax", default: none)) {
      if extra != none and extra.rows.len() > 0 {
        v(2.6mm)
        set text(size: 0.9em)
        grid(
          columns: (1fr, auto),
          align: (left, right),
          row-gutter: 1.8mm,
          grid.cell(colspan: 2, text(fill: muted, extra.label + ":")),
          ..extra.rows.map(r => (text(fill: muted, r.label), text(fill: muted, r.value))).flatten()
        )
      }
    }
  }))
  v(8mm)
} }

// Zahlungsplan (Angebot, Auftragsbestätigung), Pflichthinweis ohne Steuerausweis, Zahlung mit GiroCode, Unterschrift
// (Lieferschein) und Hinweis
#let abschluss(kopf: body => medium(text(size: 8pt, fill: accent, body)), stroke: (x, y) => if y == 0 { (bottom: 0.6pt + accent) } else { (bottom: 0.4pt + rule) }, fill: none) = {
  let plan = d.at("plan", default: none)
  if plan != none {
    block(breakable: false, {
      semibold(plan.title)
      v(1mm)
      if fill == none { plan-tabelle(plan, kopf, zellentext, satz-tabelle, innen: 6 * 1.6mm, stroke: stroke) } else {
        // Mit Flächen ragt der Plan wie die Positionen um den Innenabstand in den Rand
        plan-tabelle(plan, kopf, zellentext, satz-tabelle.with(haengend: true), innen: 8 * 1.6mm - 2 * ueberstand(1.6mm), stroke: stroke, fill: fill)
      }
    })
    v(4mm)
  }
  if d.taxNote != none {
    block(breakable: false, semibold(d.taxNote))
    v(2mm)
  }
  let girocode = girocode-feld(d, muted)
  if girocode != none {
    block(breakable: false, grid(columns: (1fr, 24mm), column-gutter: 8mm, align: (left + top, right + top), d.payment, girocode))
  } else if d.payment != none {
    block(breakable: false, d.payment)
  }
  let signature = d.at("signature", default: none)
  if signature != none {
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
  if d.note != none {
    v(2mm)
    zellenbloecke(d.noteBlocks, footer-wrap, run-style)
  }
}

// Mahnung: Einleitung mit Anrede, gemahnte Rechnungen, Forderung, Zahlung mit GiroCode, Schluss und Gruß
#let mahnung-inhalt(
  kopf: body => medium(text(size: 8pt, fill: accent, body)),
  stroke: (x, y) => if y == 0 { (bottom: 0.6pt + accent) } else { (bottom: 0.4pt + rule) },
  fill: none,
  summen-stil: "linie",
  summen-flaeche: accent-soft,
  kasten-text: ink,
  kasten-innen: 2mm,
  haengend: auto,
) = {
  let titel = d.at("invoiceLabels", default: (number: "Rechnung", date: "Rechnungsdatum"))
  if d.salutation != "" { d.salutation + parbreak() }
  zellenbloecke(d.introBlocks, footer-wrap, run-style)
  v(3mm)
  satz-tabelle(
    haengend: if haengend == auto { fill != none } else { haengend },
    columns: (1fr, auto, auto, auto),
    align: (left, right, right, right),
    stroke: stroke,
    fill: fill,
    inset: (x: 1.6mm, y: 2.2mm),
    table.header(kopf(titel.number), kopf(titel.date), kopf[Fällig seit], kopf[Offen]),
    ..d.invoices.map(i => (zellentext(i.number), i.date, i.due, i.open)).flatten()
  )
  v(3mm)
  align(right, block(width: 95mm, breakable: false, {
    set block(spacing: 0pt)
    let einzug = kasten-einzug(summen-stil, innen: kasten-innen)
    pad(x: einzug, zeilen-grid(d.rows))
    v(2.2mm)
    let betrag = semibold(d.total.value)
    let gesamt = grid(columns: (1fr, auto), align: (left, right), semibold(d.total.label), if summen-stil == "doppellinie" { doppelt-unterstrichen(betrag, ink) } else { betrag })
    if summen-stil == "kasten" {
      block(width: 100%, fill: summen-flaeche, inset: (x: einzug, y: 2.6mm), outset: (x: kasten-innen - einzug), text(fill: kasten-text, gesamt))
    } else {
      line(length: 100%, stroke: 0.6pt + accent)
      v(2.2mm)
      gesamt
    }
  }))
  v(8mm)
  let girocode = girocode-feld(d, muted)
  if girocode != none {
    block(breakable: false, grid(columns: (1fr, 24mm), column-gutter: 8mm, align: (left + top, right + top), semibold(zellentext(d.payment)), girocode))
  } else {
    block(breakable: false, semibold(zellentext(d.payment)))
  }
  v(2mm)
  let schluss = {
    zellenbloecke(d.closingBlocks, footer-wrap, run-style)
    v(4mm)
    d.greeting.split("\n").join(linebreak())
  }
  schluss-zusammen(spiegel, schluss)
}
