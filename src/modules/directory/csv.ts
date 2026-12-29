/**
 * Pure RFC-4180 CSV parser & formula-safe serializer for staff directory import/export.
 * Zero external dependencies.
 */

export const EXPECTED_EMPLOYEE_CSV_HEADERS = [
  "employee_code",
  "full_name",
  "email",
  "phone",
  "job_title",
  "employment_type",
  "workplace_code",
  "department_code",
  "manager_employee_code",
  "join_date",
  "exit_date",
] as const;

export const REQUIRED_EMPLOYEE_CSV_HEADERS = [
  "employee_code",
  "full_name",
  "employment_type",
  "workplace_code",
  "join_date",
] as const;

export interface ParsedCsvResult {
  headers: string[];
  rows: Array<{ rowNumber: number; values: Record<string, string> }>;
  missingHeaders: string[];
}

/**
 * Parses CSV text handling UTF-8 BOM, CRLF/LF, quoted fields, commas inside quotes,
 * and escaped double-quotes (`""`).
 */
export function parseCsvRecords(rawInput: string): string[][] {
  const input = rawInput.replace(/^\uFEFF/, "");
  const records: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;

  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (inQuotes) {
      if (ch === '"') {
        if (input[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\r" || ch === "\n") {
      if (ch === "\r" && input[i + 1] === "\n") {
        i++;
      }
      row.push(field);
      field = "";
      if (row.some((cell) => cell.trim() !== "")) {
        records.push(row);
      }
      row = [];
    } else {
      field += ch;
    }
  }

  if (inQuotes) {
    throw new Error("CSV contains an unclosed quoted field.");
  }

  row.push(field);
  if (row.some((cell) => cell.trim() !== "")) {
    records.push(row);
  }

  return records;
}

export function parseEmployeeCsv(rawCsv: string): ParsedCsvResult {
  const records = parseCsvRecords(rawCsv);
  if (records.length === 0) {
    return {
      headers: [],
      rows: [],
      missingHeaders: [...REQUIRED_EMPLOYEE_CSV_HEADERS],
    };
  }

  const headerRow = records[0] ?? [];
  const headers = headerRow.map((h) => h.trim().toLowerCase());
  const missingHeaders = REQUIRED_EMPLOYEE_CSV_HEADERS.filter(
    (req) => !headers.includes(req),
  );

  const rows: ParsedCsvResult["rows"] = [];
  for (let r = 1; r < records.length; r++) {
    const cells = records[r] ?? [];
    const values: Record<string, string> = {};
    for (let c = 0; c < headers.length; c++) {
      const key = headers[c];
      if (!key) continue;
      values[key] = (cells[c] ?? "").trim();
    }
    rows.push({ rowNumber: r + 1, values });
  }

  return { headers, rows, missingHeaders };
}

/**
 * Escapes a cell for RFC-4180 CSV output and neutralizes spreadsheet formula injection
 * (`=`, `+`, `-`, `@`, tab, CR).
 */
export function escapeCsvCell(raw: string | null | undefined): string {
  const value = raw ?? "";
  const formulaSafe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  if (/[",\r\n]/.test(formulaSafe)) {
    return `"${formulaSafe.replaceAll('"', '""')}"`;
  }
  return formulaSafe;
}
