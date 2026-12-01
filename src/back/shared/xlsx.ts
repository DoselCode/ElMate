import { deflateRawSync } from "node:zlib";

/**
 * Generador mínimo de planillas .xlsx (una hoja), sin dependencias: arma el XML de Office Open
 * y lo empaqueta en un zip. Pensado para exportar tablas del panel con aspecto prolijo: título,
 * subtítulo, encabezado con el color de la marca, filas alternadas, totales destacados, notas al pie,
 * filtros, encabezado congelado e impresión apaisada ajustada al ancho de la hoja.
 * Solo corre en el servidor (usa node:zlib); sin "server-only" para poder probarlo con vitest.
 */

export type XlsxFormat =
  | "text"
  | "number" // tal cual (cantidades: 3 o 0,25)
  | "integer" // 1.234
  | "money" // $ 1.234,50 (negativos en rojo)
  | "signed" // +5 en verde / −0,5 en rojo
  | "ticket" // #42
  | "datetime"; // 28/11/2026 12:30
export type XlsxValue = string | number | Date | null | undefined;
export type XlsxColumn = {
  header: string;
  width?: number;
  format?: XlsxFormat;
  align?: "left" | "center" | "right";
  /** Columnas seguidas con el mismo grupo comparten un encabezado arriba (por ejemplo, "Detalle por forma de pago"). */
  group?: string;
};
export type XlsxSheet = {
  name: string;
  /** Título grande arriba de la tabla. */
  title?: string;
  /** Línea gris debajo del título (fecha, filtros, cantidad de filas). */
  subtitle?: string;
  columns: XlsxColumn[];
  rows: XlsxValue[][];
  /** Filas que se ven en gris (por ejemplo, meses sin datos). Mismo índice que `rows`. */
  muted?: boolean[];
  /** Fila final destacada (por ejemplo, los totales). */
  footer?: XlsxValue[];
  /** Aclaraciones debajo de la tabla. */
  notes?: string[];
};

export const XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

// Paleta de la marca (front/shared/styles/globals.css)
const COLOR = {
  primary: "FF0B5F9E",
  primarySoft: "FFE3EEF8",
  foreground: "FF10151C",
  muted: "FF56626F",
  faint: "FF9AA4AF",
  border: "FFE0E5EC",
  zebra: "FFF5F8FB",
  white: "FFFFFFFF",
};

const NUM_FMT: Record<Exclude<XlsxFormat, "text" | "number">, string> = {
  integer: "#,##0",
  money: `"$ "#,##0.00;[Red]-"$ "#,##0.00`,
  signed: "[Color10]+General;[Red]-General;0",
  ticket: `"#"0`,
  datetime: "dd/mm/yyyy hh:mm",
};

/** Argentina no tiene horario de verano: UTC−3 fijo. Excel no guarda zona horaria, se escribe la hora local. */
const AR_OFFSET_MS = 3 * 60 * 60 * 1000;
const EXCEL_EPOCH_DAYS = 25569; // 1970-01-01 en días de Excel

export function buildXlsx(sheet: XlsxSheet): Uint8Array {
  const styles = new Styles();
  const sheetName = safeSheetName(sheet.name);
  const { xml, headerRow, firstHeaderRow } = sheetXml(sheet, styles);
  return zip([
    ["[Content_Types].xml", CONTENT_TYPES],
    ["_rels/.rels", ROOT_RELS],
    ["xl/workbook.xml", workbookXml(sheetName, firstHeaderRow, headerRow)],
    ["xl/_rels/workbook.xml.rels", WORKBOOK_RELS],
    ["xl/styles.xml", styles.xml()],
    ["xl/worksheets/sheet1.xml", xml],
  ]);
}

