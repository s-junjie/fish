import { loadImageAsset } from "../interactions/image-loader";

function base64ToArrayBuffer(b64: string): ArrayBuffer {
  const binary = atob(b64);
  const buffer = new ArrayBuffer(binary.length);
  const view = new Uint8Array(buffer);
  for (let i = 0; i < binary.length; i++) view[i] = binary.charCodeAt(i);
  return buffer;
}

export interface HarnessResult {
  uri: string;
  width: number;
  height: number;
}

async function trimAlphaBbox(file: File, name: string): Promise<File> {
  const bitmap = await createImageBitmap(file);
  const { width, height } = bitmap;
  const srcCanvas = document.createElement("canvas");
  srcCanvas.width = width;
  srcCanvas.height = height;
  const srcCtx = srcCanvas.getContext("2d");
  if (!srcCtx) {
    bitmap.close();
    return file;
  }
  srcCtx.drawImage(bitmap, 0, 0);
  bitmap.close();

  const { data } = srcCtx.getImageData(0, 0, width, height);
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (data[(y * width + x) * 4 + 3] > 0) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < minX || maxY < minY) return file;
  if (minX === 0 && minY === 0 && maxX === width - 1 && maxY === height - 1) return file;

  const cropW = maxX - minX + 1;
  const cropH = maxY - minY + 1;
  const dstCanvas = document.createElement("canvas");
  dstCanvas.width = cropW;
  dstCanvas.height = cropH;
  const dstCtx = dstCanvas.getContext("2d");
  if (!dstCtx) return file;
  dstCtx.drawImage(srcCanvas, minX, minY, cropW, cropH, 0, 0, cropW, cropH);

  const blob = await new Promise<Blob | null>((resolve) => dstCanvas.toBlob(resolve, "image/png"));
  return blob ? new File([blob], name, { type: "image/png" }) : file;
}

async function optimizeImage(name: string, mime: string, b64: string, trim = false): Promise<HarnessResult> {
  const raw = new File([base64ToArrayBuffer(b64)], name, { type: mime });
  const file = trim ? await trimAlphaBbox(raw, name) : raw;
  const asset = await loadImageAsset(file, name);
  return { uri: asset.uri, width: asset.width ?? 0, height: asset.height ?? 0 };
}

declare global {
  interface Window {
    fishOptimizeImage?: typeof optimizeImage;
  }
}

window.fishOptimizeImage = optimizeImage;
