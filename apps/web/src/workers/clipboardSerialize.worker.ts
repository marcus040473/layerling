/// <reference lib="webworker" />

import { buildMessage } from "@/lib/buildStamp";

export type ClipboardSerializeWorkerRequest = {
  id: number;
  prefix: string;
  copiedAt: number;
  shapesJson: string;
  placeholderPrefix: string;
  arrays: Array<Float32Array | Float64Array>;
  fontsJson?: string;
  maxBytes: number;
};

export type ClipboardSerializeWorkerResponse =
  | { id: number; blob: Blob; byteLength: number }
  | { id: number; tooLarge: true }
  | { id: number; error: string };

const CHUNK_FLOATS = 50_000;
const textEncoder = new TextEncoder();

self.postMessage(buildMessage());

self.onmessage = (event: MessageEvent<ClipboardSerializeWorkerRequest>) => {
  const { id, prefix, copiedAt, shapesJson, placeholderPrefix, arrays, fontsJson, maxBytes } = event.data;
  try {
    const parts: string[] = [];
    let totalBytes = 0;

    const pushText = (chunk: string, asciiOnly = false): boolean => {
      if (!chunk) return true;
      totalBytes += asciiOnly ? chunk.length : textEncoder.encode(chunk).byteLength;
      if (totalBytes > maxBytes) return false;
      parts.push(chunk);
      return true;
    };

    if (!pushText(`${prefix}{"copiedAt":${Math.max(0, Math.floor(copiedAt))},"shapes":`, true)) {
      self.postMessage({ id, tooLarge: true } satisfies ClipboardSerializeWorkerResponse);
      return;
    }

    const tokenPrefix = `"${placeholderPrefix}`;
    const tokenSuffix = `__"`;
    let cursor = 0;

    while (cursor < shapesJson.length) {
      const tokenStart = shapesJson.indexOf(tokenPrefix, cursor);
      if (tokenStart < 0) {
        if (!pushText(shapesJson.slice(cursor))) {
          self.postMessage({ id, tooLarge: true } satisfies ClipboardSerializeWorkerResponse);
          return;
        }
        break;
      }
      if (tokenStart > cursor) {
        if (!pushText(shapesJson.slice(cursor, tokenStart))) {
          self.postMessage({ id, tooLarge: true } satisfies ClipboardSerializeWorkerResponse);
          return;
        }
      }
      const indexStart = tokenStart + tokenPrefix.length;
      const tokenEnd = shapesJson.indexOf(tokenSuffix, indexStart);
      if (tokenEnd < 0) {
        if (!pushText(shapesJson.slice(tokenStart))) {
          self.postMessage({ id, tooLarge: true } satisfies ClipboardSerializeWorkerResponse);
          return;
        }
        break;
      }
      const arrayIndex = Number(shapesJson.slice(indexStart, tokenEnd));
      const values = arrays[arrayIndex];
      if (!values) {
        if (!pushText("[]", true)) {
          self.postMessage({ id, tooLarge: true } satisfies ClipboardSerializeWorkerResponse);
          return;
        }
      } else {
        if (!pushText("[", true)) {
          self.postMessage({ id, tooLarge: true } satisfies ClipboardSerializeWorkerResponse);
          return;
        }
        const n = values.length;
        for (let start = 0; start < n; start += CHUNK_FLOATS) {
          if (start > 0 && !pushText(",", true)) {
            self.postMessage({ id, tooLarge: true } satisfies ClipboardSerializeWorkerResponse);
            return;
          }
          const end = Math.min(n, start + CHUNK_FLOATS);
          const slice = new Array<number>(end - start);
          for (let i = start; i < end; i += 1) slice[i - start] = values[i];
          const encoded = JSON.stringify(slice).slice(1, -1);
          if (!pushText(encoded, true)) {
            self.postMessage({ id, tooLarge: true } satisfies ClipboardSerializeWorkerResponse);
            return;
          }
        }
        if (!pushText("]", true)) {
          self.postMessage({ id, tooLarge: true } satisfies ClipboardSerializeWorkerResponse);
          return;
        }
      }
      cursor = tokenEnd + tokenSuffix.length;
    }

    if (fontsJson && fontsJson !== "[]") {
      if (!pushText(`,"fonts":`, true) || !pushText(fontsJson)) {
        self.postMessage({ id, tooLarge: true } satisfies ClipboardSerializeWorkerResponse);
        return;
      }
    }
    if (!pushText("}", true)) {
      self.postMessage({ id, tooLarge: true } satisfies ClipboardSerializeWorkerResponse);
      return;
    }

    const blob = new Blob(parts, { type: "text/plain" });
    if (blob.size > maxBytes) {
      self.postMessage({ id, tooLarge: true } satisfies ClipboardSerializeWorkerResponse);
      return;
    }
    self.postMessage({ id, blob, byteLength: blob.size } satisfies ClipboardSerializeWorkerResponse);
  } catch (error) {
    self.postMessage({ id, error: error instanceof Error ? error.message : String(error) } satisfies ClipboardSerializeWorkerResponse);
  }
};
