import { GifReader } from 'omggif';
import { GIFEncoder, applyPalette, quantize } from 'gifenc';
import type { AssetRole, BotSettings, SlotRect, TemplateConfig, UploadedAsset } from '../types/bot';

export function getFileExtension(filename: string): string {
  const clean = filename.split('?')[0];
  const dot = clean.lastIndexOf('.');
  if (dot === -1) return 'png';
  const ext = clean.slice(dot + 1).toLowerCase();
  if (['png', 'jpg', 'jpeg', 'webp', 'gif'].includes(ext)) {
    return ext === 'jpeg' ? 'jpg' : ext;
  }
  return 'png';
}

export function detectAssetRole(width: number, height: number): AssetRole {
  if (height === 0) return 'banner';
  return width / height >= 1.2 ? 'banner' : 'avatar';
}

export function applyAutoRenaming(
  assets: UploadedAsset[],
  settings: Pick<BotSettings, 'bannerFilePrefix' | 'avatarFilePrefix'>
): UploadedAsset[] {
  const counters: Record<AssetRole, number> = {
    banner: 0,
    avatar: 0,
  };

  return assets.map((asset) => {
    counters[asset.role] += 1;
    const count = counters[asset.role];
    const base =
      asset.role === 'banner'
        ? settings.bannerFilePrefix.trim() || 'بنر برق'
        : settings.avatarFilePrefix.trim() || 'بروفايل برق';

    const suffix = count > 1 ? ` ${count}` : '';
    const renamedName = `${base}${suffix}.${asset.extension}`;

    return {
      ...asset,
      renamedName,
    };
  });
}

export function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = (err) => reject(err);
    img.src = src;
  });
}

function drawRoundedPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const radius = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function drawSlotDrawable(
  ctx: CanvasRenderingContext2D,
  img: CanvasImageSource & { width?: number; height?: number; naturalWidth?: number; naturalHeight?: number },
  slot: SlotRect,
  scale = 1
) {
  const sx = slot.x * scale;
  const sy = slot.y * scale;
  const sw = slot.width * scale;
  const sh = slot.height * scale;
  const sr = slot.radius * scale;
  const sbw = slot.borderWidth * scale;

  if (sw <= 0 || sh <= 0) return;

  const srcW = img.naturalWidth || img.width || 1;
  const srcH = img.naturalHeight || img.height || 1;

  ctx.save();

  if (sbw > 0) {
    ctx.beginPath();
    if (slot.shape === 'circle') {
      const cx = sx + sw / 2;
      const cy = sy + sh / 2;
      const r = Math.min(sw, sh) / 2 + sbw / 2;
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
    } else {
      drawRoundedPath(ctx, sx - sbw / 2, sy - sbw / 2, sw + sbw, sh + sbw, sr + sbw / 2);
    }
    ctx.fillStyle = slot.borderColor;
    ctx.fill();
  }

  ctx.beginPath();
  if (slot.shape === 'circle') {
    const cx = sx + sw / 2;
    const cy = sy + sh / 2;
    const r = Math.min(sw, sh) / 2;
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
  } else {
    drawRoundedPath(ctx, sx, sy, sw, sh, sr);
  }
  ctx.clip();

  const imgRatio = srcW / srcH;
  const slotRatio = sw / sh;
  let drawW = sw;
  let drawH = sh;
  let offsetX = sx;
  let offsetY = sy;

  if (imgRatio > slotRatio) {
    drawH = sh;
    drawW = sh * imgRatio;
    offsetX = sx - (drawW - sw) / 2;
  } else {
    drawW = sw;
    drawH = sw / imgRatio;
    offsetY = sy - (drawH - sh) / 2;
  }

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, offsetX, offsetY, drawW, drawH);

  ctx.restore();
}

function drawSlotBackdrop(
  ctx: CanvasRenderingContext2D,
  slot: SlotRect,
  color: string,
  scale = 1
) {
  const sx = slot.x * scale;
  const sy = slot.y * scale;
  const sw = slot.width * scale;
  const sh = slot.height * scale;
  const sr = slot.radius * scale;

  ctx.save();
  ctx.beginPath();
  if (slot.shape === 'circle') {
    ctx.arc(sx + sw / 2, sy + sh / 2, Math.min(sw, sh) / 2, 0, Math.PI * 2);
  } else {
    drawRoundedPath(ctx, sx, sy, sw, sh, sr);
  }
  ctx.fillStyle = color;
  ctx.fill();
  ctx.restore();
}

