import JSZip from 'jszip';
import type { BotSettings, TemplateConfig } from '../types/bot';
import { triggerBlobDownload } from './downloadHelpers';

export interface GeneratedBotFile {
  path: string;
  language: 'javascript' | 'json' | 'markdown' | 'env';
  label: string;
  content: string;
}

function sanitizeSlashName(raw: string): string {
  const trimmed = raw.trim().toLowerCase().replace(/\s+/g, '-');
  const cleaned = trimmed.replace(/[^\p{L}\p{N}_-]/gu, '');
  return cleaned.slice(0, 32) || 'avt';
}

export function generateBotFiles(
  settings: BotSettings,
  template: TemplateConfig
): GeneratedBotFile[] {
  const slashName = sanitizeSlashName(settings.commandName);

  const configObject = {
    botName: settings.botName,
    slashCommand: slashName,
    embed: {
      title: settings.embedTitle,
      footer: settings.embedFooter,
      color: settings.embedColor,
    },
    button: {
      downloadEmoji: settings.downloadEmoji || '💾',
      previewLabel: settings.buttonLabel || 'معاينة',
    },
    naming: {
      bannerPrefix: settings.bannerFilePrefix || 'بنر برق',
      avatarPrefix: settings.avatarFilePrefix || 'افاتار برق',
    },
    gif: {
      maxWidth: 624,
      maxFrames: 55,
    },
    template: {
      path: './assets/template.png',
      width: template.width,
      height: template.height,
      layerOrder: template.layerOrder,
      bannerSlot: template.bannerSlot,
      avatarSlot: template.avatarSlot,
    },
  };

  const configJson = JSON.stringify(configObject, null, 2);

  const packageJson = JSON.stringify(
    {
      name: 'barq-discord-profile-bot',
      version: '2.0.0',
      description:
        'بوت ديسكورد بأمر واحد (الصورة / البنر) مع تعبئة قالب برق تلقائياً ودعم GIF المتحركة داخل الإمبد وزر تحميل واحد',
      type: 'module',
      main: 'index.js',
      scripts: {
        deploy: 'node deploy-commands.js',
        start: 'node index.js',
      },
      dependencies: {
        '@napi-rs/canvas': '^0.1.70',
        'discord.js': '^14.19.3',
        dotenv: '^16.4.7',
        gifenc: '^1.0.3',
        omggif: '^1.0.10',
      },
    },
    null,
    2
  );

  const envExample = `# توكن البوت من Discord Developer Portal
DISCORD_TOKEN=ضع_توكن_البوت_هنا

# معرف التطبيق (Application ID / Client ID)
CLIENT_ID=ضع_معرف_التطبيق_هنا

# (اختياري) معرف السيرفر لتسجيل الأمر فوراً داخل سيرفرك
GUILD_ID=
`;

  const deployCommandsJs = `import 'dotenv/config';
import fs from 'node:fs';
import { REST, Routes, SlashCommandBuilder } from 'discord.js';

const config = JSON.parse(fs.readFileSync('./config.json', 'utf8'));

// أمر واحد فقط بداخله خياران: الصورة و البنر (يدعم الصور الثابتة و GIF المتحركة)
const command = new SlashCommandBuilder()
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
  );

const BOT_TOKEN = (
  process.env.DISCORD_TOKEN ||
  process.env.TOKEN ||
  process.env.BOT_TOKEN ||
  process.env.DISCORD_BOT_TOKEN ||
  ''
)
  .trim()
  .replace(/^["']|["']$/g, '');

const rest = new REST({ version: '10' }).setToken(BOT_TOKEN);

async function deploy() {
  try {
    console.log(\`جاري تسجيل الأمر /\${config.slashCommand} ...\`);
    if (process.env.GUILD_ID) {
      await rest.put(
        Routes.applicationGuildCommands(process.env.CLIENT_ID, process.env.GUILD_ID),
        { body: [command.toJSON()] }
      );
      console.log('تم تسجيل الأمر بنجاح داخل السيرفر.');
    } else {
      await rest.put(Routes.applicationCommands(process.env.CLIENT_ID), {
        body: [command.toJSON()],
      });
      console.log('تم تسجيل الأمر عالمياً بنجاح.');
    }
  } catch (error) {
    console.error('فشل تسجيل الأمر:', error);
    process.exit(1);
  }
}

deploy();
`;

  const indexJs = `import 'dotenv/config';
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
import { createCanvas, ImageData, loadImage } from '@napi-rs/canvas';
import omggifPkg from 'omggif';
import gifencPkg from 'gifenc';

const { GifReader } = omggifPkg;
const { GIFEncoder, applyPalette, quantize } = gifencPkg;

const config = JSON.parse(fs.readFileSync('./config.json', 'utf8'));

const DATA_DIR = path.resolve('./data');
const UPLOADS_DIR = path.join(DATA_DIR, 'uploads');
const DB_FILE = path.join(DATA_DIR, 'posts.json');

fs.mkdirSync(UPLOADS_DIR, { recursive: true });
if (!fs.existsSync(DB_FILE)) {
  fs.writeFileSync(DB_FILE, JSON.stringify({}, null, 2));
}

function readPostsDb() {
  try {
    return JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
  } catch {
    return {};
  }
}

function savePostRecord(postId, files) {
  const db = readPostsDb();
  db[postId] = { createdAt: new Date().toISOString(), files };
  fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 2));
}

function getExtension(filename = '', contentType = '') {
  if (contentType.includes('gif')) return 'gif';
  const clean = filename.split('?')[0];
  const ext = path.extname(clean).replace('.', '').toLowerCase();
  if (['png', 'jpg', 'jpeg', 'webp', 'gif'].includes(ext)) {
    return ext === 'jpeg' ? 'jpg' : ext;
  }
  return 'png';
}

function isGifBuffer(buffer, ext) {
  if (ext === 'gif') return true;
  if (buffer.length < 4) return false;
  return buffer.subarray(0, 4).toString('ascii') === 'GIF8';
}

function drawRoundedPath(ctx, x, y, w, h, r) {
  const radius = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function drawSlotBackdrop(ctx, slot, color, scale = 1) {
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

function drawSlotDrawable(ctx, img, slot, scale = 1) {
  const sx = slot.x * scale;
  const sy = slot.y * scale;
  const sw = slot.width * scale;
  const sh = slot.height * scale;
  const sr = slot.radius * scale;
  const sbw = (slot.borderWidth || 0) * scale;
  if (sw <= 0 || sh <= 0) return;

  ctx.save();

  if (sbw > 0) {
    ctx.beginPath();
    if (slot.shape === 'circle') {
      ctx.arc(sx + sw / 2, sy + sh / 2, Math.min(sw, sh) / 2 + sbw / 2, 0, Math.PI * 2);
    } else {
      drawRoundedPath(ctx, sx - sbw / 2, sy - sbw / 2, sw + sbw, sh + sbw, sr + sbw / 2);
    }
    ctx.fillStyle = slot.borderColor || '#000000';
    ctx.fill();
  }

  ctx.beginPath();
  if (slot.shape === 'circle') {
    ctx.arc(sx + sw / 2, sy + sh / 2, Math.min(sw, sh) / 2, 0, Math.PI * 2);
  } else {
    drawRoundedPath(ctx, sx, sy, sw, sh, sr);
  }
  ctx.clip();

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

  ctx.drawImage(img, offsetX, offsetY, drawW, drawH);
  ctx.restore();
}

function decodeGifFrames(buffer, maxFrames = 55) {
  const reader = new GifReader(new Uint8Array(buffer));
  const w = reader.width;
  const h = reader.height;

  const accumCanvas = createCanvas(w, h);
  const accumCtx = accumCanvas.getContext('2d');
  const tempCanvas = createCanvas(w, h);
  const tempCtx = tempCanvas.getContext('2d');

  const totalFrames = reader.numFrames();
  const step = totalFrames > maxFrames ? Math.ceil(totalFrames / maxFrames) : 1;
  const frames = [];
  let totalDurationMs = 0;
  let prevBackup = null;

  for (let i = 0; i < totalFrames; i++) {
    const info = reader.frameInfo(i);
    const delayMs = Math.max(20, (info.delay || 8) * 10);

    if (info.disposal === 3) {
      prevBackup = accumCtx.getImageData(0, 0, w, h);
    }

    const rgba = new Uint8ClampedArray(w * h * 4);
    reader.decodeAndBlitFrameRGBA(i, rgba);
    tempCtx.clearRect(0, 0, w, h);
    tempCtx.putImageData(new ImageData(rgba, w, h), 0, 0);
    accumCtx.drawImage(tempCanvas, 0, 0);

    if (i % step === 0) {
      const snap = createCanvas(w, h);
      snap.getContext('2d').drawImage(accumCanvas, 0, 0);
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

  return { frames, totalDurationMs: Math.max(100, totalDurationMs) };
}

function pickFrameAt(decoded, elapsedMs) {
  const mod = elapsedMs % decoded.totalDurationMs;
  let acc = 0;
  for (const f of decoded.frames) {
    acc += f.delayMs;
    if (mod < acc) return f.canvas;
  }
  return decoded.frames[decoded.frames.length - 1].canvas;
}

function compositeSingleFrame(ctx, tplImg, bannerDrawable, avatarDrawable, outW, outH, scale) {
  ctx.clearRect(0, 0, outW, outH);
  if (config.template.layerOrder === 'below') {
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, outW, outH);
    drawSlotBackdrop(ctx, config.template.bannerSlot, '#16181D', scale);
    if (bannerDrawable) drawSlotDrawable(ctx, bannerDrawable, config.template.bannerSlot, scale);
    drawSlotBackdrop(ctx, config.template.avatarSlot, '#111214', scale);
    if (avatarDrawable) drawSlotDrawable(ctx, avatarDrawable, config.template.avatarSlot, scale);
    ctx.drawImage(tplImg, 0, 0, outW, outH);
  } else {
    ctx.drawImage(tplImg, 0, 0, outW, outH);
    if (bannerDrawable) drawSlotDrawable(ctx, bannerDrawable, config.template.bannerSlot, scale);
    if (avatarDrawable) drawSlotDrawable(ctx, avatarDrawable, config.template.avatarSlot, scale);
  }
}

async function fetchBuffer(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(\`تعذر تحميل الصورة: \${res.status}\`);
  return Buffer.from(await res.arrayBuffer());
}

/**
 * ترقية تلقائية لأي صورة ثابتة إلى أعلى جودة Super HD باستخدام @napi-rs/canvas
 * دون الحاجة لمكتبة sharp الثقيلة ودون أي تقليل لدقة الصور العالية أصلاً.
 */
async function enhanceToSuperHD(buffer, role) {
  const img = await loadImage(buffer);
  const srcW = img.width || 1024;
  const srcH = img.height || 1024;

  const targetMinLong = role === 'banner' ? 1920 : 1024;
  const currentLong = Math.max(srcW, srcH);

  let scale = 1;
  if (currentLong < targetMinLong) {
    scale = Math.min(2, targetMinLong / Math.max(1, currentLong));
  }

  const outW = Math.max(1, Math.round(srcW * scale));
  const outH = Math.max(1, Math.round(srcH * scale));

  const canvas = createCanvas(outW, outH);
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, outW, outH);

  const imgData = ctx.getImageData(0, 0, outW, outH);
  const src = new Uint8ClampedArray(imgData.data);
  const dst = imgData.data;
  const amount = 0.42;
  const contrast = 1.035;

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
        const v = Math.round((sharpened - 128) * contrast + 128);
        dst[idx + c] = v < 0 ? 0 : v > 255 ? 255 : v;
      }
    }
  }
  ctx.putImageData(imgData, 0, 0);

  const pngBuffer = await canvas.encode('png');
  const MAX_DISCORD_BYTES = 9.5 * 1024 * 1024;
  if (pngBuffer.length <= MAX_DISCORD_BYTES) {
    return { buffer: pngBuffer, ext: 'png' };
  }

  const hqJpgBuffer = await canvas.encode('jpeg', 98);
  return { buffer: hqJpgBuffer, ext: 'jpg' };
}

// صانع ملف ZIP يدعم أسماء الملفات العربية (UTF-8) بدون مكتبات إضافية وبدون فقدان جودة
const ZIP_CRC_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  ZIP_CRC_TABLE[n] = c >>> 0;
}

function zipCrc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = ZIP_CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function createUtf8ZipBuffer(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const { name, data } of entries) {
    const nameBuf = Buffer.from(name, 'utf8');
    const crc = zipCrc32(data);
    const size = data.length;

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(0, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(size, 18);
    local.writeUInt32LE(size, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    localParts.push(local, nameBuf, data);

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
    return \`c:\${url.slice('https://files.catbox.moe/'.length)}\`;
  }
  if (url.startsWith('https://pomf2.lain.la/f/')) {
    return \`p:\${url.slice('https://pomf2.lain.la/f/'.length)}\`;
  }
  return '';
}

function decodePermanentToken(token) {
  if (!token) return null;
  if (token.startsWith('c:')) return \`https://files.catbox.moe/\${token.slice(2)}\`;
  if (token.startsWith('p:')) return \`https://pomf2.lain.la/f/\${token.slice(2)}\`;
  return null;
}

function getMimeByExt(ext) {
  if (ext === 'gif') return 'image/gif';
  if (ext === 'jpg' || ext === 'jpeg') return 'image/jpeg';
  if (ext === 'zip') return 'application/zip';
  return 'image/png';
}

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
    console.warn('catbox fallback:', err.message);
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
    console.warn('pomf2 fallback:', err.message);
  }

  return null;
}

/**
 * يعالج خياري الأمر (الصورة / البنر)، يرقّي الصور تلقائياً إلى Super HD،
 * يغيّر أسماء الملفات تلقائياً إلى (بنر برق / افاتار برق)، ويولّد PNG أو GIF متحركة داخل الإمبد.
 */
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
      ? { buffer: rawBuffer, ext: 'gif' }
      : await enhanceToSuperHD(rawBuffer, 'banner');
    const renamedName = \`\${config.naming.bannerPrefix}.\${result.ext}\`;
    const localFile = path.join(postFolder, \`banner.\${result.ext}\`);
    fs.writeFileSync(localFile, result.buffer);
    savedFiles.push({ role: 'banner', renamedName, localFile });
    rawEntries.push({ name: renamedName, data: result.buffer, ext: result.ext });
    bannerData = { buffer: result.buffer, animated };
  }

  if (avatarAtt) {
    const rawBuffer = await fetchBuffer(avatarAtt.url);
    const rawExt = getExtension(avatarAtt.name, avatarAtt.contentType || '');
    const animated = isGifBuffer(rawBuffer, rawExt);
    const result = animated
      ? { buffer: rawBuffer, ext: 'gif' }
      : await enhanceToSuperHD(rawBuffer, 'avatar');
    const renamedName = \`\${config.naming.avatarPrefix}.\${result.ext}\`;
    const localFile = path.join(postFolder, \`avatar.\${result.ext}\`);
    fs.writeFileSync(localFile, result.buffer);
    savedFiles.push({ role: 'avatar', renamedName, localFile });
    rawEntries.push({ name: renamedName, data: result.buffer, ext: result.ext });
    avatarData = { buffer: result.buffer, animated };
  }

  savePostRecord(postId, savedFiles);

  let permanentZipUrl = null;
  if (rawEntries.length > 0) {
    const zipBuffer = createUtf8ZipBuffer(rawEntries);
    permanentZipUrl = await uploadPermanentFile(zipBuffer, 'barq-pack.zip', 'application/zip');
  }

  const tplImg = await loadImage(path.resolve(config.template.path));
  const hasAnimatedGif = Boolean(bannerData?.animated || avatarData?.animated);

  let previewBuffer;
  let previewFilename;

  if (hasAnimatedGif) {
    // توليد GIF متحركة حقيقية تظهر وهي تتحرك داخل الإمبد في ديسكورد
    const maxW = config.gif?.maxWidth || 624;
    const maxFrames = config.gif?.maxFrames || 55;
    const scale = config.template.width > maxW ? maxW / config.template.width : 1;
    const outW = Math.round(config.template.width * scale);
    const outH = Math.round(config.template.height * scale);

    const bannerGif = bannerData?.animated ? decodeGifFrames(bannerData.buffer, maxFrames) : null;
    const avatarGif = avatarData?.animated ? decodeGifFrames(avatarData.buffer, maxFrames) : null;
    const bannerStatic = bannerData && !bannerData.animated ? await loadImage(bannerData.buffer) : null;
    const avatarStatic = avatarData && !avatarData.animated ? await loadImage(avatarData.buffer) : null;

    const driver = bannerGif || avatarGif;
    const canvas = createCanvas(outW, outH);
    const ctx = canvas.getContext('2d');
    const gif = GIFEncoder();

    let elapsed = 0;
    for (const frame of driver.frames) {
      const bDraw = bannerGif ? pickFrameAt(bannerGif, elapsed) : bannerStatic;
      const aDraw = avatarGif ? pickFrameAt(avatarGif, elapsed) : avatarStatic;
      compositeSingleFrame(ctx, tplImg, bDraw, aDraw, outW, outH, scale);

      const { data } = ctx.getImageData(0, 0, outW, outH);
      const palette = quantize(data, 256);
      const index = applyPalette(data, palette);
      gif.writeFrame(index, outW, outH, { palette, delay: frame.delayMs, repeat: 0 });
      elapsed += frame.delayMs;
    }

    gif.finish();
    previewBuffer = Buffer.from(gif.bytes());
    previewFilename = 'barq-preview.gif';
  } else {
    // توليد صورة PNG عالية الدقة
    const outW = config.template.width;
    const outH = config.template.height;
    const canvas = createCanvas(outW, outH);
    const ctx = canvas.getContext('2d');

    const bImg = bannerData ? await loadImage(bannerData.buffer) : null;
    const aImg = avatarData ? await loadImage(avatarData.buffer) : null;
    compositeSingleFrame(ctx, tplImg, bImg, aImg, outW, outH, 1);

    previewBuffer = await canvas.encode('png');
    previewFilename = 'barq-preview.png';
  }

  const previewAttachment = new AttachmentBuilder(previewBuffer, {
    name: previewFilename,
  });

  const hexColor = (config.embed.color || '#2B2D31').replace('#', '');
  const accentInt = Number.parseInt(hexColor, 16) || 0x2b2d31;

  // إمبد رمادي بنفس لون ديسكورد (#2B2D31) داخله الصورة/GIF وتحتها هامش منشن منفذ الأمر (-# <@id>)
  const container = new ContainerBuilder().setAccentColor(accentInt);

  if (config.embed.title) {
    container.addTextDisplayComponents(
      new TextDisplayBuilder().setContent(\`### \${config.embed.title}\`)
    );
  }

  container.addMediaGalleryComponents(
    new MediaGalleryBuilder().addItems(
      new MediaGalleryItemBuilder().setURL(\`attachment://\${previewFilename}\`)
    )
  );

  const subtextLine = config.embed.footer
    ? \`-# <@\${executorId}> · \${config.embed.footer}\`
    : \`-# <@\${executorId}>\`;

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
        .setCustomId(\`barq_dl:\${postId}\`)
        .setEmoji(downloadEmoji)
        .setStyle(ButtonStyle.Secondary);

  // زر 2: «معاينة» لإظهار الرسالة الزرقاء الخاصة داخل ديسكورد (يعمل حتى بعد ريستارت البوت)
  const packToken = encodePermanentToken(permanentZipUrl);
  const candidatePreviewId = packToken ? \`barq_pv:\${postId}|\${packToken}\` : \`barq_pv:\${postId}\`;
  const previewCustomId = candidatePreviewId.length <= 100 ? candidatePreviewId : \`barq_pv:\${postId}\`;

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

client.once('ready', async () => {
  console.log(\`تم تشغيل \${config.botName} بنجاح: \${client.user.tag}\`);

  // تسجيل الأمر تلقائياً عند التشغيل ليعمل فوراً على أي استضافة تشغّل npm start فقط
  const clientId = process.env.CLIENT_ID || client.user.id;
  try {
    const command = new SlashCommandBuilder()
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
      );

    const rest = new REST({ version: '10' }).setToken(BOT_TOKEN);
    if (process.env.GUILD_ID) {
      await rest.put(
        Routes.applicationGuildCommands(clientId, process.env.GUILD_ID),
        { body: [command.toJSON()] }
      );
    } else {
      await rest.put(Routes.applicationCommands(clientId), {
        body: [command.toJSON()],
      });
    }
    console.log(\`تم تفعيل الأمر /\${config.slashCommand} تلقائياً.\`);
  } catch (err) {
    console.error('تنبيه أثناء تسجيل الأمر التلقائي:', err.message);
  }
});

client.on('interactionCreate', async (interaction) => {
  try {
    // أمر واحد فقط بداخله خياران: الصورة و البنر — يُرسل في نفس الروم مباشرة بدون أي كلام إضافي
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
      await interaction.channel.send(payload);
      await interaction.deleteReply().catch(() => {});
      return;
    }

    // زر «معاينة» لإرسال الصور برسالة زرقاء خاصة (بنر برق / افاتار برق) حتى بعد إعادة تشغيل البوت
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
    if (interaction.isRepliable() && !interaction.replied) {
      await interaction
        .reply({ content: 'حدث خطأ أثناء المعالجة.', flags: MessageFlags.Ephemeral })
        .catch(() => {});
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
`;

  const readmeMd = `# ${settings.botName} — بوت ديسكورد للبنرات والافاتارات (يدعم GIF)

بوت ديسكورد خفيف وسريع بأمر واحد فقط (\`/${slashName}\`) يحتوي على خيارين:
- **الصورة**: تُسمى تلقائياً \`${settings.avatarFilePrefix}\`
- **البنر**: يُسمى تلقائياً \`${settings.bannerFilePrefix}\`

يرسل البوت القالب معبّأً مباشرة في نفس الروم كـ Embed أسفله زران: زر رمز (**${settings.downloadEmoji || '💾'}**) للتحميل المباشر على الجهاز (يعمل حتى لو البوت طافي) وزر (**${settings.buttonLabel || 'معاينة'}**) لعرض رسالة معاينة خاصة داخل ديسكورد.

## التشغيل

1. أنشئ البوت في Discord Developer Portal وانسخ \`DISCORD_TOKEN\` و \`CLIENT_ID\`.
2. أعد تسمية \`.env.example\` إلى \`.env\` وضع القيم بداخله.
3. شغّل الأوامر:
   \`\`\`bash
   npm install
   npm run deploy
   npm start
   \`\`\`
`;

  return [
    { path: 'index.js', language: 'javascript', label: 'index.js', content: indexJs },
    { path: 'config.json', language: 'json', label: 'config.json', content: configJson },
    {
      path: 'deploy-commands.js',
      language: 'javascript',
      label: 'deploy-commands.js',
      content: deployCommandsJs,
    },
    { path: 'package.json', language: 'json', label: 'package.json', content: packageJson },
    { path: '.env.example', language: 'env', label: '.env.example', content: envExample },
    { path: 'README.md', language: 'markdown', label: 'README.md', content: readmeMd },
  ];
}

async function resolveTemplateBytes(urlOrDataUrl: string): Promise<Uint8Array> {
  if (urlOrDataUrl.startsWith('data:')) {
    const base64 = urlOrDataUrl.split(',')[1];
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  }
  const res = await fetch(urlOrDataUrl);
  const buf = await res.arrayBuffer();
  return new Uint8Array(buf);
}

export async function exportBotProjectZip(
  settings: BotSettings,
  template: TemplateConfig
): Promise<void> {
  const zip = new JSZip();
  const files = generateBotFiles(settings, template);

  for (const file of files) {
    zip.file(file.path, file.content);
  }

  const templateBytes = await resolveTemplateBytes(template.dataUrl);
  zip.file('assets/template.png', templateBytes);

  const blob = await zip.generateAsync({ type: 'blob' });
  triggerBlobDownload(blob, 'barq-discord-bot.zip');
}
