// @ts-nocheck
import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  ActionRowBuilder,
  AttachmentBuilder,
  ButtonBuilder,
  ButtonStyle,
  Client,
  ContainerBuilder,
  GatewayIntentBits,
  MediaGalleryBuilder,
  MediaGalleryItemBuilder,
  MessageFlags,
  REST,
  Routes,
  SlashCommandBuilder,
  TextDisplayBuilder,
} from 'discord.js';
import pngjsPkg from 'pngjs';
import jpeg from 'jpeg-js';
import gifencPkg from 'gifenc';
import omggifPkg from 'omggif';

const { PNG } = pngjsPkg;
const { GIFEncoder, applyPalette, quantize } = gifencPkg;
const { GifReader } = omggifPkg;

const config = JSON.parse(fs.readFileSync('./config.json', 'utf8'));
const DATA_DIR = path.resolve('./data');
const UPLOADS_DIR = path.join(DATA_DIR, 'uploads');
const POSTS_DB_PATH = path.join(DATA_DIR, 'posts.json');

fs.mkdirSync(UPLOADS_DIR, { recursive: true });
if (!fs.existsSync(POSTS_DB_PATH)) {
  fs.writeFileSync(POSTS_DB_PATH, JSON.stringify({}, null, 2));
}

function readPostsDb() {
  try {
    return JSON.parse(fs.readFileSync(POSTS_DB_PATH, 'utf8'));
  } catch {
    return {};
  }
}

function savePostRecord(postId, files) {
  const db = readPostsDb();
  db[postId] = { createdAt: Date.now(), files };
  fs.writeFileSync(POSTS_DB_PATH, JSON.stringify(db, null, 2));
}

function getExtension(filename, contentType = '') {
  if (contentType.includes('gif')) return 'gif';
  const dot = filename.lastIndexOf('.');
  if (dot !== -1) {
    const ext = filename.slice(dot + 1).toLowerCase();
    if (['png', 'jpg', 'jpeg', 'webp', 'gif'].includes(ext)) {
      return ext === 'jpeg' ? 'jpg' : ext;
    }
  }
  if (contentType.includes('jpeg')) return 'jpg';
  if (contentType.includes('webp')) return 'webp';
  return 'png';
}

function isGifBuffer(buffer, ext) {
  if (ext === 'gif') return true;
  if (!buffer || buffer.length < 6) return false;
  const header = buffer.subarray(0, 6).toString('ascii');
  return header === 'GIF87a' || header === 'GIF89a';
}

function isPngBuffer(buf) {
  return (
    buf &&
    buf.length >= 8 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47
  );
}

function isJpegBuffer(buf) {
  return buf && buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8;
}

