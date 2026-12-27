// Gemeinsame Teile für Entwürfe (Issue #342). Die Texte kommen fertig formatiert aus den Daten.

// Großes „ENTWURF“ quer über jede Seite. Als Vordergrund der Seite liegt es über Inhalt, Hintergrund und Briefpapier,
// keine Gestaltung kann es verdecken. Grau mit 15 % Deckung hält den Inhalt lesbar; auffälliger wäre Rot,
// etwa rgb(200, 30, 30, 45).
#let entwurf-vermerk(wort) = if wort != none {
  place(center + horizon, rotate(-45deg, text(font: "IBM Plex Sans SmBld", size: 110pt, fill: rgb(0, 0, 0, 38), wort)))
}

// QR-Code mit Beschriftung. Im Entwurf steht an seiner Stelle ein gestrichelter Platzhalter gleicher Größe: Umbruch und
// Abstände wie im endgültigen PDF, aber nichts, womit jemand einen Entwurf bezahlt.
#let qr-feld(svg, platzhalter, beschriftung, muted, klickbar: false) = box(width: 24mm, {
  if svg != none {
    image(bytes(svg), format: "svg", width: 24mm, alt: beschriftung)
  } else {
    rect(
      width: 24mm,
      height: 24mm,
      inset: 2mm,
      stroke: (paint: muted, thickness: 0.5pt, dash: "dashed"),
      align(center + horizon, text(size: 6.5pt, fill: muted, platzhalter)),
    )
  }
  v(1mm)
  // Ein langes Wort ohne Umbruchstelle liefe über den Rand
  let worte = beschriftung.split(" ").map(wort => if wort.clusters().len() > 16 { wort.clusters().join("\u{200B}") } else { wort })
  let zeile = text(size: 6.5pt, fill: muted, worte.join(" "))
  align(center, if klickbar { underline(zeile) } else { zeile })
})

// Codes neben der Zahlungsaufforderung: GiroCode und Zahlungslink (#1912), der Link auch zum Anklicken; none ohne beide
#let zahlungscodes(d, muted) = {
  let feld(name) = d.at(name, default: none)
  let codes = ()
  if feld("qr") != none or feld("qrPlaceholder") != none {
    codes.push(qr-feld(feld("qr"), feld("qrPlaceholder"), "GiroCode", muted))
  }
  if feld("paymentLinkQr") != none or feld("paymentLinkPlaceholder") != none {
    let klickbar = feld("paymentLink") != none
    let code = qr-feld(feld("paymentLinkQr"), feld("paymentLinkPlaceholder"), feld("paymentLinkLabel"), muted, klickbar: klickbar)
    codes.push(if klickbar { link(feld("paymentLink"), code) } else { code })
  }
  if codes.len() > 0 { grid(columns: codes.len(), column-gutter: 6mm, ..codes) }
}

// Zahlungsaufforderung, rechts daneben die Codes, wenn es welche gibt
#let zahlung-mit-codes(d, satz, muted) = {
  let codes = zahlungscodes(d, muted)
  if codes != none {
    block(breakable: false, grid(columns: (1fr, auto), column-gutter: 8mm, align: (left + top, right + top), satz, codes))
  } else if satz != none {
    block(breakable: false, satz)
  }
}