/**
 * Renders a static PNG composite of the template filled with Banner and Avatar.
 */
export async function renderCompositeTemplate(
  template: TemplateConfig,
  bannerSrc: string | null,
  avatarSrc: string | null
): Promise<string> {
  const canvas = document.createElement('canvas');
  canvas.width = template.width;
  canvas.height = template.height;
  const ctx = canvas.getContext('2d')!;

  const [tplImg, bannerImg, avatarImg] = await Promise.all([
    loadImageElement(template.dataUrl),
    bannerSrc ? loadImageElement(bannerSrc).catch(() => null) : Promise.resolve(null),
    avatarSrc ? loadImageElement(avatarSrc).catch(() => null) : Promise.resolve(null),
  ]);

  if (template.layerOrder === 'below') {
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, template.width, template.height);

    // Subtle dark placeholder inside empty banner/avatar cutouts
    drawSlotBackdrop(ctx, template.bannerSlot, '#16181D');
    if (bannerImg) drawSlotDrawable(ctx, bannerImg, template.bannerSlot);

    // Mask out banner behind avatar circle cleanly before drawing avatar
    drawSlotBackdrop(ctx, template.avatarSlot, '#111214');
    if (avatarImg) drawSlotDrawable(ctx, avatarImg, template.avatarSlot);

    // Place untouched BRQ template cutout overlay strictly on top
    ctx.drawImage(tplImg, 0, 0, template.width, template.height);
  } else {
    ctx.drawImage(tplImg, 0, 0, template.width, template.height);
    if (bannerImg) drawSlotDrawable(ctx, bannerImg, template.bannerSlot);
    if (avatarImg) drawSlotDrawable(ctx, avatarImg, template.avatarSlot);
  }

  return canvas.toDataURL('image/png');
}

interface DecodedGif {
  width: number;
  height: number;
  frames: { canvas: HTMLCanvasElement; delayMs: number }[];
  totalDurationMs: number;
}