async function fetchBuffer(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`تعذر تحميل الصورة: ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

function buildDiscordPngProxyUrl(url) {
  if (!url) return null;
  try {
    const u = new URL(url);
    if (u.hostname === 'cdn.discordapp.com') {
      u.hostname = 'media.discordapp.net';
    }
    u.searchParams.set('format', 'png');
    return u.toString();
  } catch {
    return null;
  }
}

/**
 * فك تشفير أي صورة (PNG / JPEG / GIF / WebP عبر تحويل ديسكورد الفوري إلى PNG)
 * إلى مصفوفة RGBA خفيفة بدون أي مكتبات أصلية ثقيلة.
 */
async function decodeImageBuffer(buffer, proxyUrl = null) {
  if (isPngBuffer(buffer)) {
    const decoded = PNG.sync.read(buffer);
    return { width: decoded.width, height: decoded.height, data: new Uint8Array(decoded.data) };
  }

  if (isJpegBuffer(buffer)) {
    const decoded = jpeg.decode(buffer, {
      useTArray: true,
      formatAsRGBA: true,
      maxMemoryUsageInMB: 128,
      maxResolutionInMP: 40,
    });
    return { width: decoded.width, height: decoded.height, data: new Uint8Array(decoded.data) };
  }

  if (isGifBuffer(buffer, '')) {
    const reader = new GifReader(new Uint8Array(buffer));
    const data = new Uint8Array(reader.width * reader.height * 4);
    reader.decodeAndBlitFrameRGBA(0, data);
    return { width: reader.width, height: reader.height, data };
  }

  // صور WebP أو الصيغ الأخرى: جلبها بصيغة PNG مباشرة من خادم ديسكورد
  const pngProxy = buildDiscordPngProxyUrl(proxyUrl);
  if (pngProxy) {
    const pngBuf = await fetchBuffer(pngProxy);
    if (isPngBuffer(pngBuf)) {
      const decoded = PNG.sync.read(pngBuf);
      return { width: decoded.width, height: decoded.height, data: new Uint8Array(decoded.data) };
    }
  }

  throw new Error('صيغة الصورة غير مدعومة، يُرجى رفع PNG أو JPG أو GIF.');
}

function encodePngBuffer(img) {
  return PNG.sync.write(
    {
      width: img.width,
      height: img.height,
      data: Buffer.from(img.data.buffer, img.data.byteOffset, img.data.byteLength),
    },
    { colorType: 6, filterType: 4 }
  );
}

function encodeJpegBuffer(img, quality = 96) {
  const encoded = jpeg.encode(
    {
      width: img.width,
      height: img.height,
      data: img.data,
    },
    quality
  );
  return Buffer.from(encoded.data);
}

function resizeImageBilinear(src, outW, outH) {
  if (src.width === outW && src.height === outH) {
    return { width: outW, height: outH, data: new Uint8Array(src.data) };
  }

  const out = new Uint8Array(outW * outH * 4);
  const sw = src.width;
  const sh = src.height;
  const sData = src.data;
  const xRatio = sw / outW;
  const yRatio = sh / outH;

  for (let y = 0; y < outH; y++) {
    const fy = (y + 0.5) * yRatio - 0.5;
    const y0 = Math.max(0, Math.min(sh - 1, Math.floor(fy)));
    const y1 = Math.min(sh - 1, y0 + 1);
    const wy = Math.max(0, fy - y0);
    const wy0 = 1 - wy;
    const row0 = y0 * sw;
    const row1 = y1 * sw;
    const dstRow = y * outW;

    for (let x = 0; x < outW; x++) {
      const fx = (x + 0.5) * xRatio - 0.5;
      const x0 = Math.max(0, Math.min(sw - 1, Math.floor(fx)));
      const x1 = Math.min(sw - 1, x0 + 1);
      const wx = Math.max(0, fx - x0);
      const wx0 = 1 - wx;

      const w00 = wx0 * wy0;
      const w10 = wx * wy0;
      const w01 = wx0 * wy;
      const w11 = wx * wy;

      const i00 = (row0 + x0) << 2;
      const i10 = (row0 + x1) << 2;
      const i01 = (row1 + x0) << 2;
      const i11 = (row1 + x1) << 2;
      const di = (dstRow + x) << 2;

      out[di] = Math.round(sData[i00] * w00 + sData[i10] * w10 + sData[i01] * w01 + sData[i11] * w11);
      out[di + 1] = Math.round(
        sData[i00 + 1] * w00 + sData[i10 + 1] * w10 + sData[i01 + 1] * w01 + sData[i11 + 1] * w11
      );
      out[di + 2] = Math.round(
        sData[i00 + 2] * w00 + sData[i10 + 2] * w10 + sData[i01 + 2] * w01 + sData[i11 + 2] * w11
      );
      out[di + 3] = Math.round(
        sData[i00 + 3] * w00 + sData[i10 + 3] * w10 + sData[i01 + 3] * w01 + sData[i11 + 3] * w11
      );
    }
  }

  return { width: outW, height: outH, data: out };
}

function parseHexColor(hex) {
  const clean = (hex || '#000000').replace('#', '');
  const n = Number.parseInt(clean.length === 3 ? clean.replace(/(.)/g, '$1$1') : clean, 16) || 0;
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function slotCoverage(px, py, sx, sy, sw, sh, radius, shape) {
  if (shape === 'circle') {
    const cx = sx + sw / 2;
    const cy = sy + sh / 2;
    const r = Math.min(sw, sh) / 2;
    const dx = px + 0.5 - cx;
    const dy = py + 0.5 - cy;
    const dist = Math.sqrt(dx * dx + dy * dy);
    if (dist <= r - 0.5) return 1;
    if (dist >= r + 0.5) return 0;
    return r + 0.5 - dist;
  }

  if (radius <= 0) return 1;

  const r = Math.min(radius, sw / 2, sh / 2);
  const lx = px + 0.5 - sx;
  const ly = py + 0.5 - sy;

  let cx = null;
  let cy = null;
  if (lx < r && ly < r) {
    cx = r;
    cy = r;
  } else if (lx > sw - r && ly < r) {
    cx = sw - r;
    cy = r;
  } else if (lx < r && ly > sh - r) {
    cx = r;
    cy = sh - r;
  } else if (lx > sw - r && ly > sh - r) {
    cx = sw - r;
    cy = sh - r;
  }

  if (cx === null) return 1;
  const dist = Math.sqrt((lx - cx) * (lx - cx) + (ly - cy) * (ly - cy));
  if (dist <= r - 0.5) return 1;
  if (dist >= r + 0.5) return 0;
  return r + 0.5 - dist;
}

function drawSlotBackdrop(dst, outW, outH, slot, bgHex, scale = 1) {
  const [br, bg, bb] = parseHexColor(bgHex);
  const sx = slot.x * scale;
  const sy = slot.y * scale;
  const sw = slot.width * scale;
  const sh = slot.height * scale;
  const rad = (slot.radius || 0) * scale;

  const xStart = Math.max(0, Math.floor(sx));
  const yStart = Math.max(0, Math.floor(sy));
  const xEnd = Math.min(outW, Math.ceil(sx + sw));
  const yEnd = Math.min(outH, Math.ceil(sy + sh));

  for (let y = yStart; y < yEnd; y++) {
    const row = y * outW;
    for (let x = xStart; x < xEnd; x++) {
      const cov = slotCoverage(x, y, sx, sy, sw, sh, rad, slot.shape);
      if (cov <= 0) continue;
      const di = (row + x) << 2;
      if (cov >= 1) {
        dst[di] = br;
        dst[di + 1] = bg;
        dst[di + 2] = bb;
        dst[di + 3] = 255;
      } else {
        const inv = 1 - cov;
        dst[di] = Math.round(br * cov + dst[di] * inv);
        dst[di + 1] = Math.round(bg * cov + dst[di + 1] * inv);
        dst[di + 2] = Math.round(bb * cov + dst[di + 2] * inv);
        dst[di + 3] = 255;
      }
    }
  }
}

function drawSlotImage(dst, outW, outH, img, slot, scale = 1) {
  const sx = slot.x * scale;
  const sy = slot.y * scale;
  const sw = slot.width * scale;
  const sh = slot.height * scale;
  const rad = (slot.radius || 0) * scale;

  const imgRatio = img.width / img.height;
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

  const xStart = Math.max(0, Math.floor(sx));
  const yStart = Math.max(0, Math.floor(sy));
  const xEnd = Math.min(outW, Math.ceil(sx + sw));
  const yEnd = Math.min(outH, Math.ceil(sy + sh));

  const iw = img.width;
  const ih = img.height;
  const sData = img.data;
  const scaleX = iw / drawW;
  const scaleY = ih / drawH;

  for (let y = yStart; y < yEnd; y++) {
    const fy = (y + 0.5 - offsetY) * scaleY - 0.5;
    const y0 = Math.max(0, Math.min(ih - 1, Math.floor(fy)));
    const y1 = Math.min(ih - 1, y0 + 1);
    const wy = Math.max(0, fy - y0);
    const wy0 = 1 - wy;
    const sRow0 = y0 * iw;
    const sRow1 = y1 * iw;
    const dRow = y * outW;

    for (let x = xStart; x < xEnd; x++) {
      const cov = slotCoverage(x, y, sx, sy, sw, sh, rad, slot.shape);
      if (cov <= 0) continue;

      const fx = (x + 0.5 - offsetX) * scaleX - 0.5;
      const x0 = Math.max(0, Math.min(iw - 1, Math.floor(fx)));
      const x1 = Math.min(iw - 1, x0 + 1);
      const wx = Math.max(0, fx - x0);
      const wx0 = 1 - wx;

      const w00 = wx0 * wy0;
      const w10 = wx * wy0;
      const w01 = wx0 * wy;
      const w11 = wx * wy;

      const i00 = (sRow0 + x0) << 2;
      const i10 = (sRow0 + x1) << 2;
      const i01 = (sRow1 + x0) << 2;
      const i11 = (sRow1 + x1) << 2;

      const r = sData[i00] * w00 + sData[i10] * w10 + sData[i01] * w01 + sData[i11] * w11;
      const g = sData[i00 + 1] * w00 + sData[i10 + 1] * w10 + sData[i01 + 1] * w01 + sData[i11 + 1] * w11;
      const b = sData[i00 + 2] * w00 + sData[i10 + 2] * w10 + sData[i01 + 2] * w01 + sData[i11 + 2] * w11;
      const a = (sData[i00 + 3] * w00 + sData[i10 + 3] * w10 + sData[i01 + 3] * w01 + sData[i11 + 3] * w11) / 255;

      const alpha = a * cov;
      if (alpha <= 0) continue;

      const di = (dRow + x) << 2;
      if (alpha >= 0.999) {
        dst[di] = Math.round(r);
        dst[di + 1] = Math.round(g);
        dst[di + 2] = Math.round(b);
        dst[di + 3] = 255;
      } else {
        const inv = 1 - alpha;
        dst[di] = Math.round(r * alpha + dst[di] * inv);
        dst[di + 1] = Math.round(g * alpha + dst[di + 1] * inv);
        dst[di + 2] = Math.round(b * alpha + dst[di + 2] * inv);
        dst[di + 3] = 255;
      }
    }
  }
}

function blendOverlayOver(dst, overlay) {
  const len = dst.length;
  const oData = overlay.data;
  for (let i = 0; i < len; i += 4) {
    const oa = oData[i + 3];
    if (oa === 0) continue;
    if (oa === 255) {
      dst[i] = oData[i];
      dst[i + 1] = oData[i + 1];
      dst[i + 2] = oData[i + 2];
      dst[i + 3] = 255;
    } else {
      const a = oa / 255;
      const inv = 1 - a;
      dst[i] = Math.round(oData[i] * a + dst[i] * inv);
      dst[i + 1] = Math.round(oData[i + 1] * a + dst[i + 1] * inv);
      dst[i + 2] = Math.round(oData[i + 2] * a + dst[i + 2] * inv);
      dst[i + 3] = 255;
    }
  }
}

function compositeSingleFrame(outW, outH, scaledTpl, bannerImg, avatarImg, scale) {
  const dst = new Uint8Array(outW * outH * 4);
  for (let i = 3; i < dst.length; i += 4) dst[i] = 255;

  if (config.template.layerOrder === 'below') {
    drawSlotBackdrop(dst, outW, outH, config.template.bannerSlot, '#16181D', scale);
    if (bannerImg) drawSlotImage(dst, outW, outH, bannerImg, config.template.bannerSlot, scale);
    drawSlotBackdrop(dst, outW, outH, config.template.avatarSlot, '#111214', scale);
    if (avatarImg) drawSlotImage(dst, outW, outH, avatarImg, config.template.avatarSlot, scale);
    blendOverlayOver(dst, scaledTpl);
  } else {
    dst.set(scaledTpl.data);
    if (bannerImg) drawSlotImage(dst, outW, outH, bannerImg, config.template.bannerSlot, scale);
    if (avatarImg) drawSlotImage(dst, outW, outH, avatarImg, config.template.avatarSlot, scale);
  }

  return { width: outW, height: outH, data: dst };
}

function decodeGifFrames(buffer, maxFrames = 55) {
  const reader = new GifReader(new Uint8Array(buffer));
  const w = reader.width;
  const h = reader.height;
  const totalPixels = w * h * 4;

  const accum = new Uint8Array(totalPixels);
  const frameBuf = new Uint8Array(totalPixels);
  const totalFrames = reader.numFrames();
  const step = totalFrames > maxFrames ? Math.ceil(totalFrames / maxFrames) : 1;
  const frames = [];
  let totalDurationMs = 0;
  let prevBackup = null;

  for (let i = 0; i < totalFrames; i++) {
    const info = reader.frameInfo(i);
    const delayMs = Math.max(20, (info.delay || 8) * 10);

    if (info.disposal === 3) {
      prevBackup = new Uint8Array(accum);
    }

    frameBuf.fill(0);
    reader.decodeAndBlitFrameRGBA(i, frameBuf);

    for (let p = 0; p < totalPixels; p += 4) {
      if (frameBuf[p + 3] > 0) {
        accum[p] = frameBuf[p];
        accum[p + 1] = frameBuf[p + 1];
        accum[p + 2] = frameBuf[p + 2];
        accum[p + 3] = frameBuf[p + 3];
      }
    }

    if (i % step === 0) {
      const effectiveDelay = delayMs * step;
      frames.push({
        img: { width: w, height: h, data: new Uint8Array(accum) },
        delayMs: effectiveDelay,
      });
      totalDurationMs += effectiveDelay;
    }

    if (info.disposal === 2) {
      for (let fy = info.y; fy < info.y + info.height; fy++) {
        const rowOff = fy * w;
        for (let fx = info.x; fx < info.x + info.width; fx++) {
          const idx = (rowOff + fx) << 2;
          accum[idx] = 0;
          accum[idx + 1] = 0;
          accum[idx + 2] = 0;
          accum[idx + 3] = 0;
        }
      }
    } else if (info.disposal === 3 && prevBackup) {
      accum.set(prevBackup);
    }
  }

  return { frames, totalDurationMs: Math.max(100, totalDurationMs) };
}

function pickFrameAt(decoded, elapsedMs) {
  const mod = elapsedMs % decoded.totalDurationMs;
  let acc = 0;
  for (const f of decoded.frames) {
    acc += f.delayMs;
    if (mod < acc) return f.img;
  }
  return decoded.frames[decoded.frames.length - 1].img;
}

/**
 * ترقية تلقائية لأي صورة ثابتة إلى أعلى جودة Super HD
 * بمحرك RGBA خفيف بدون أي مكتبات أصلية ثقيلة ودون تقليل دقة الصور العالية أصلاً.
 */
async function enhanceToSuperHD(buffer, role, proxyUrl = null) {
  const decoded = await decodeImageBuffer(buffer, proxyUrl);
  const srcW = decoded.width || 1024;
  const srcH = decoded.height || 1024;

  const targetMinLong = role === 'banner' ? 1920 : 1024;
  const currentLong = Math.max(srcW, srcH);

  let scale = 1;
  if (currentLong < targetMinLong) {
    scale = Math.min(2, targetMinLong / Math.max(1, currentLong));
  }

  const outW = Math.max(1, Math.round(srcW * scale));
  const outH = Math.max(1, Math.round(srcH * scale));

  const resized = scale > 1 ? resizeImageBilinear(decoded, outW, outH) : decoded;
  const src = new Uint8Array(resized.data);
  const dst = resized.data;
  const amount = 0.34;
  const contrast = 1.035;

  for (let y = 1; y < outH - 1; y++) {
    const row = y * outW;
    for (let x = 1; x < outW - 1; x++) {
      const i = (row + x) << 2;
      const top = i - (outW << 2);
      const bot = i + (outW << 2);
      const lft = i - 4;
      const rgt = i + 4;

      for (let c = 0; c < 3; c++) {
        const blur =
          (src[i + c] * 4 + src[top + c] + src[bot + c] + src[lft + c] + src[rgt + c]) * 0.125;
        let v = src[i + c] + (src[i + c] - blur) * amount;
        v = (v - 128) * contrast + 128;
        dst[i + c] = v < 0 ? 0 : v > 255 ? 255 : Math.round(v);
      }
    }
  }

  const pngBuffer = encodePngBuffer(resized);
  if (pngBuffer.length <= 9_500_000) {
    return { buffer: pngBuffer, ext: 'png', img: resized };
  }

  const jpgBuffer = encodeJpegBuffer(resized, 96);
  return { buffer: jpgBuffer, ext: 'jpg', img: resized };
}

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32Buffer(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc = CRC32_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/**
 * إنشاء ملف ZIP قياسي يدعم الأسماء العربية UTF-8 بدون فقدان جودة (STORE)
 * وبدون أي مكتبة إضافية لضمان حجم خفيف على الاستضافة.
 */
function createUtf8ZipBuffer(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, 'utf8');
    const dataBuf = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(entry.data);
    const crc = crc32Buffer(dataBuf);
    const size = dataBuf.length;

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(0, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(size, 18);
    local.writeUInt32LE(size, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    localParts.push(local, nameBuf, dataBuf);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(0, 10);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(size, 20);
    central.writeUInt32LE(size, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt32LE(offset, 42);
    centralParts.push(central, nameBuf);

    offset += 30 + nameBuf.length + size;
  }

  const centralDir = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDir.length, 12);
  eocd.writeUInt32LE(offset, 16);

  return Buffer.concat([...localParts, centralDir, eocd]);
}

function extractUtf8ZipBuffer(buf) {
  const entries = [];
  let offset = 0;
  while (offset + 30 <= buf.length && buf.readUInt32LE(offset) === 0x04034b50) {
    const compressedSize = buf.readUInt32LE(offset + 18);
    const uncompressedSize = buf.readUInt32LE(offset + 22);
    const nameLen = buf.readUInt16LE(offset + 26);
    const extraLen = buf.readUInt16LE(offset + 28);
    const nameStart = offset + 30;
    const dataStart = nameStart + nameLen + extraLen;
    if (dataStart + compressedSize > buf.length) break;
    const name = buf.subarray(nameStart, nameStart + nameLen).toString('utf8');
    const data = Buffer.from(buf.subarray(dataStart, dataStart + uncompressedSize));
    entries.push({ name, data });
    offset = dataStart + compressedSize;
  }
  return entries;
}

function encodePermanentToken(url) {
  if (!url) return '';
  if (url.startsWith('https://files.catbox.moe/')) {
    return `c:${url.slice('https://files.catbox.moe/'.length)}`;
  }
  if (url.startsWith('https://pomf2.lain.la/f/')) {
    return `p:${url.slice('https://pomf2.lain.la/f/'.length)}`;
  }
  return '';
}

function decodePermanentToken(token) {
  if (!token) return null;
  if (token.startsWith('c:')) return `https://files.catbox.moe/${token.slice(2)}`;
  if (token.startsWith('p:')) return `https://pomf2.lain.la/f/${token.slice(2)}`;
  return null;
}