/** Respuesta de descarga (el nombre se limpia para Content-Disposition). */
export function xlsxResponse(bytes: Uint8Array, filename: string): Response {
  return new Response(bytes as BodyInit, {
    headers: {
      "Content-Type": XLSX_MIME,
      "Content-Disposition": `attachment; filename="${filename.replace(/[^\w.-]/g, "_")}"`,
      "Cache-Control": "no-store",
    },
  });
}

// ---- Estilos -------------------------------------------------------------------------------

type Font = { bold?: boolean; italic?: boolean; size?: number; color?: string };
type CellStyle = {
  font?: Font;
  fill?: string;
  border?: "row" | "total" | "header";
  numFmt?: string;
  align?: "left" | "center" | "right";
  wrap?: boolean;
};

/** Junta las combinaciones de estilo que se usan y arma styles.xml con cada una una sola vez. */
class Styles {
  private fonts = new Index<string>();
  private fills = new Index<string>();
  private borders = new Index<string>();
  private numFmts = new Map<string, number>();
  private xfs = new Index<string>();

  constructor() {
    this.fonts.add(fontXml({}));
    this.fills.add(`<fill><patternFill patternType="none"/></fill>`);
    this.fills.add(`<fill><patternFill patternType="gray125"/></fill>`);
    this.borders.add(`<border><left/><right/><top/><bottom/><diagonal/></border>`);
    this.xfs.add(`<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>`);
  }

  id(s: CellStyle): number {
    const fontId = this.fonts.add(fontXml(s.font ?? {}));
    const fillId = s.fill
      ? this.fills.add(`<fill><patternFill patternType="solid"><fgColor rgb="${s.fill}"/><bgColor indexed="64"/></patternFill></fill>`)
      : 0;
    const borderId = s.border ? this.borders.add(borderXml(s.border)) : 0;
    let numFmtId = 0;
    if (s.numFmt) {
      numFmtId = this.numFmts.get(s.numFmt) ?? 164 + this.numFmts.size;
      this.numFmts.set(s.numFmt, numFmtId);
    }
    const align = s.align || s.wrap ? `<alignment vertical="center"${s.align ? ` horizontal="${s.align}"` : ""}${s.wrap ? ` wrapText="1"` : ""}/>` : "";
    return this.xfs.add(
      `<xf numFmtId="${numFmtId}" fontId="${fontId}" fillId="${fillId}" borderId="${borderId}" xfId="0"` +
        `${numFmtId ? ` applyNumberFormat="1"` : ""} applyFont="1"${fillId ? ` applyFill="1"` : ""}${borderId ? ` applyBorder="1"` : ""}` +
        (align ? ` applyAlignment="1">${align}</xf>` : "/>"),
    );
  }

  xml(): string {
    const numFmts = [...this.numFmts].map(([code, id]) => `<numFmt numFmtId="${id}" formatCode="${esc(code)}"/>`).join("");
    return (
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
      (numFmts ? `<numFmts count="${this.numFmts.size}">${numFmts}</numFmts>` : "") +
      this.fonts.xml("fonts") +
      this.fills.xml("fills") +
      this.borders.xml("borders") +
      `<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>` +
      this.xfs.xml("cellXfs") +
      `<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>` +
      `</styleSheet>`
    );
  }
}

class Index<T> {
  private items: T[] = [];
  private ids = new Map<T, number>();
  add(item: T): number {
    let id = this.ids.get(item);
    if (id === undefined) {
      id = this.items.length;
      this.items.push(item);
      this.ids.set(item, id);
    }
    return id;
  }
  xml(tag: string): string {
    return `<${tag} count="${this.items.length}">${this.items.join("")}</${tag}>`;
  }
}

function fontXml({ bold, italic, size = 11, color = COLOR.foreground }: Font): string {
  return `<font>${bold ? "<b/>" : ""}${italic ? "<i/>" : ""}<sz val="${size}"/><color rgb="${color}"/><name val="Calibri"/><family val="2"/></font>`;
}

