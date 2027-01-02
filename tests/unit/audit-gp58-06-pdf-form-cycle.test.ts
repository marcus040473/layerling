import { describe, expect, it } from "vitest";
import { PdfPictureError, readPdfPage, type PdfCanvas } from "@/lib/pdfPicture";

function mockCanvas(): PdfCanvas {
  return {
    save() {}, restore() {}, transform() {}, beginPath() {}, moveTo() {}, lineTo() {},
    bezierCurveTo() {}, closePath() {}, fill() {}, stroke() {}, clip() {}, drawImage() {},
    fillStyle: "", strokeStyle: "", lineWidth: 1,
  };
}

function pdfBytes(body: string): Uint8Array {
  return new TextEncoder().encode(body);
}

describe("Audit gp58-06: PDF Form XObject cycle/bomb guard and finite cm transform", () => {
  it("stops a cyclic exponential Form XObject after one pass instead of burning millions of steps", async () => {
    const formStream = `0 0 9 9 re f ${"/Fm1 Do ".repeat(10)}`;
    const bytes = pdfBytes(`%PDF-1.4
1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj
2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj
3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Contents 4 0 R /Resources << /XObject << /Fm1 5 0 R >> >> >> endobj
4 0 obj << /Length 7 >> stream
/Fm1 Do
endstream endobj
5 0 obj << /Type /XObject /Subtype /Form /Length ${formStream.length} >> stream
${formStream}
endstream endobj
trailer << /Root 1 0 R >>
%%EOF`);
    let fills = 0;
    const canvas = mockCanvas();
    canvas.fill = () => { fills += 1; };
    const page = readPdfPage(bytes);
    const t0 = performance.now();
    await page.draw(canvas, 2, async () => ({} as CanvasImageSource));
    expect(fills).toBe(1);
    expect(performance.now() - t0).toBeLessThan(200);
  });

  it("rejects a non-cyclic exponential diamond Form DAG cleanly", async () => {
    const levels: string[] = [];
    const xobjs: string[] = [];
    for (let i = 0; i <= 7; i += 1) {
      const objId = 10 + i;
      xobjs.push(`/F${i} ${objId} 0 R`);
      const body = i === 0 ? "0 0 1 1 re f" : `/F${i - 1} Do `.repeat(5);
      levels.push(`${objId} 0 obj << /Type /XObject /Subtype /Form /Length ${body.length} >> stream\n${body}\nendstream endobj`);
    }
    const bytes = pdfBytes(`%PDF-1.4
1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj
2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj
3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Contents 4 0 R /Resources << /XObject << ${xobjs.join(" ")} >> >> >> endobj
4 0 obj << /Length 6 >> stream
/F7 Do
endstream endobj
${levels.join("\n")}
trailer << /Root 1 0 R >>
%%EOF`);
    const page = readPdfPage(bytes);
    const t0 = performance.now();
    await expect(page.draw(mockCanvas(), 2, async () => ({} as CanvasImageSource))).rejects.toThrow(PdfPictureError);
    expect(performance.now() - t0).toBeLessThan(500);
  });

  it("ignores non-finite cm transforms so image coverage never becomes NaN", async () => {
    const content = `${"9".repeat(400)} 0 0 ${"9".repeat(400)} 0 0 cm /Im1 Do`;
    const bytes = pdfBytes(`%PDF-1.4
1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj
2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj
3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Contents 4 0 R /Resources << /XObject << /Im1 5 0 R >> >> >> endobj
4 0 obj << /Length ${content.length} >> stream
${content}
endstream endobj
5 0 obj << /Type /XObject /Subtype /Image /Width 1 /Height 1 /ColorSpace /DeviceGray /BitsPerComponent 8 /Length 1 >> stream
\x80
endstream endobj
trailer << /Root 1 0 R >>
%%EOF`);
    const page = readPdfPage(bytes);
    const drawn = await page.draw(mockCanvas(), 2, async () => ({ width: 1, height: 1 } as unknown as CanvasImageSource));
    expect(Number.isFinite(drawn.pictures)).toBe(true);
  });
});
