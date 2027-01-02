import JSZip from "jszip";
import { sanitizeSpreadsheetValue } from "./spreadsheet";

export interface SimpleWorksheetColumn {
  header: string;
  key: string;
  width?: number;
}

type CellValue = string | number | boolean | null | undefined;

const INVALID_SHEET_NAME_CHARS_RE = /[:\\/?*[\]]/g;

function isValidXml10Char(code: number): boolean {
  return (
    code === 0x09 ||
    code === 0x0a ||
    code === 0x0d ||
    (code >= 0x20 && code !== 0x7f)
  );
}

function stripInvalidXmlChars(value: string): string {
  let result = "";
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (isValidXml10Char(code)) {
      result += value[i];
    }
  }
  return result;
}

function escapeXml(value: string): string {
  return stripInvalidXmlChars(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function columnIndexToLetter(index: number): string {
  let n = index + 1;
  let result = "";
  while (n > 0) {
    const rem = (n - 1) % 26;
    result = String.fromCharCode(65 + rem) + result;
    n = Math.floor((n - 1) / 26);
  }
  return result;
}

function sanitizeSheetName(name: string, fallbackIndex: number): string {
  const cleaned = stripInvalidXmlChars(name)
    .replace(INVALID_SHEET_NAME_CHARS_RE, " ")
    .trim()
    .slice(0, 31);
  return cleaned.length > 0 ? cleaned : `Sheet${fallbackIndex}`;
}

function serializeCell(ref: string, rawValue: CellValue): string {
  if (rawValue === null || rawValue === undefined) {
    return "";
  }
  if (typeof rawValue === "number") {
    if (!Number.isFinite(rawValue)) {
      return "";
    }
    return `<c r="${ref}" t="n"><v>${rawValue}</v></c>`;
  }
  if (typeof rawValue === "boolean") {
    return `<c r="${ref}" t="b"><v>${rawValue ? 1 : 0}</v></c>`;
  }
  const text = escapeXml(sanitizeSpreadsheetValue(String(rawValue)));
  return `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${text}</t></is></c>`;
}

export class SimpleWorksheet {
  public readonly name: string;
  public columns: SimpleWorksheetColumn[] = [];
  private readonly rows: Array<Record<string, unknown>> = [];

  constructor(name: string) {
    this.name = name;
  }

  addRow(row: Record<string, unknown>): void {
    this.rows.push(row);
  }

  toWorksheetXml(): string {
    const colsXml =
      this.columns.length > 0
        ? `<cols>${this.columns
            .map((col, idx) => {
              const width = typeof col.width === "number" && col.width > 0 ? col.width : 15;
              const colNum = idx + 1;
              return `<col min="${colNum}" max="${colNum}" width="${width}" customWidth="1"/>`;
            })
            .join("")}</cols>`
        : "";

    const rowXmlParts: string[] = [];
    let currentRowNum = 1;

    if (this.columns.length > 0) {
      const headerCells = this.columns
        .map((col, colIdx) => {
          const ref = `${columnIndexToLetter(colIdx)}${currentRowNum}`;
          return serializeCell(ref, col.header);
        })
        .filter(Boolean)
        .join("");
      rowXmlParts.push(`<row r="${currentRowNum}">${headerCells}</row>`);
      currentRowNum += 1;
    }

    for (const row of this.rows) {
      const cells = this.columns
        .map((col, colIdx) => {
          const ref = `${columnIndexToLetter(colIdx)}${currentRowNum}`;
          const val = row[col.key] as CellValue;
          return serializeCell(ref, val);
        })
        .filter(Boolean)
        .join("");
      rowXmlParts.push(`<row r="${currentRowNum}">${cells}</row>`);
      currentRowNum += 1;
    }

    return (
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
      colsXml +
      `<sheetData>${rowXmlParts.join("")}</sheetData>` +
      `</worksheet>`
    );
  }
}

/**
 * Lightweight OOXML (.xlsx) workbook writer built on top of JSZip.
 * Replaces exceljs for simple multi-sheet tabular exports without vulnerable unzip/glob dependencies.
 */
export class SimpleWorkbook {
  private readonly worksheets: SimpleWorksheet[] = [];

  public readonly xlsx = {
    writeBuffer: async (): Promise<ArrayBuffer> => {
      const zip = new JSZip();

      const sheetOverrides = this.worksheets
        .map(
          (_, idx) =>
            `<Override PartName="/xl/worksheets/sheet${idx + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`,
        )
        .join("");

      zip.file(
        "[Content_Types].xml",
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
          `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
          `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
          `<Default Extension="xml" ContentType="application/xml"/>` +
          `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>` +
          sheetOverrides +
          `</Types>`,
      );

      zip.file(
        "_rels/.rels",
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
          `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
          `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>` +
          `</Relationships>`,
      );

      const usedNames = new Set<string>();
      const sheetNodes: string[] = [];
      const sheetRelNodes: string[] = [];

      this.worksheets.forEach((sheet, idx) => {
        const sheetNum = idx + 1;
        let baseName = sanitizeSheetName(sheet.name, sheetNum);
        if (usedNames.has(baseName)) {
          const suffix = `_${sheetNum}`;
          baseName = `${baseName.slice(0, 31 - suffix.length)}${suffix}`;
        }
        usedNames.add(baseName);

        sheetNodes.push(
          `<sheet name="${escapeXml(baseName)}" sheetId="${sheetNum}" r:id="rId${sheetNum}"/>`,
        );
        sheetRelNodes.push(
          `<Relationship Id="rId${sheetNum}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${sheetNum}.xml"/>`,
        );

        zip.file(`xl/worksheets/sheet${sheetNum}.xml`, sheet.toWorksheetXml());
      });

      zip.file(
        "xl/workbook.xml",
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
          `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
          `<sheets>${sheetNodes.join("")}</sheets>` +
          `</workbook>`,
      );

      zip.file(
        "xl/_rels/workbook.xml.rels",
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
          `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
          sheetRelNodes.join("") +
          `</Relationships>`,
      );

      return zip.generateAsync({ type: "arraybuffer", compression: "DEFLATE" });
    },
  };

  addWorksheet(name: string): SimpleWorksheet {
    const sheet = new SimpleWorksheet(name);
    this.worksheets.push(sheet);
    return sheet;
  }
}

