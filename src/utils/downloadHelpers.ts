import JSZip from 'jszip';
import type { UploadedAsset } from '../types/bot';

function dataUrlToBlob(dataUrl: string): Blob {
  const [header, base64] = dataUrl.split(',');
  const mimeMatch = header.match(/:(.*?);/);
  const mime = mimeMatch ? mimeMatch[1] : 'image/png';
  const binary = atob(base64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mime });
}

export function triggerBlobDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export function downloadSingleAsset(asset: UploadedAsset) {
  const blob = dataUrlToBlob(asset.dataUrl);
  triggerBlobDownload(blob, asset.renamedName);
}

export function downloadCompositeImage(dataUrl: string, filename = 'قالب برق.png') {
  const blob = dataUrlToBlob(dataUrl);
  triggerBlobDownload(blob, filename);
}

/**
 * Downloads all images belonging to a Discord message in one click:
 * - If 1 image: downloads it directly with its renamed filename (e.g. "بنر برق.jpg").
 * - If 2 or more images: bundles them into a clean ZIP containing every renamed image.
 */
export async function downloadMessageAssets(
  assets: UploadedAsset[],
  zipName = 'صور برق.zip'
): Promise<{ mode: 'single' | 'zip'; count: number }> {
  if (assets.length === 0) {
    return { mode: 'single', count: 0 };
  }

  if (assets.length === 1) {
    downloadSingleAsset(assets[0]);
    return { mode: 'single', count: 1 };
  }

  const zip = new JSZip();
  for (const asset of assets) {
    const blob = dataUrlToBlob(asset.dataUrl);
    zip.file(asset.renamedName, blob);
  }

  const content = await zip.generateAsync({ type: 'blob' });
  triggerBlobDownload(content, zipName);
  return { mode: 'zip', count: assets.length };
}
