const maxBytes = 8 * 1024 * 1024;
const maxPages = 5;
const maxPixels = 16_000_000;
const maxCharacters = 100_000;

function checkImageSize(width: number, height: number) {
  if (width < 1 || height < 1 || width > 8192 || height > 8192 || width * height > maxPixels) {
    throw new Error("Use an image up to 8,192 pixels per side and 16 megapixels.");
  }
}

// Inspect the compressed header before asking the browser to allocate a bitmap.
function imageType(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length >= 24 && view.getUint32(0) === 0x89504e47 &&
      view.getUint32(4) === 0x0d0a1a0a && view.getUint32(8) === 13 &&
      view.getUint32(12) === 0x49484452) {
    checkImageSize(view.getUint32(16), view.getUint32(20));
    return "image/png";
  }
  if (bytes[0] === 0xff && bytes[1] === 0xd8) {
    let offset = 2;
    while (offset < bytes.length && bytes[offset] === 0xff) {
      while (bytes[offset] === 0xff) offset++;
      const marker = bytes[offset++];
      if (marker === 0xda || marker === 0xd9 || offset + 2 > bytes.length) break;
      const size = view.getUint16(offset);
      if (size < 2 || offset + size > bytes.length) break;
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
        if (size < 8) break;
        checkImageSize(view.getUint16(offset + 5), view.getUint16(offset + 3));
        return "image/jpeg";
      }
      offset += size;
    }
  }
  throw new Error("Choose a valid PDF, PNG or JPEG file.");
}

async function createReader() {
  const { createWorker, OEM } = (await import("tesseract.js")).default;
  const assets = new URL("/ocr/", window.location.origin).href;
  const failure = new Error("Text recognition unavailable. Check local OCR assets or enter rows manually.");
  let rejectWorker!: (error:Error)=>void;
  const failed = new Promise<never>((_,reject)=>{rejectWorker=reject});
  const pending = createWorker(["eng", "tur"], OEM.LSTM_ONLY, {
    errorHandler: () => rejectWorker(failure),
    workerPath: assets + "worker.min.js",
    workerBlobURL: false,
    corePath: assets + "tesseract-core-lstm.wasm.js",
    langPath: assets.slice(0, -1),
    cacheMethod: "none",
    gzip: true,
  });
  const timer = setTimeout(()=>rejectWorker(failure), 30000);
  try {
    return await Promise.race([pending,failed]);
  } catch {
    void pending.then(worker=>worker.terminate()).catch(()=>{});
    throw failure;
  } finally { clearTimeout(timer); }
}

