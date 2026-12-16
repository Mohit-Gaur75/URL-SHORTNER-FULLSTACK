const FORMULA_PREFIX_REGEX = /^[=+\-@\t\r]/;

/**
 * Escapes a single CSV cell per RFC 4180 and neutralizes spreadsheet formula
 * injection when string values begin with =, +, -, @, tab, or CR.
 */
export function escapeCsvCell(val) {
  if (val === null || val === undefined) return '""';
  const raw = String(val);
  const safe =
    typeof val === "string" && (FORMULA_PREFIX_REGEX.test(raw) || FORMULA_PREFIX_REGEX.test(raw.trimStart()))
      ? `'${raw}`
      : raw;
  return `"${safe.replace(/"/g, '""')}"`;
}

export function buildCsvContent(headers, rows) {
  return [
    headers.map(escapeCsvCell).join(","),
    ...rows.map((row) => row.map(escapeCsvCell).join(",")),
  ].join("\r\n");
}

function triggerDownload(filename, content, mimeType) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function downloadCsv(filename, headers, rows) {
  triggerDownload(filename, buildCsvContent(headers, rows), "text/csv;charset=utf-8;");
}

export function downloadJson(filename, data) {
  triggerDownload(filename, JSON.stringify(data, null, 2), "application/json;charset=utf-8;");
}