/**
 * رفع الملف بجودته الأصلية (Lossless) على استضافة روابط دائمة
 * حتى يعمل زر التحميل دائماً حتى لو أُعيد تشغيل البوت أو كان البوت طافياً تماماً.
 */
async function uploadPermanentFile(buffer, filename, mimeType) {
  try {
    const form = new FormData();
    form.append('reqtype', 'fileupload');
    form.append('fileToUpload', new Blob([buffer], { type: mimeType }), filename);
    const res = await fetch('https://catbox.moe/user/api.php', {
      method: 'POST',
      body: form,
      signal: AbortSignal.timeout(25000),
    });
    if (res.ok) {
      const url = (await res.text()).trim();
      if (url.startsWith('https://')) return url;
    }
  } catch (err) {
    console.warn('تعذر الرفع على catbox، جاري التجربة على البديل:', err.message);
  }

  try {
    const form = new FormData();
    form.append('files[]', new Blob([buffer], { type: mimeType }), filename);
    const res = await fetch('https://pomf2.lain.la/upload.php', {
      method: 'POST',
      body: form,
      signal: AbortSignal.timeout(25000),
    });
    if (res.ok) {
      const json = await res.json();
      const url = json?.files?.[0]?.url;
      if (typeof url === 'string' && url.startsWith('https://')) return url;
    }
  } catch (err) {
    console.warn('تعذر الرفع على البديل:', err.message);
  }

  return null;
}