async function readPdf(
  bytes: Uint8Array,
  recognize: (canvas: HTMLCanvasElement) => Promise<string>,
  progress: (message: string) => void,
) {
  const tail = new TextDecoder().decode(bytes.subarray(-1024));
  if (!tail.trimEnd().endsWith("%%EOF")) throw new Error("The PDF is incomplete.");

  const pdfjs = await import("pdfjs-dist");
  pdfjs.GlobalWorkerOptions.workerSrc = "/ocr/pdf.worker.min.mjs";
  const task = pdfjs.getDocument({
    data: bytes,
    stopAtErrors: true,
    useWorkerFetch: false,
    maxImageSize: maxPixels,
    canvasMaxAreaInBytes: maxPixels * 4,
  });
  const canvas = document.createElement("canvas");
  try {
    const pdf = await task.promise;
    if (pdf.numPages < 1 || pdf.numPages > maxPages) {
      throw new Error("Choose a PDF with 1 to 5 pages.");
    }
    const { info } = await pdf.getMetadata();
    if (info && typeof info === "object" && "EncryptFilterName" in info && info.EncryptFilterName) {
      throw new Error("Choose a PDF without encryption.");
    }

    const pages: string[] = [];
    let length = 0;
    for (let number = 1; number <= pdf.numPages; number++) {
      const label = "page " + number + " of " + pdf.numPages;
      progress("Reading " + label);
      const page = await pdf.getPage(number);
      try {
        const { width, height } = page.getViewport({ scale: 1 });
        if (!(width >= 1 && height >= 1 && width <= 2000 && height <= 2000)) {
          throw new Error("PDF pages must be up to 2,000 points per side.");
        }
        const { items } = await page.getTextContent();
        let text = items.map(item => "str" in item ? item.str + (item.hasEOL ? "\n" : " ") : "")
          .join("").trim();
        // A scan may have a digital header, footer or even a full cover letter.
        const hasScan = (await page.getOperatorList()).fnArray.some(op =>
          op === pdfjs.OPS.paintImageXObject || op === pdfjs.OPS.paintInlineImageXObject ||
          op === pdfjs.OPS.paintImageMaskXObject || op === pdfjs.OPS.paintInlineImageXObjectGroup ||
          op === pdfjs.OPS.paintImageXObjectRepeat || op === pdfjs.OPS.paintImageMaskXObjectGroup ||
          op === pdfjs.OPS.paintImageMaskXObjectRepeat
        );
        if (!text || hasScan) {
          progress("Recognizing text on " + label);
          const scale = Math.min(2.5, Math.sqrt(12_000_000 / (width * height)));
          const viewport = page.getViewport({ scale });
          canvas.width = Math.ceil(viewport.width);
          canvas.height = Math.ceil(viewport.height);
          const canvasContext = canvas.getContext("2d");
          if (!canvasContext) throw new Error("This browser cannot render the PDF.");
          await page.render({ canvas, canvasContext, viewport, background: "#fff" }).promise;
          const scanned = await recognize(canvas);
          text = [...new Set([text,scanned].filter(Boolean))].join("\n");
        }
        length += text.length + (pages.length ? 1 : 0);
        if (length > maxCharacters) throw new Error("Use a document with up to 100,000 characters.");
        pages.push(text);
      } finally {
        page.cleanup();
        canvas.width = canvas.height = 0;
      }
    }
    return pages.join("\n").trim();
  } catch (error) {
    if (error instanceof Error && error.name === "PasswordException") {
      throw new Error("Choose a PDF without encryption.");
    }
    if (error instanceof Error && ["InvalidPDFException", "FormatError", "UnknownErrorException"].includes(error.name)) {
      throw new Error("The PDF is damaged or unsupported.");
    }
    throw error;
  } finally {
    await task.destroy();
  }
}

export async function readDocument(file: File, progress: (s: string) => void): Promise<string> {
  if (file.size < 1 || file.size > maxBytes) throw new Error("Choose a file up to 8 MiB.");
  progress("Opening document");
  const bytes = new Uint8Array(await file.arrayBuffer());
  let worker: Awaited<ReturnType<typeof createReader>> | undefined;
  async function recognize(canvas: HTMLCanvasElement) {
    worker ??= await createReader();
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const timeout = new Promise<never>((_,reject)=>{
        timer = setTimeout(()=>reject(Error("Text recognition timed out. Try a smaller scan.")),60000);
      });
      const { data } = await Promise.race([worker.recognize(canvas),timeout]);
      return data.text.trim();
    } finally { clearTimeout(timer); }
  }

  try {
    let text: string;
    if (new TextDecoder().decode(bytes.subarray(0, 5)) === "%PDF-") {
      text = await readPdf(bytes, recognize, progress);
    } else {
      const type = imageType(bytes);
      const bitmap = await createImageBitmap(new Blob([bytes.buffer], { type }));
      const canvas = document.createElement("canvas");
      try {
        checkImageSize(bitmap.width, bitmap.height);
        canvas.width = bitmap.width;
        canvas.height = bitmap.height;
        const context = canvas.getContext("2d");
        if (!context) throw new Error("This browser cannot render the image.");
        context.fillStyle = "#fff";
        context.fillRect(0, 0, canvas.width, canvas.height);
        context.drawImage(bitmap, 0, 0);
        progress("Recognizing text");
        text = await recognize(canvas);
      } finally {
        bitmap.close();
        canvas.width = canvas.height = 0;
      }
    }
    if (!text) throw new Error("No readable text found. Try a clearer scan.");
    if (text.length > maxCharacters) throw new Error("Use a document with up to 100,000 characters.");
    return text;
  } finally {
    await worker?.terminate();
  }
}
