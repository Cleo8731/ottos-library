// Pictures of the pages of a PDF, for a model that reads images and not PDF files (Codex).
// PDF.js draws each page on a canvas from @napi-rs/canvas (a drawing library with no window
// of its own, so it also runs in the main process and in tests) and the canvas is saved as a
// JPEG. A page is drawn with its longer side at most MAX_SIDE pixels: sharp enough to read
// small print, small enough to send five at once.
import { createCanvas } from "@napi-rs/canvas";
import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import type { ImageFile } from "../calls/call-types.ts";
import { PdfUnreadable } from "./pdf.ts";

const MAX_SIDE = 1800;
const JPEG_QUALITY = 90;

/**
 * Draws the given pages (counting from 1) of a PDF, in the order asked, or every page for "all". Throws PdfUnreadable when the file or a
 * page cannot be drawn.
 */
export async function renderPages(bytes: Uint8Array, numbers: readonly number[] | "all"): Promise<ImageFile[]> {
  // PDF.js takes over the buffer it is given, so it gets a copy.
  const loading = pdfjs.getDocument({ data: new Uint8Array(bytes), useSystemFonts: false, verbosity: 0 });
  try {
    const pdf = await loading.promise;
    const out: ImageFile[] = [];
    for (const n of numbers === "all" ? Array.from({ length: pdf.numPages }, (_, i) => i + 1) : numbers) {
      const page = await pdf.getPage(n);
      const natural = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: MAX_SIDE / Math.max(natural.width, natural.height) });
      const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
      // A page with no background of its own would come out transparent, and a transparent JPEG is black.
      const context = canvas.getContext("2d");
      context.fillStyle = "#ffffff";
      context.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: context as never, viewport, canvas: canvas as never }).promise;
      out.push({ data: new Uint8Array(canvas.toBuffer("image/jpeg", JPEG_QUALITY)), mediaType: "image/jpeg" });
      page.cleanup();
    }
    return out;
  } catch {
    throw new PdfUnreadable("its pages could not be drawn to be read");
  } finally {
    await loading.destroy().catch(() => undefined);
  }
}