let cachedTemplateImg = null;
async function getTemplateImage() {
  if (cachedTemplateImg) return cachedTemplateImg;
  const tplBuf = fs.readFileSync(path.resolve(config.template.path));
  cachedTemplateImg = await decodeImageBuffer(tplBuf);
  return cachedTemplateImg;
}

async function buildEmbedPayload({ bannerAtt, avatarAtt, executorId }) {
  const postId = crypto.randomBytes(6).toString('hex');
  const postFolder = path.join(UPLOADS_DIR, postId);
  fs.mkdirSync(postFolder, { recursive: true });

  const savedFiles = [];
  const rawEntries = [];
  let bannerData = null;
  let avatarData = null;

  if (bannerAtt) {
    const rawBuffer = await fetchBuffer(bannerAtt.url);
    const rawExt = getExtension(bannerAtt.name, bannerAtt.contentType || '');
    const animated = isGifBuffer(rawBuffer, rawExt);
    const result = animated
      ? { buffer: rawBuffer, ext: 'gif', img: null }
      : await enhanceToSuperHD(rawBuffer, 'banner', bannerAtt.proxyURL || bannerAtt.url);
    const renamedName = `${config.naming.bannerPrefix}.${result.ext}`;
    const localFile = path.join(postFolder, `banner.${result.ext}`);
    fs.writeFileSync(localFile, result.buffer);
    savedFiles.push({ role: 'banner', renamedName, localFile });
    rawEntries.push({ name: renamedName, data: result.buffer, ext: result.ext });
    bannerData = { buffer: result.buffer, animated, img: result.img };
  }

  if (avatarAtt) {
    const rawBuffer = await fetchBuffer(avatarAtt.url);
    const rawExt = getExtension(avatarAtt.name, avatarAtt.contentType || '');
    const animated = isGifBuffer(rawBuffer, rawExt);
    const result = animated
      ? { buffer: rawBuffer, ext: 'gif', img: null }
      : await enhanceToSuperHD(rawBuffer, 'avatar', avatarAtt.proxyURL || avatarAtt.url);
    const renamedName = `${config.naming.avatarPrefix}.${result.ext}`;
    const localFile = path.join(postFolder, `avatar.${result.ext}`);
    fs.writeFileSync(localFile, result.buffer);
    savedFiles.push({ role: 'avatar', renamedName, localFile });
    rawEntries.push({ name: renamedName, data: result.buffer, ext: result.ext });
    avatarData = { buffer: result.buffer, animated, img: result.img };
  }

  savePostRecord(postId, savedFiles);

  let permanentZipUrl = null;
  if (rawEntries.length > 0) {
    const zipBuffer = createUtf8ZipBuffer(rawEntries);
    permanentZipUrl = await uploadPermanentFile(zipBuffer, 'barq-pack.zip', 'application/zip');
  }

  const tplImg = await getTemplateImage();
  const hasAnimatedGif = Boolean(bannerData?.animated || avatarData?.animated);

  let previewBuffer;
  let previewFilename;

  if (hasAnimatedGif) {
    const maxW = config.gif?.maxWidth || 624;
    const maxFrames = config.gif?.maxFrames || 55;
    const scale = config.template.width > maxW ? maxW / config.template.width : 1;
    const outW = Math.round(config.template.width * scale);
    const outH = Math.round(config.template.height * scale);
    const scaledTpl = resizeImageBilinear(tplImg, outW, outH);

    const bannerGif = bannerData?.animated ? decodeGifFrames(bannerData.buffer, maxFrames) : null;
    const avatarGif = avatarData?.animated ? decodeGifFrames(avatarData.buffer, maxFrames) : null;
    const bannerStatic = bannerData && !bannerData.animated ? bannerData.img : null;
    const avatarStatic = avatarData && !avatarData.animated ? avatarData.img : null;

    const driver = bannerGif || avatarGif;
    const gif = GIFEncoder();

    let elapsed = 0;
    for (const frame of driver.frames) {
      const bDraw = bannerGif ? pickFrameAt(bannerGif, elapsed) : bannerStatic;
      const aDraw = avatarGif ? pickFrameAt(avatarGif, elapsed) : avatarStatic;
      const composited = compositeSingleFrame(outW, outH, scaledTpl, bDraw, aDraw, scale);

      const palette = quantize(composited.data, 256);
      const index = applyPalette(composited.data, palette);
      gif.writeFrame(index, outW, outH, { palette, delay: frame.delayMs, repeat: 0 });
      elapsed += frame.delayMs;
    }

    gif.finish();
    previewBuffer = Buffer.from(gif.bytes());
    previewFilename = 'barq-preview.gif';
  } else {
    const outW = config.template.width;
    const outH = config.template.height;
    const scaledTpl =
      tplImg.width === outW && tplImg.height === outH
        ? tplImg
        : resizeImageBilinear(tplImg, outW, outH);

    const composited = compositeSingleFrame(
      outW,
      outH,
      scaledTpl,
      bannerData?.img || null,
      avatarData?.img || null,
      1
    );

    previewBuffer = encodePngBuffer(composited);
    previewFilename = 'barq-preview.png';
  }

  const previewAttachment = new AttachmentBuilder(previewBuffer, {
    name: previewFilename,
  });

  const hexColor = (config.embed.color || '#2B2D31').replace('#', '');
  const accentInt = Number.parseInt(hexColor, 16) || 0x2b2d31;

  const container = new ContainerBuilder().setAccentColor(accentInt);

  if (config.embed.title) {
    container.addTextDisplayComponents(
      new TextDisplayBuilder().setContent(`### ${config.embed.title}`)
    );
  }

  container.addMediaGalleryComponents(
    new MediaGalleryBuilder().addItems(
      new MediaGalleryItemBuilder().setURL(`attachment://${previewFilename}`)
    )
  );

  const subtextLine = config.embed.footer
    ? `-# <@${executorId}> · ${config.embed.footer}`
    : `-# <@${executorId}>`;

  container.addTextDisplayComponents(
    new TextDisplayBuilder().setContent(subtextLine)
  );

  const downloadEmoji = config.button?.downloadEmoji || '💾';
  const previewLabel = config.button?.previewLabel || 'معاينة';

  // زر 1: رمز فقط (💾) للتحميل المباشر على الجهاز — يعمل دائماً حتى لو البوت طافي
  const downloadButton = permanentZipUrl
    ? new ButtonBuilder()
        .setEmoji(downloadEmoji)
        .setStyle(ButtonStyle.Link)
        .setURL(permanentZipUrl)
    : new ButtonBuilder()
        .setCustomId(`barq_dl:${postId}`)
        .setEmoji(downloadEmoji)
        .setStyle(ButtonStyle.Secondary);

  // زر 2: «معاينة» لإظهار الرسالة الزرقاء الخاصة داخل ديسكورد (يستمر بالعمل حتى بعد ريستارت البوت)
  const packToken = encodePermanentToken(permanentZipUrl);
  const candidatePreviewId = packToken ? `barq_pv:${postId}|${packToken}` : `barq_pv:${postId}`;
  const previewCustomId = candidatePreviewId.length <= 100 ? candidatePreviewId : `barq_pv:${postId}`;

  const previewButton = new ButtonBuilder()
    .setCustomId(previewCustomId)
    .setLabel(previewLabel)
    .setStyle(ButtonStyle.Secondary);

  const row = new ActionRowBuilder().addComponents(downloadButton, previewButton);

  return {
    flags: MessageFlags.IsComponentsV2,
    components: [container, row],
    files: [previewAttachment],
    allowedMentions: { parse: [] },
  };
}

