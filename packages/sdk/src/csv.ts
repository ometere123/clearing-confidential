// Strict obligation CSV parser (browser-safe: no node imports).
// ---- CSV import: strict canonical decimals; refuses to guess.
export interface CsvObligation { ref: string; debtor: string; creditor: string; amount: string; weight: number; partial_allowed: boolean; dueUnix?: bigint }

type CsvRecord = { line: number; fields: string[] };
type CsvParseResult = { records: CsvRecord[]; error?: { line: number; message: string } };

/** Parse RFC 4180-style records, including quoted commas and escaped quotes. */
function parseRecords(text: string): CsvParseResult {
  const records: CsvRecord[] = [];
  let fields: string[] = [], field = "", line = 1, recordLine = 1;
  let quoted = false, afterQuote = false, recordHasData = false;
  const endField = () => { fields.push(field); field = ""; afterQuote = false; };
  const endRecord = () => {
    endField();
    if (fields.some((v) => v.trim() !== "")) records.push({ line: recordLine, fields });
    fields = []; recordHasData = false; recordLine = line;
  };

  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; }
        else { quoted = false; afterQuote = true; }
      } else if (ch === "\r" || ch === "\n") {
        if (ch === "\r" && text[i + 1] === "\n") i++;
        field += "\n"; line++;
      } else field += ch;
      continue;
    }

    if (afterQuote && ch !== "," && ch !== "\r" && ch !== "\n") {
      return { records, error: { line, message: "unexpected character after a quoted field" } };
    }
    if (ch === '"') {
      if (field.trim() !== "") return { records, error: { line, message: "quote inside an unquoted field" } };
      field = ""; quoted = true; recordHasData = true;
    } else if (ch === ",") {
      endField(); recordHasData = true;
    } else if (ch === "\r" || ch === "\n") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      endRecord(); line++; recordLine = line;
    } else {
      field += ch;
      if (ch.trim() !== "") recordHasData = true;
    }
  }

  if (quoted) return { records, error: { line: recordLine, message: "unterminated quoted field" } };
  if (recordHasData || fields.length > 0 || field !== "" || afterQuote) endRecord();
  return { records };
}

export function parseObligationCsv(text: string): { rows: CsvObligation[]; errors: { line: number; message: string }[] } {
  const parsed = parseRecords(text.replace(/^\uFEFF/, ""));
  const errors: { line: number; message: string }[] = []; const rows: CsvObligation[] = [];
  if (parsed.error) return { rows, errors: [parsed.error] };
  if (!parsed.records.length) return { rows, errors: [{ line: 0, message: "empty file" }] };
  const head = parsed.records[0]!.fields.map((s) => s.trim().toLowerCase());
  if (new Set(head).size !== head.length) errors.push({ line: 1, message: "duplicate column name" });
  const need = ["ref", "debtor", "creditor", "amount"];
  for (const n of need) if (!head.includes(n)) errors.push({ line: 1, message: `missing column ${n}` });
  if (errors.length) return { rows, errors };
  const col = (r: string[], n: string) => (r[head.indexOf(n)] ?? "").trim();
  const seen = new Set<string>();
  parsed.records.slice(1).forEach(({ line: ln, fields: r }) => {
    if (r.length !== head.length) return void errors.push({ line: ln, message: `expected ${head.length} columns, got ${r.length}` });
    const ref = col(r, "ref"), debtor = col(r, "debtor"), creditor = col(r, "creditor"), amount = col(r, "amount");
    const weightS = head.includes("weight") ? col(r, "weight") : "1", partialS = head.includes("partial") ? col(r, "partial").toLowerCase() : "true";
    const dueS = head.includes("due") ? col(r, "due") : "";
    if (!ref) return void errors.push({ line: ln, message: "ref required" });
    if (/[\u0000-\u001f\u007f]/.test(ref)) return void errors.push({ line: ln, message: "ref cannot contain control characters" });
    if (seen.has(`${creditor}|${ref}`)) return void errors.push({ line: ln, message: `duplicate ref ${ref} for creditor` });
    if (!/^G[A-Z2-7]{55}$/.test(debtor) || !/^G[A-Z2-7]{55}$/.test(creditor)) return void errors.push({ line: ln, message: "debtor/creditor must be Stellar G… addresses" });
    if (debtor === creditor) return void errors.push({ line: ln, message: "debtor and creditor are the same" });
    if (!/^(0|[1-9][0-9]{0,38})$/.test(amount) || amount === "0") return void errors.push({ line: ln, message: "amount must be a positive canonical integer in base units (no decimals/exponent)" });
    const weight = Number(weightS);
    if (!Number.isInteger(weight) || weight < 0 || weight > 1_000_000) return void errors.push({ line: ln, message: "weight must be an integer 0..1000000" });
    if (!["true", "false"].includes(partialS)) return void errors.push({ line: ln, message: "partial must be true|false" });
    let dueUnix: bigint | undefined;
    if (dueS) {
      const ms = /^\d{4}-\d{2}-\d{2}$/.test(dueS) ? Date.parse(`${dueS}T00:00:00Z`) : NaN;
      if (!Number.isFinite(ms) || ms < 0 || new Date(ms).toISOString().slice(0, 10) !== dueS) return void errors.push({ line: ln, message: "due must be a valid YYYY-MM-DD date (UTC)" });
      dueUnix = BigInt(ms / 1000);
    }
    seen.add(`${creditor}|${ref}`);
    rows.push({ ref, debtor, creditor, amount, weight, partial_allowed: partialS === "true", ...(dueUnix === undefined ? {} : { dueUnix }) });
  });
  return { rows, errors };
}