function borderXml(kind: "row" | "total" | "header"): string {
  if (kind === "header") return `<border><left/><right/><top/><bottom style="medium"><color rgb="${COLOR.primary}"/></bottom><diagonal/></border>`;
  if (kind === "total") return `<border><left/><right/><top style="medium"><color rgb="${COLOR.primary}"/></top><bottom/><diagonal/></border>`;
  return `<border><left/><right/><top/><bottom style="thin"><color rgb="${COLOR.border}"/></bottom><diagonal/></border>`;
}

// ---- Hoja ----------------------------------------------------------------------------------

function sheetXml(sheet: XlsxSheet, styles: Styles): { xml: string; headerRow: number; firstHeaderRow: number } {
  const { columns, rows, footer, notes, title, subtitle, muted } = sheet;
  const lastCol = colName(columns.length - 1);
  const out: string[] = [];
  const merges: string[] = [];
  let r = 1;

  if (title) {
    out.push(`<row r="${r}" ht="28" customHeight="1">${textCell(`A${r}`, title, styles.id({ font: { bold: true, size: 18, color: COLOR.primary }, align: "left" }))}</row>`);
    merges.push(`A${r}:${lastCol}${r}`);
    r++;
  }
  if (subtitle) {
    out.push(`<row r="${r}" ht="18" customHeight="1">${textCell(`A${r}`, subtitle, styles.id({ font: { size: 10, color: COLOR.muted }, align: "left" }))}</row>`);
    merges.push(`A${r}:${lastCol}${r}`);
    r++;
  }
  if (title || subtitle) r++; // fila en blanco antes de la tabla

  // Con grupos, el encabezado ocupa dos filas: arriba el grupo (unido sobre sus columnas) y abajo cada columna;
  // las columnas sin grupo se unen en vertical para que el encabezado se vea parejo
  const grouped = columns.some((c) => c.group);
  const alignOf = (c: XlsxColumn) => c.align ?? (isNumeric(c.format) ? "right" : "left");
  const headerStyle = (align: "left" | "center" | "right", border?: "header") =>
    styles.id({ font: { bold: true, color: COLOR.white }, fill: COLOR.primary, border, align, wrap: true });
  const firstHeaderRow = r;
  if (grouped) {
    const cells = columns.map((c, i) => {
      const ref = `${colName(i)}${r}`;
      if (!c.group) {
        merges.push(`${ref}:${colName(i)}${r + 1}`);
        return textCell(ref, c.header, headerStyle(alignOf(c)));
      }
      if (columns[i - 1]?.group === c.group) return `<c r="${ref}" s="${headerStyle("center")}"/>`;
      let end = i;
      while (columns[end + 1]?.group === c.group) end++;
      if (end > i) merges.push(`${ref}:${colName(end)}${r}`);
      return textCell(ref, c.group, headerStyle("center"));
    });
    out.push(`<row r="${r}" ht="22" customHeight="1">${cells.join("")}</row>`);
    r++;
  }
  const headerRow = r;
  const headerCells = columns.map((c, i) => {
    const ref = `${colName(i)}${r}`;
    const s = headerStyle(alignOf(c), "header");
    // Sin grupo y con encabezado de dos filas, el texto ya está en la celda unida de arriba
    return grouped && !c.group ? `<c r="${ref}" s="${s}"/>` : textCell(ref, c.header, s);
  });
  out.push(`<row r="${r}" ht="30" customHeight="1">${headerCells.join("")}</row>`);
  r++;

  rows.forEach((values, i) => {
    const tone = muted?.[i] ? "muted" : i % 2 === 1 ? "zebra" : "plain";
    out.push(rowXml(r, values, columns, styles, tone));
    r++;
  });
  const lastDataRow = r - 1;

  if (footer) {
    out.push(rowXml(r, footer, columns, styles, "total", 22));
    r++;
  }
  if (notes?.length) {
    r++;
    const s = styles.id({ font: { italic: true, size: 10, color: COLOR.muted }, align: "left" });
    for (const note of notes) {
      out.push(`<row r="${r}">${textCell(`A${r}`, note, s)}</row>`);
      merges.push(`A${r}:${lastCol}${r}`);
      r++;
    }
  }

  const cols = columns.map((c, i) => `<col min="${i + 1}" max="${i + 1}" width="${c.width ?? 14}" customWidth="1"/>`).join("");
  const xml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
    `<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>` +
    `<sheetViews><sheetView workbookViewId="0" showGridLines="0">` +
    `<pane ySplit="${headerRow}" topLeftCell="A${headerRow + 1}" activePane="bottomLeft" state="frozen"/>` +
    `<selection pane="bottomLeft" activeCell="A${headerRow + 1}" sqref="A${headerRow + 1}"/>` +
    `</sheetView></sheetViews>` +
    `<sheetFormatPr defaultRowHeight="18" customHeight="1"/>` +
    `<cols>${cols}</cols>` +
    `<sheetData>${out.join("")}</sheetData>` +
    (rows.length > 0 ? `<autoFilter ref="A${headerRow}:${lastCol}${lastDataRow}"/>` : "") +
    (merges.length ? `<mergeCells count="${merges.length}">${merges.map((m) => `<mergeCell ref="${m}"/>`).join("")}</mergeCells>` : "") +
    `<printOptions horizontalCentered="1"/>` +
    `<pageMargins left="0.4" right="0.4" top="0.5" bottom="0.5" header="0.3" footer="0.3"/>` +
    `<pageSetup paperSize="9" orientation="landscape" fitToWidth="1" fitToHeight="0"/>` +
    `<headerFooter><oddFooter>&amp;R&amp;8Página &amp;P de &amp;N</oddFooter></headerFooter>` +
    `</worksheet>`;
  return { xml, headerRow, firstHeaderRow };
}

