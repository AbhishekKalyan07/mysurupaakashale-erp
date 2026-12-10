import { describe, expect, it } from "vitest";
import JSZip from "jszip";
import { SimpleWorkbook } from "../xlsxWriter";

describe("SimpleWorkbook (xlsxWriter)", () => {
  it("generates valid OOXML .xlsx zip with multiple sheets, types, and XML escaping", async () => {
    const workbook = new SimpleWorkbook();

    const ordersSheet = workbook.addWorksheet("Orders: Q1/2026?");
    ordersSheet.columns = [
      { header: "Order ID", key: "id", width: 20 },
      { header: "Customer & Notes", key: "customer", width: 30 },
      { header: "Amount", key: "amount", width: 12 },
      { header: "Paid", key: "paid", width: 10 },
    ];
    ordersSheet.addRow({
      id: "ORD-001",
      customer: 'A & B <Special> "VIP" \'Note\'',
      amount: 1250.5,
      paid: true,
    });
    ordersSheet.addRow({
      id: "ORD-002",
      customer: null,
      amount: 0,
      paid: false,
    });

    const summarySheet = workbook.addWorksheet("Summary");
    summarySheet.columns = [
      { header: "Metric", key: "metric", width: 20 },
      { header: "Value", key: "value", width: 15 },
    ];
    summarySheet.addRow({ metric: "Total", value: 1250.5 });

    const buffer = await workbook.xlsx.writeBuffer();
    expect(buffer).toBeInstanceOf(ArrayBuffer);
    expect(buffer.byteLength).toBeGreaterThan(0);

    const zip = await JSZip.loadAsync(buffer);
    expect(zip.file("[Content_Types].xml")).not.toBeNull();
    expect(zip.file("_rels/.rels")).not.toBeNull();
    expect(zip.file("xl/workbook.xml")).not.toBeNull();
    expect(zip.file("xl/_rels/workbook.xml.rels")).not.toBeNull();
    expect(zip.file("xl/worksheets/sheet1.xml")).not.toBeNull();
    expect(zip.file("xl/worksheets/sheet2.xml")).not.toBeNull();

    const workbookXml = await zip.file("xl/workbook.xml")!.async("string");
    expect(workbookXml).toContain('name="Orders  Q1 2026"');
    expect(workbookXml).toContain('name="Summary"');

    const sheet1Xml = await zip.file("xl/worksheets/sheet1.xml")!.async("string");
    expect(sheet1Xml).toContain("Order ID");
    expect(sheet1Xml).toContain(
      "A &amp; B &lt;Special&gt; &quot;VIP&quot; &apos;Note&apos;",
    );
    expect(sheet1Xml).toContain('<c r="C2" t="n"><v>1250.5</v></c>');
    expect(sheet1Xml).toContain('<c r="D2" t="b"><v>1</v></c>');
    expect(sheet1Xml).toContain('<c r="C3" t="n"><v>0</v></c>');
    expect(sheet1Xml).toContain('<c r="D3" t="b"><v>0</v></c>');
    expect(sheet1Xml).not.toContain('r="B3"');

    const sheet2Xml = await zip.file("xl/worksheets/sheet2.xml")!.async("string");
    expect(sheet2Xml).toContain("Total");
    expect(sheet2Xml).toContain('<c r="B2" t="n"><v>1250.5</v></c>');
  });

  it("deduplicates colliding sheet names after sanitization", async () => {
    const workbook = new SimpleWorkbook();
    workbook.addWorksheet("LongSheetNameExceedingThirtyOneCharacters_A");
    workbook.addWorksheet("LongSheetNameExceedingThirtyOneCharacters_B");

    const buffer = await workbook.xlsx.writeBuffer();
    const zip = await JSZip.loadAsync(buffer);
    const workbookXml = await zip.file("xl/workbook.xml")!.async("string");

    expect(workbookXml).toContain('name="LongSheetNameExceedingThirtyOne"');
    expect(workbookXml).toContain('name="LongSheetNameExceedingThirtyO_2"');
  });
});

