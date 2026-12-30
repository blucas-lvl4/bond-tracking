// Preserve typed amounts as numbers. Text from forms or spreadsheets is always
// escaped separately so formula-like input remains literal in spreadsheet apps.
export function encodeCsv(rows: unknown[][]) {
  const cell = (v: unknown) => {
    if (typeof v === 'number' && Number.isFinite(v)) return String(v)
    const escaped = String(v ?? '')
      .replace(/^(\s*[=+@-])/, "'$1")
      .replaceAll('"', '""')
    return '"' + escaped + '"'
  }
  return rows.map((row) => row.map(cell).join(',')).join('\r\n')
}