const client = new Client({
  intents: [GatewayIntentBits.Guilds],
});

function buildSlashCommandJson() {
  return new SlashCommandBuilder()
    .setName(config.slashCommand)
    .setDescription('تعبئة قالب برق بالافاتار أو البنر وإرساله كإمبد مع زر تحميل ومعاينة (يدعم GIF)')
    .addAttachmentOption((opt) =>
      opt
        .setName('الصورة')
        .setDescription('صورة الافاتار (تُسمى تلقائياً افاتار برق — تدعم GIF)')
        .setRequired(false)
    )
    .addAttachmentOption((opt) =>
      opt
        .setName('البنر')
        .setDescription('صورة البنر العرضية (تُسمى تلقائياً بنر برق — تدعم GIF)')
        .setRequired(false)
    )
    .toJSON();
}

async function syncSlashCommands() {
  const clientId = client.application?.id || client.user.id;
  const rest = new REST({ version: '10' }).setToken(BOT_TOKEN);
  const cmdBody = [buildSlashCommandJson()];

  // مسح الأوامر العالمية القديمة (مثل /برق) لتجنب التكرار أو الأوامر المعلّقة
  await rest.put(Routes.applicationCommands(clientId), { body: [] }).catch(() => {});

  // تسجيل الأمر /avt فوراً في كل سيرفر موجود فيه البوت (يظهر خلال ثانية بدون انتظار كاش ديسكورد)
  const guildIds = new Set(client.guilds.cache.keys());
  if (process.env.GUILD_ID) guildIds.add(process.env.GUILD_ID.trim());

  if (guildIds.size > 0) {
    for (const guildId of guildIds) {
      await rest.put(Routes.applicationGuildCommands(clientId, guildId), { body: cmdBody });
    }
    console.log(`تم تفعيل الأمر /${config.slashCommand} فوراً في ${guildIds.size} سيرفر.`);
  } else {
    await rest.put(Routes.applicationCommands(clientId), { body: cmdBody });
    console.log(`تم تفعيل الأمر /${config.slashCommand} عالمياً.`);
  }
}