function dataUrlToUint8Array(dataUrl: string): Uint8Array {
  const base64 = dataUrl.split(',')[1];
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function decodeGifDataUrl(dataUrl: string, maxFrames = 48): DecodedGif {
  const bytes = dataUrlToUint8Array(dataUrl);
  const reader = new GifReader(bytes);
  const w = reader.width;
  const h = reader.height;

  const accumCanvas = document.createElement('canvas');
  accumCanvas.width = w;
  accumCanvas.height = h;
  const accumCtx = accumCanvas.getContext('2d')!;

  const tempCanvas = document.createElement('canvas');
  tempCanvas.width = w;
  tempCanvas.height = h;
  const tempCtx = tempCanvas.getContext('2d')!;

  const frameCount = reader.numFrames();
  const step = frameCount > maxFrames ? Math.ceil(frameCount / maxFrames) : 1;
  const frames: { canvas: HTMLCanvasElement; delayMs: number }[] = [];
  let totalDurationMs = 0;
  let prevBackup: ImageData | null = null;

  for (let i = 0; i < frameCount; i++) {
    const info = reader.frameInfo(i);
    const delayMs = Math.max(20, (info.delay || 8) * 10);

    if (info.disposal === 3) {
      prevBackup = accumCtx.getImageData(0, 0, w, h);
    }

    const rgba = new Uint8ClampedArray(w * h * 4);
    reader.decodeAndBlitFrameRGBA(i, rgba);
    const imgData = new ImageData(rgba, w, h);
    tempCtx.clearRect(0, 0, w, h);
    tempCtx.putImageData(imgData, 0, 0);
    accumCtx.drawImage(tempCanvas, 0, 0);

    if (i % step === 0) {
      const snap = document.createElement('canvas');
      snap.width = w;
      snap.height = h;
      snap.getContext('2d')!.drawImage(accumCanvas, 0, 0);
      const effectiveDelay = delayMs * step;
      frames.push({ canvas: snap, delayMs: effectiveDelay });
      totalDurationMs += effectiveDelay;
    }

    if (info.disposal === 2) {
      accumCtx.clearRect(info.x, info.y, info.width, info.height);
    } else if (info.disposal === 3 && prevBackup) {
      accumCtx.putImageData(prevBackup, 0, 0);
    }
  }

  return { width: w, height: h, frames, totalDurationMs: Math.max(100, totalDurationMs) };
}

function getFrameAtTime(gif: DecodedGif, tMs: number): HTMLCanvasElement {
  const mod = tMs % gif.totalDurationMs;
  let acc = 0;
  for (const frame of gif.frames) {
    acc += frame.delayMs;
    if (mod < acc) return frame.canvas;
  }
  return gif.frames[gif.frames.length - 1].canvas;
}

/**
 * Encodes a genuine looping animated .gif Blob right in the browser when
 * either Banner or Avatar (or both) is an animated GIF.
 */
export async function renderAnimatedCompositeGif(
  template: TemplateConfig,
  bannerAsset: UploadedAsset | null,
  avatarAsset: UploadedAsset | null
): Promise<Blob> {
  // Export at crisp 624px wide (matches Discord bot animated output & keeps GIF fast/lightweight)
  const scale = template.width > 640 ? 624 / template.width : 1;
  const outW = Math.round(template.width * scale);
  const outH = Math.round(template.height * scale);

  const tplImg = await loadImageElement(template.dataUrl);

  const bannerGif = bannerAsset?.isAnimated ? decodeGifDataUrl(bannerAsset.dataUrl) : null;
  const avatarGif = avatarAsset?.isAnimated ? decodeGifDataUrl(avatarAsset.dataUrl) : null;

  const bannerStatic =
    bannerAsset && !bannerAsset.isAnimated
      ? await loadImageElement(bannerAsset.dataUrl)
      : null;
  const avatarStatic =
    avatarAsset && !avatarAsset.isAnimated
      ? await loadImageElement(avatarAsset.dataUrl)
      : null;

  // Build timeline from primary animated GIF
  const driver = bannerGif ?? avatarGif!;
  const canvas = document.createElement('canvas');
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;

  const gif = GIFEncoder();
  let elapsed = 0;

  for (let i = 0; i < driver.frames.length; i++) {
    const delayMs = driver.frames[i].delayMs;
    const bannerFrame = bannerGif ? getFrameAtTime(bannerGif, elapsed) : bannerStatic;
    const avatarFrame = avatarGif ? getFrameAtTime(avatarGif, elapsed) : avatarStatic;

    ctx.clearRect(0, 0, outW, outH);

    if (template.layerOrder === 'below') {
      ctx.fillStyle = '#000000';
      ctx.fillRect(0, 0, outW, outH);
      drawSlotBackdrop(ctx, template.bannerSlot, '#16181D', scale);
      if (bannerFrame) drawSlotDrawable(ctx, bannerFrame, template.bannerSlot, scale);
      drawSlotBackdrop(ctx, template.avatarSlot, '#111214', scale);
      if (avatarFrame) drawSlotDrawable(ctx, avatarFrame, template.avatarSlot, scale);
      ctx.drawImage(tplImg, 0, 0, outW, outH);
    } else {
      ctx.drawImage(tplImg, 0, 0, outW, outH);
      if (bannerFrame) drawSlotDrawable(ctx, bannerFrame, template.bannerSlot, scale);
      if (avatarFrame) drawSlotDrawable(ctx, avatarFrame, template.avatarSlot, scale);
    }

    const { data } = ctx.getImageData(0, 0, outW, outH);
    const palette = quantize(data, 256);
    const index = applyPalette(data, palette);
    gif.writeFrame(index, outW, outH, {
      palette,
      delay: delayMs,
      repeat: 0,
    });

    elapsed += delayMs;
  }

  gif.finish();
  const outputBytes = new Uint8Array(gif.bytes());
  return new Blob([outputBytes], { type: 'image/gif' });
}

/**
 * Automatically upgrades any uploaded static image to Super HD:
 * 1) Smart 2x upscale (up to 2048px wide for banner / 1024px for avatar)
 * 2) Luminance-aware unsharp mask sharpening + gentle micro-contrast clarity pass
 */
async function enhanceStaticImageSuperHD(
  img: HTMLImageElement,
  role: AssetRole
): Promise<{ dataUrl: string; width: number; height: number; sizeBytes: number }> {
  const srcW = img.naturalWidth;
  const srcH = img.naturalHeight;

  const targetMinLongEdge = role === 'banner' ? 1920 : 1024;
  const currentLong = Math.max(srcW, srcH);

  // Never downscale an already high-res image; only upscale smaller images up to 2x Super HD
  let scale = 1;
  if (currentLong < targetMinLongEdge) {
    scale = Math.min(2, targetMinLongEdge / Math.max(1, currentLong));
  }

  const outW = Math.max(1, Math.round(srcW * scale));
  const outH = Math.max(1, Math.round(srcH * scale));

  const canvas = document.createElement('canvas');
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, outW, outH);

  // Unsharp-mask 3x3 sharpening + subtle micro-contrast clarity pass
  const imgData = ctx.getImageData(0, 0, outW, outH);
  const src = new Uint8ClampedArray(imgData.data);
  const dst = imgData.data;

  const amount = 0.42; // Crisp Super HD detail boost without haloing
  const contrast = 1.035;
  const clampByte = (v: number) => (v < 0 ? 0 : v > 255 ? 255 : v);

  for (let y = 1; y < outH - 1; y++) {
    const row = y * outW;
    for (let x = 1; x < outW - 1; x++) {
      const idx = (row + x) * 4;
      const up = ((y - 1) * outW + x) * 4;
      const dn = ((y + 1) * outW + x) * 4;
      const lt = (row + x - 1) * 4;
      const rt = (row + x + 1) * 4;

      for (let c = 0; c < 3; c++) {
        const center = src[idx + c];
        const blur =
          (src[up + c] + src[dn + c] + src[lt + c] + src[rt + c] + center * 4) * 0.125;
        const sharpened = center + (center - blur) * amount;
        const contrasted = (sharpened - 128) * contrast + 128;
        dst[idx + c] = clampByte(Math.round(contrasted));
      }
    }
  }

  ctx.putImageData(imgData, 0, 0);

  const enhancedDataUrl = canvas.toDataURL('image/png');
  const approxBytes = Math.round(((enhancedDataUrl.length - 22) * 3) / 4);
  return {
    dataUrl: enhancedDataUrl,
    width: outW,
    height: outH,
    sizeBytes: approxBytes,
  };
}