type Tone = "plain" | "zebra" | "muted" | "total";

function rowXml(r: number, values: XlsxValue[], columns: XlsxColumn[], styles: Styles, tone: Tone, height?: number): string {
  const cells = columns.map((col, i) => cellXml(`${colName(i)}${r}`, values[i], col, styles, tone)).join("");
  return `<row r="${r}"${height ? ` ht="${height}" customHeight="1"` : ""}>${cells}</row>`;
}

function cellXml(ref: string, value: XlsxValue, col: XlsxColumn, styles: Styles, tone: Tone): string {
  const format = col.format ?? "text";
  const isDate = value instanceof Date;
  const isNumber = typeof value === "number" && Number.isFinite(value);
  const numFmt = isDate ? NUM_FMT.datetime : isNumber && format !== "text" && format !== "number" ? NUM_FMT[format] : undefined;
  const s = styles.id({
    font: {
      bold: tone === "total",
      color: tone === "muted" ? COLOR.faint : COLOR.foreground,
    },
    fill: tone === "zebra" ? COLOR.zebra : tone === "total" ? COLOR.primarySoft : undefined,
    border: tone === "total" ? "total" : "row",
    numFmt,
    align: col.align ?? (isNumeric(format) ? "right" : "left"),
  });

  // Celda vacía con estilo, para que la fila alternada y el borde se vean parejos
  if (value === null || value === undefined || value === "" || (typeof value === "number" && !isNumber)) {
    return `<c r="${ref}" s="${s}"/>`;
  }
  if (isDate) {
    const serial = (value.getTime() - AR_OFFSET_MS) / 86_400_000 + EXCEL_EPOCH_DAYS;
    return `<c r="${ref}" s="${s}"><v>${serial}</v></c>`;
  }
  if (isNumber) return `<c r="${ref}" s="${s}"><v>${value}</v></c>`;
  return textCell(ref, String(value), s);
}

const textCell = (ref: string, text: string, s: number) =>
  `<c r="${ref}" s="${s}" t="inlineStr"><is><t xml:space="preserve">${esc(text)}</t></is></c>`;