client.once('clientReady', async () => {
  console.log(`تم تشغيل ${config.botName} بنجاح: ${client.user.tag}`);
  try {
    await syncSlashCommands();
  } catch (err) {
    console.error('تنبيه أثناء تسجيل الأمر التلقائي:', err.message);
  }
});

client.on('guildCreate', async (guild) => {
  try {
    const clientId = client.application?.id || client.user.id;
    const rest = new REST({ version: '10' }).setToken(BOT_TOKEN);
    await rest.put(Routes.applicationGuildCommands(clientId, guild.id), {
      body: [buildSlashCommandJson()],
    });
  } catch (err) {
    console.error('تنبيه أثناء تسجيل الأمر في السيرفر الجديد:', err.message);
  }
});

client.on('interactionCreate', async (interaction) => {
  try {
    if (interaction.isChatInputCommand() && interaction.commandName === config.slashCommand) {
      const avatarAtt = interaction.options.getAttachment('الصورة');
      const bannerAtt = interaction.options.getAttachment('البنر');

      if (!avatarAtt && !bannerAtt) {
        return interaction.reply({
          content: 'ارفع الصورة أو البنر أو كليهما.',
          flags: MessageFlags.Ephemeral,
        });
      }

      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      const payload = await buildEmbedPayload({
        bannerAtt,
        avatarAtt,
        executorId: interaction.user.id,
      });
      const channel = interaction.channel || (await client.channels.fetch(interaction.channelId));
      await channel.send(payload);
      await interaction.deleteReply().catch(() => {});
      return;
    }

    if (
      interaction.isButton() &&
      (interaction.customId.startsWith('barq_pv:') || interaction.customId.startsWith('barq_dl:'))
    ) {
      const payloadPart = interaction.customId.slice(interaction.customId.indexOf(':') + 1);
      const [postId, packToken] = payloadPart.split('|');

      const db = readPostsDb();
      const record = db[postId];
      const localAttachments =
        record && Array.isArray(record.files)
          ? record.files
              .filter((f) => fs.existsSync(f.localFile))
              .map((f) => new AttachmentBuilder(f.localFile, { name: f.renamedName }))
          : [];

      if (localAttachments.length > 0) {
        await interaction.reply({
          files: localAttachments,
          flags: MessageFlags.Ephemeral,
        });
        return;
      }

      const fallbackZipUrl = decodePermanentToken(packToken);
      if (fallbackZipUrl) {
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });
        const zipBuf = await fetchBuffer(fallbackZipUrl);
        const extracted = extractUtf8ZipBuffer(zipBuf);
        if (extracted.length > 0) {
          const restoredAttachments = extracted.map(
            (entry) => new AttachmentBuilder(entry.data, { name: entry.name })
          );
          await interaction.editReply({ files: restoredAttachments });
          return;
        }
        await interaction.editReply({ content: 'الملفات غير متوفرة.' });
        return;
      }

      await interaction.reply({
        content: 'الملفات غير متوفرة.',
        flags: MessageFlags.Ephemeral,
      });
    }
  } catch (err) {
    console.error('خطأ في البوت:', err);
    if (interaction.isRepliable()) {
      if (interaction.deferred && !interaction.replied) {
        await interaction
          .editReply({ content: `حدث خطأ أثناء المعالجة: ${err.message}` })
          .catch(() => {});
      } else if (!interaction.replied) {
        await interaction
          .reply({ content: 'حدث خطأ أثناء المعالجة.', flags: MessageFlags.Ephemeral })
          .catch(() => {});
      }
    }
  }
});

const BOT_TOKEN = (
  process.env.DISCORD_TOKEN ||
  process.env.TOKEN ||
  process.env.BOT_TOKEN ||
  process.env.DISCORD_BOT_TOKEN ||
  ''
)
  .trim()
  .replace(/^["']|["']$/g, '');

if (!BOT_TOKEN) {
  console.error('لم يتم العثور على التوكن في المتغيرات البيئية. أضف DISCORD_TOKEN في إعدادات الاستضافة.');
  process.exit(1);
}

client.login(BOT_TOKEN);