export async function fileToUploadedAsset(
  file: File,
  forcedRole?: AssetRole
): Promise<UploadedAsset> {
  const rawDataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });

  const img = await loadImageElement(rawDataUrl);
  const role = forcedRole ?? detectAssetRole(img.naturalWidth, img.naturalHeight);
  const extension = getFileExtension(file.name);
  const isAnimated = extension === 'gif' || file.type === 'image/gif';

  // Automatically enhance every static image to Super HD silently
  if (!isAnimated) {
    const enhanced = await enhanceStaticImageSuperHD(img, role);
    return {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      role,
      originalName: file.name,
      renamedName: file.name,
      dataUrl: enhanced.dataUrl,
      width: enhanced.width,
      height: enhanced.height,
      sizeBytes: enhanced.sizeBytes,
      extension: 'png',
      isAnimated: false,
    };
  }

  return {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    role,
    originalName: file.name,
    renamedName: file.name,
    dataUrl: rawDataUrl,
    width: img.naturalWidth,
    height: img.naturalHeight,
    sizeBytes: file.size,
    extension,
    isAnimated: true,
  };
}

export async function urlToUploadedAsset(
  url: string,
  originalName: string,
  role: AssetRole
): Promise<UploadedAsset> {
  const res = await fetch(url);
  const blob = await res.blob();
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
  const img = await loadImageElement(dataUrl);
  const extension = getFileExtension(originalName);

  return {
    id: `sample-${role}-${Date.now()}`,
    role,
    originalName,
    renamedName: originalName,
    dataUrl,
    width: img.naturalWidth,
    height: img.naturalHeight,
    sizeBytes: blob.size,
    extension,
    isAnimated: extension === 'gif' || blob.type === 'image/gif',
  };
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}