const isNumeric = (f: XlsxFormat | undefined) => f !== undefined && f !== "text";

/** 0 → A, 25 → Z, 26 → AA */
function colName(i: number): string {
  let s = "";
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}

/** Escapa XML y quita los caracteres de control que Excel rechaza. */
function esc(text: string): string {
  return text
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** Excel no admite : \ / ? * [ ] en el nombre de la hoja, y lo corta en 31 caracteres. */
function safeSheetName(name: string): string {
  return name.replace(/[:\\/?*[\]]/g, " ").slice(0, 31).trim() || "Hoja1";
}

/** Al imprimir, el encabezado de la tabla se repite en cada página. */
function workbookXml(sheetName: string, firstHeaderRow: number, headerRow: number): string {
  const quoted = `'${sheetName.replace(/'/g, "''")}'`;
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
    `<sheets><sheet name="${esc(sheetName)}" sheetId="1" r:id="rId1"/></sheets>` +
    `<definedNames><definedName name="_xlnm.Print_Titles" localSheetId="0">${esc(`${quoted}!$${firstHeaderRow}:$${headerRow}`)}</definedName></definedNames>` +
    `</workbook>`
  );
}

const CONTENT_TYPES =
  `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
  `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
  `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
  `<Default Extension="xml" ContentType="application/xml"/>` +
  `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>` +
  `<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>` +
  `<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>` +
  `</Types>`;

const ROOT_RELS =
  `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
  `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
  `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>` +
  `</Relationships>`;

const WORKBOOK_RELS =
  `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
  `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
  `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>` +
  `<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>` +
  `</Relationships>`;

// ---- Zip (deflate, sin cifrado) ------------------------------------------------------------

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(data: Uint8Array): number {
  let c = 0xffffffff;
  for (const byte of data) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function zip(files: [string, string][]): Uint8Array {
  const encoder = new TextEncoder();
  const local: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  // Fecha fija 1/1/2026 en formato DOS: no importa para Excel y deja el archivo reproducible
  const dosTime = 0;
  const dosDate = ((2026 - 1980) << 9) | (1 << 5) | 1;

  for (const [name, content] of files) {
    const nameBytes = Buffer.from(encoder.encode(name));
    const raw = encoder.encode(content);
    const data = deflateRawSync(raw);
    const crc = crc32(raw);

    const header = Buffer.alloc(30);
    header.writeUInt32LE(0x04034b50, 0);
    header.writeUInt16LE(20, 4); // versión necesaria
    header.writeUInt16LE(0x0800, 6); // nombres en UTF-8
    header.writeUInt16LE(8, 8); // deflate
    header.writeUInt16LE(dosTime, 10);
    header.writeUInt16LE(dosDate, 12);
    header.writeUInt32LE(crc, 14);
    header.writeUInt32LE(data.length, 18);
    header.writeUInt32LE(raw.length, 22);
    header.writeUInt16LE(nameBytes.length, 26);
    header.writeUInt16LE(0, 28);
    local.push(header, nameBytes, data);

    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(20, 4); // versión que lo creó
    entry.writeUInt16LE(20, 6);
    entry.writeUInt16LE(0x0800, 8);
    entry.writeUInt16LE(8, 10);
    entry.writeUInt16LE(dosTime, 12);
    entry.writeUInt16LE(dosDate, 14);
    entry.writeUInt32LE(crc, 16);
    entry.writeUInt32LE(data.length, 20);
    entry.writeUInt32LE(raw.length, 24);
    entry.writeUInt16LE(nameBytes.length, 28);
    entry.writeUInt32LE(offset, 42);
    central.push(entry, nameBytes);

    offset += header.length + nameBytes.length + data.length;
  }

  const centralSize = central.reduce((s, b) => s + b.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(centralSize, 12);
  end.writeUInt32LE(offset, 16);

  return new Uint8Array(Buffer.concat([...local, ...central, end]));
}
