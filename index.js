// @ts-nocheck
import 'dotenv/config';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import {
  ActionRowBuilder,
  AttachmentBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  Client,
  ContainerBuilder,
  GatewayIntentBits,
  MediaGalleryBuilder,
  MediaGalleryItemBuilder,
  MessageFlags,
  PermissionFlagsBits,
  REST,
  Routes,
  SeparatorBuilder,
  SeparatorSpacingSize,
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
const SETTINGS_DB_PATH = path.join(DATA_DIR, 'settings.json');

fs.mkdirSync(UPLOADS_DIR, { recursive: true });
if (!fs.existsSync(POSTS_DB_PATH)) {
  fs.writeFileSync(POSTS_DB_PATH, JSON.stringify({}, null, 2));
}
if (!fs.existsSync(SETTINGS_DB_PATH)) {
  fs.writeFileSync(SETTINGS_DB_PATH, JSON.stringify({}, null, 2));
}

function readSettingsDb() {
  try {
    return JSON.parse(fs.readFileSync(SETTINGS_DB_PATH, 'utf8'));
  } catch {
    return {};
  }
}

function saveSettingsDb(next) {
  fs.writeFileSync(SETTINGS_DB_PATH, JSON.stringify(next, null, 2));
}

function getWatchChannelId(guildId) {
  const settings = readSettingsDb();
  if (guildId && settings.guilds && Object.prototype.hasOwnProperty.call(settings.guilds, guildId)) {
    return settings.guilds[guildId] || '';
  }
  if (settings.watchChannelId) return settings.watchChannelId;
  return (process.env.WATCH_CHANNEL_ID || config.watchChannelId || '').trim();
}

function setWatchChannelId(guildId, channelId) {
  const settings = readSettingsDb();
  if (!settings.guilds) settings.guilds = {};
  if (guildId) {
    settings.guilds[guildId] = channelId || '';
  } else {
    settings.watchChannelId = channelId || '';
  }
  saveSettingsDb(settings);
}

const TG_SENT_DB_PATH = path.join(DATA_DIR, 'tg_sent.json');
if (!fs.existsSync(TG_SENT_DB_PATH)) {
  fs.writeFileSync(TG_SENT_DB_PATH, JSON.stringify({}, null, 2));
}

function normalizeTelegramUsername(raw) {
  if (!raw || typeof raw !== 'string') return '';
  let s = raw.trim();
  s = s.replace(/^https?:\/\/(www\.)?(t\.me|telegram\.me|telegram\.dog)\//i, '');
  s = s.replace(/^s\//i, '');
  s = s.replace(/^@+/, '');
  s = s.split(/[/?#\s]/)[0] || '';
  return s.trim();
}

function getTelegramBridgeConfig() {
  const settings = readSettingsDb();
  const saved = settings.telegramBridge || {};
  const defaults = config.telegramBridge || {};
  const channelUsername = normalizeTelegramUsername(
    saved.channelUsername || process.env.TELEGRAM_CHANNEL || defaults.channelUsername || ''
  );
  const discordChannelId = String(
    saved.discordChannelId ||
      process.env.TELEGRAM_DISCORD_CHANNEL_ID ||
      defaults.discordChannelId ||
      '1567005961527500840'
  ).trim();
  const pollIntervalSeconds = Math.max(
    60,
    Number(defaults.pollIntervalSeconds || 180)
  );
  return {
    channelUsername,
    discordChannelId,
    pollIntervalSeconds,
    enabled: defaults.enabled !== false,
  };
}

function saveTelegramBridgeConfig(partial) {
  const settings = readSettingsDb();
  settings.telegramBridge = {
    ...(settings.telegramBridge || {}),
    ...partial,
  };
  saveSettingsDb(settings);
}

function readTgSentDb() {
  try {
    return JSON.parse(fs.readFileSync(TG_SENT_DB_PATH, 'utf8'));
  } catch {
    return {};
  }
}

function getTgSentSet(username) {
  const db = readTgSentDb();
  const arr = db[username.toLowerCase()];
  return new Set(Array.isArray(arr) ? arr : []);
}

function markTgPostsSent(username, ids) {
  const db = readTgSentDb();
  const key = username.toLowerCase();
  const set = new Set(Array.isArray(db[key]) ? db[key] : []);
  for (const id of ids) set.add(Number(id));
  db[key] = Array.from(set).sort((a, b) => a - b);
  fs.writeFileSync(TG_SENT_DB_PATH, JSON.stringify(db, null, 2));
}

const ALLOWED_ROLE_ID = String(
  process.env.ALLOWED_ROLE_ID || config.allowedRoleId || '1097800649854431302'
).trim();

function isAuthorizedBotUser(guild, member, userId) {
  if (!guild) return false;
  const uid = userId || member?.id || member?.user?.id;
  // صاحب السيرفر فقط
  if (uid && guild.ownerId && uid === guild.ownerId) return true;
  // أو من يملك الرتبة المسموحة (1097800649854431302)
  if (ALLOWED_ROLE_ID && member?.roles) {
    if (member.roles.cache && typeof member.roles.cache.has === 'function') {
      if (member.roles.cache.has(ALLOWED_ROLE_ID)) return true;
    } else if (Array.isArray(member.roles)) {
      if (member.roles.includes(ALLOWED_ROLE_ID)) return true;
    }
  }
  return false;
}

function readPostsDb() {
  try {
    return JSON.parse(fs.readFileSync(POSTS_DB_PATH, 'utf8'));
  } catch {
    return {};
  }
}

function savePostRecord(postId, files, extra = {}) {
  const db = readPostsDb();
  db[postId] = { createdAt: Date.now(), files, ...extra };
  fs.writeFileSync(POSTS_DB_PATH, JSON.stringify(db, null, 2));
}

function loadLocalFilesForPost(postId) {
  if (!postId) return { files: [], zipFile: null, record: null };
  const db = readPostsDb();
  const record = db[postId] || null;
  const files = [];

  if (record && Array.isArray(record.files)) {
    for (const f of record.files) {
      if (f?.localFile && fs.existsSync(f.localFile)) {
        files.push(f);
      }
    }
  }

  let zipFile = record?.zipFile && fs.existsSync(record.zipFile) ? record.zipFile : null;

  // فحص مجلد data/uploads/<postId> مباشرة حتى لو لم يكن مسجلاً في posts.json
  const folder = path.join(UPLOADS_DIR, postId);
  if (fs.existsSync(folder)) {
    try {
      const names = fs.readdirSync(folder);
      if (!zipFile) {
        const foundZip = names.find((n) => n.toLowerCase().endsWith('.zip'));
        if (foundZip) zipFile = path.join(folder, foundZip);
      }
      if (files.length === 0) {
        for (const name of names) {
          if (!/\.(png|gif|jpe?g|webp)$/i.test(name)) continue;
          const lower = name.toLowerCase();
          const ext = lower.split('.').pop() || 'png';
          const isBanner = lower.startsWith('banner');
          const isAvatar = lower.startsWith('avatar');
          const renamedName = isBanner
            ? `${config.naming.bannerPrefix}.${ext}`
            : isAvatar
              ? `${config.naming.avatarPrefix}.${ext}`
              : name;
          files.push({
            role: isBanner ? 'banner' : isAvatar ? 'avatar' : 'image',
            renamedName,
            localFile: path.join(folder, name),
          });
        }
      }
    } catch {
      // ignore
    }
  }

  return { files, zipFile, record };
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

function isGifBuffer(buffer) {
  if (!buffer || buffer.length < 6) return false;
  const header = buffer.subarray(0, 6).toString('ascii');
  return header === 'GIF87a' || header === 'GIF89a';
}

function isAnimatedGifBuffer(buffer) {
  if (!isGifBuffer(buffer)) return false;
  try {
    const reader = new GifReader(new Uint8Array(buffer));
    return reader.numFrames() > 1;
  } catch {
    return false;
  }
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

async function fetchBuffer(url, timeoutMs = 15000) {
  const res = await fetch(url, {
    headers: { 'User-Agent': 'Mozilla/5.0' },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new Error(`تعذر تحميل الصورة: ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

function buildUnproxiedGifCandidate(url) {
  if (!url) return null;
  try {
    const u = new URL(url);
    const host = u.hostname.toLowerCase();
    let changed = false;

    if (host === 'media.discordapp.net') {
      u.hostname = 'cdn.discordapp.com';
      changed = true;
    }
    if (u.searchParams.has('format')) {
      u.searchParams.delete('format');
      changed = true;
    }
    if (u.searchParams.has('width')) {
      u.searchParams.delete('width');
      changed = true;
    }
    if (u.searchParams.has('height')) {
      u.searchParams.delete('height');
      changed = true;
    }
    if (/\/a_[a-f0-9]+\.(webp|png|jpe?g)$/i.test(u.pathname)) {
      u.pathname = u.pathname.replace(/\.(webp|png|jpe?g)$/i, '.gif');
      changed = true;
    }
    return changed ? u.toString() : null;
  } catch {
    return null;
  }
}

async function fetchBestImageBuffer(att) {
  let rawBuffer = att._cachedBuffer || null;

  if (!rawBuffer) {
    try {
      rawBuffer = await fetchBuffer(att.url);
    } catch (firstErr) {
      if (att.proxyURL && att.proxyURL !== att.url) {
        rawBuffer = await fetchBuffer(att.proxyURL);
      } else {
        throw firstErr;
      }
    }
  }

  // إذا كان الرابط يشير إلى GIF متحرك لكنه رجع بصيغة WebP من بروكسي ديسكورد، نجلب ملف GIF الأصلي مباشرة
  const looksLikeGifUrl =
    /\.gif(\?|$)/i.test(att.url || '') ||
    /\.gif(\?|$)/i.test(att.name || '') ||
    /\/a_[a-f0-9]+/i.test(att.url || '') ||
    (att.url || '').includes('animated=true');

  if (looksLikeGifUrl && !isGifBuffer(rawBuffer)) {
    const originalGifUrl = buildUnproxiedGifCandidate(att.url) || buildUnproxiedGifCandidate(att.proxyURL);
    if (originalGifUrl && originalGifUrl !== att.url) {
      try {
        const candidateBuf = await fetchBuffer(originalGifUrl, 12000);
        if (isGifBuffer(candidateBuf)) {
          return candidateBuf;
        }
      } catch {
        // نكمل بالملف المحمّل ونفك تشفيره كصورة ثابتة بدون فشل
      }
    }
  }

  return rawBuffer;
}

function buildDiscordPngProxyUrl(url, maxDim = null) {
  if (!url) return null;
  try {
    const u = new URL(url);
    const host = u.hostname.toLowerCase();
    if (host === 'cdn.discordapp.com') {
      u.hostname = 'media.discordapp.net';
    }
    if (
      u.hostname === 'media.discordapp.net' ||
      /^images-ext-\d+\.discordapp\.net$/i.test(u.hostname)
    ) {
      u.searchParams.set('format', 'png');
      if (maxDim) {
        u.searchParams.set('width', String(maxDim));
      }
      return u.toString();
    }
    return null;
  } catch {
    return null;
  }
}

async function decodeImageBuffer(buffer, proxyUrl = null, rawUrl = null) {
  if (isPngBuffer(buffer)) {
    const decoded = PNG.sync.read(buffer);
    return { width: decoded.width, height: decoded.height, data: new Uint8Array(decoded.data) };
  }

  if (isJpegBuffer(buffer)) {
    const decoded = jpeg.decode(buffer, {
      useTArray: true,
      formatAsRGBA: true,
      maxMemoryUsageInMB: 96,
      maxResolutionInMP: 25,
    });
    return { width: decoded.width, height: decoded.height, data: new Uint8Array(decoded.data) };
  }

  if (isGifBuffer(buffer)) {
    try {
      const reader = new GifReader(new Uint8Array(buffer));
      const data = new Uint8Array(reader.width * reader.height * 4);
      reader.decodeAndBlitFrameRGBA(0, data);
      return { width: reader.width, height: reader.height, data };
    } catch {
      // ننتقل لتحويل PNG عبر البروكسي لو كان ترويسة GIF معطوبة
    }
  }

  // WebP / AVIF أو أي صيغة أخرى: 1) تحويل فوري عبر خادم ديسكورد
  const discordProxyCandidates = [
    buildDiscordPngProxyUrl(proxyUrl),
    buildDiscordPngProxyUrl(rawUrl),
  ].filter(Boolean);

  for (const pngProxy of discordProxyCandidates) {
    try {
      const pngBuf = await fetchBuffer(pngProxy, 15000);
      if (isPngBuffer(pngBuf)) {
        const decoded = PNG.sync.read(pngBuf);
        return { width: decoded.width, height: decoded.height, data: new Uint8Array(decoded.data) };
      }
      if (isJpegBuffer(pngBuf)) {
        const decoded = jpeg.decode(pngBuf, {
          useTArray: true,
          formatAsRGBA: true,
          maxMemoryUsageInMB: 96,
          maxResolutionInMP: 25,
        });
        return { width: decoded.width, height: decoded.height, data: new Uint8Array(decoded.data) };
      }
    } catch {
      // جرّب البديل التالي
    }
  }

  // 2) محول الصور العام wsrv.nl للروابط الخارجية (WebP / AVIF / HEIC وغيرها)
  const fallbackSource = rawUrl || proxyUrl;
  if (fallbackSource && /^https?:\/\//i.test(fallbackSource)) {
    try {
      const wsrvUrl = `https://wsrv.nl/?url=${encodeURIComponent(fallbackSource)}&output=png`;
      const pngBuf = await fetchBuffer(wsrvUrl, 15000);
      if (isPngBuffer(pngBuf)) {
        const decoded = PNG.sync.read(pngBuf);
        return { width: decoded.width, height: decoded.height, data: new Uint8Array(decoded.data) };
      }
    } catch {
      // ignore
    }
  }

  throw new Error('صيغة الصورة غير مدعومة، يُرجى رفع PNG أو JPG أو GIF.');
}

function encodePngBuffer(img, fast = true) {
  return PNG.sync.write(
    {
      width: img.width,
      height: img.height,
      data: Buffer.from(img.data.buffer, img.data.byteOffset, img.data.byteLength),
    },
    fast
      ? { colorType: 2, filterType: 1, deflateLevel: 2 }
      : { colorType: 6, filterType: 1, deflateLevel: 3 }
  );
}

function encodeJpegBuffer(img, quality = 95) {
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

      out[di] = (sData[i00] * w00 + sData[i10] * w10 + sData[i01] * w01 + sData[i11] * w11 + 0.5) | 0;
      out[di + 1] =
        (sData[i00 + 1] * w00 + sData[i10 + 1] * w10 + sData[i01 + 1] * w01 + sData[i11 + 1] * w11 + 0.5) | 0;
      out[di + 2] =
        (sData[i00 + 2] * w00 + sData[i10 + 2] * w10 + sData[i01 + 2] * w01 + sData[i11 + 2] * w11 + 0.5) | 0;
      out[di + 3] =
        (sData[i00 + 3] * w00 + sData[i10 + 3] * w10 + sData[i01 + 3] * w01 + sData[i11 + 3] * w11 + 0.5) | 0;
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
    const distSq = dx * dx + dy * dy;
    const rInner = r - 0.5;
    if (distSq <= rInner * rInner) return 1;
    const rOuter = r + 0.5;
    if (distSq >= rOuter * rOuter) return 0;
    return rOuter - Math.sqrt(distSq);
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
        dst[di] = (br * cov + dst[di] * inv + 0.5) | 0;
        dst[di + 1] = (bg * cov + dst[di + 1] * inv + 0.5) | 0;
        dst[di + 2] = (bb * cov + dst[di + 2] * inv + 0.5) | 0;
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
        dst[di] = (r + 0.5) | 0;
        dst[di + 1] = (g + 0.5) | 0;
        dst[di + 2] = (b + 0.5) | 0;
        dst[di + 3] = 255;
      } else {
        const inv = 1 - alpha;
        dst[di] = (r * alpha + dst[di] * inv + 0.5) | 0;
        dst[di + 1] = (g * alpha + dst[di + 1] * inv + 0.5) | 0;
        dst[di + 2] = (b * alpha + dst[di + 2] * inv + 0.5) | 0;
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
      dst[i] = (oData[i] * a + dst[i] * inv + 0.5) | 0;
      dst[i + 1] = (oData[i + 1] * a + dst[i + 1] * inv + 0.5) | 0;
      dst[i + 2] = (oData[i + 2] * a + dst[i + 2] * inv + 0.5) | 0;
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

function decodeGifFrames(buffer, maxFrames = 28) {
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
 * تجهيز الصورة بجودة Super HD سريعة وخفيفة على الذاكرة:
 * - إذا كانت الصورة المرفوعة عالية الدقة أصلاً (HD/2K/4K): نحتفظ بالملف الأصلي كما هو بدون إعادة ضغط
 *   (صفر فقدان جودة + استجابة فورية + استهلاك RAM منخفض جداً).
 * - إذا كانت الصورة صغيرة/منخفضة الدقة: نرقّيها تلقائياً حتى 2x مع تحسين الحدة والوضوح.
 */
async function prepareStaticImage(rawBuffer, rawExt, role, proxyUrl = null, rawUrl = null) {
  const decoded = await decodeImageBuffer(rawBuffer, proxyUrl, rawUrl);
  const srcW = decoded.width || 1024;
  const srcH = decoded.height || 1024;

  const minHdThreshold = role === 'banner' ? 1200 : 720;
  const currentLong = Math.max(srcW, srcH);

  // تقليص نسخة المعاينة فقط إذا كانت الصورة ضخمة جداً لتوفير الذاكرة أثناء دمج القالب
  const maxPreviewDim = role === 'banner' ? 1400 : 640;
  let previewImg = decoded;
  if (currentLong > maxPreviewDim) {
    const r = maxPreviewDim / currentLong;
    previewImg = resizeImageBilinear(
      decoded,
      Math.max(1, Math.round(srcW * r)),
      Math.max(1, Math.round(srcH * r))
    );
  }

  // الصور العالية الدقة أصلاً (PNG أو JPG): نحتفظ بملفها الأصلي الكامل 100% بدون أي بطء أو تضخيم للحجم
  if (currentLong >= minHdThreshold && (isPngBuffer(rawBuffer) || isJpegBuffer(rawBuffer))) {
    const finalExt = isPngBuffer(rawBuffer) ? 'png' : 'jpg';
    return { buffer: rawBuffer, ext: finalExt, img: previewImg };
  }

  // الصور الصغيرة: ترقية تلقائية Super HD (حتى 2x) + تحسين حدة
  const targetLong = role === 'banner' ? 1600 : 960;
  const scale = currentLong < targetLong ? Math.min(2, targetLong / Math.max(1, currentLong)) : 1;
  const outW = Math.max(1, Math.round(srcW * scale));
  const outH = Math.max(1, Math.round(srcH * scale));

  const resized = scale > 1 ? resizeImageBilinear(decoded, outW, outH) : decoded;
  const src = new Uint8Array(resized.data);
  const dst = resized.data;
  const amount = 0.32;
  const contrast = 1.03;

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
        dst[i + c] = v < 0 ? 0 : v > 255 ? 255 : (v + 0.5) | 0;
      }
    }
  }

  const pngBuffer = encodePngBuffer(resized, false);
  if (pngBuffer.length <= 4_500_000) {
    return { buffer: pngBuffer, ext: 'png', img: resized };
  }

  const jpgBuffer = encodeJpegBuffer(resized, 95);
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

function decodePermanentToken(token) {
  if (!token) return null;
  if (token.startsWith('r:')) return `https://u.pone.rs/${token.slice(2)}`;
  if (token.startsWith('c:')) return `https://files.catbox.moe/${token.slice(2)}`;
  if (token.startsWith('u:')) return `https://put.icu/s/${token.slice(2)}`;
  if (token.startsWith('p:')) return `https://pomf2.lain.la/f/${token.slice(2)}`;
  return null;
}

function extractFreshPreviewAttachmentUrl(message) {
  if (!message) return null;
  const directAtt = Array.from(message.attachments?.values?.() || []).find((a) =>
    /\.(png|gif|jpe?g|webp)$/i.test(a.name || '') || (a.contentType || '').startsWith('image/')
  );
  if (directAtt?.url) {
    return { url: directAtt.url, name: directAtt.name || 'barq-preview.png' };
  }
  const comps = Array.isArray(message.components) ? message.components : [];
  for (const c of comps) {
    const json = typeof c?.toJSON === 'function' ? c.toJSON() : c;
    const stack = [json];
    while (stack.length > 0) {
      const node = stack.pop();
      if (!node || typeof node !== 'object') continue;
      if (Array.isArray(node.items)) {
        for (const item of node.items) {
          const url = item?.media?.url || item?.media?.proxy_url;
          if (typeof url === 'string' && url.startsWith('http')) {
            const isGif = /\.gif(\?|$)/i.test(url);
            return { url, name: isGif ? 'barq-preview.gif' : 'barq-preview.png' };
          }
        }
      }
      if (Array.isArray(node.components)) {
        for (const child of node.components) stack.push(child);
      }
    }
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

function isComposedTemplateImage(img, tplImg) {
  if (!img || !tplImg || img.width < 180 || img.height < 120) return false;
  const tplRatio = tplImg.width / tplImg.height;
  const imgRatio = img.width / img.height;
  if (Math.abs(imgRatio - tplRatio) > 0.14) return false;

  const sx = img.width / tplImg.width;
  const sy = img.height / tplImg.height;

  // 1) فحص الشريط الأسود السفلي المميز لقالب برق (y: 660..815)
  let blackMatches = 0;
  let blackTotal = 0;
  for (let ty = 665; ty <= 810; ty += 20) {
    const iy = Math.min(img.height - 1, Math.round(ty * sy));
    for (let tx = 40; tx <= 1200; tx += 55) {
      const ix = Math.min(img.width - 1, Math.round(tx * sx));
      const idx = (iy * img.width + ix) << 2;
      blackTotal += 1;
      if (img.data[idx] < 28 && img.data[idx + 1] < 28 && img.data[idx + 2] < 28) {
        blackMatches += 1;
      }
    }
  }
  if (blackTotal === 0 || blackMatches / blackTotal < 0.88) return false;

  // 2) فحص مطابقة الشارات والنقاط المعتمة في الجزء السفلي للقالب (y: 510..630)
  let diffSum = 0;
  let sampleCount = 0;
  for (let ty = 515; ty <= 620; ty += 12) {
    const iy = Math.min(img.height - 1, Math.round(ty * sy));
    for (let tx = 390; tx <= 1180; tx += 18) {
      const tIdx = (ty * tplImg.width + tx) << 2;
      if (tplImg.data[tIdx + 3] < 230) continue;
      const ix = Math.min(img.width - 1, Math.round(tx * sx));
      const iIdx = (iy * img.width + ix) << 2;
      const d =
        (Math.abs(img.data[iIdx] - tplImg.data[tIdx]) +
          Math.abs(img.data[iIdx + 1] - tplImg.data[tIdx + 1]) +
          Math.abs(img.data[iIdx + 2] - tplImg.data[tIdx + 2])) /
        3;
      diffSum += d;
      sampleCount += 1;
    }
  }

  if (sampleCount < 20) return false;
  return diffSum / sampleCount < 34;
}

function inpaintMaskedRegion(rgba, w, h, mask) {
  const total = w * h;
  const known = new Uint8Array(total);
  const maskedIndices = [];

  for (let i = 0; i < total; i++) {
    if (mask[i]) {
      maskedIndices.push(i);
    } else {
      known[i] = 1;
    }
  }
  if (maskedIndices.length === 0 || maskedIndices.length === total) return;

  // تهيئة تدريجية من حدود البكسلات السليمة إلى الداخل بدون أي حواف سوداء
  let frontier = [];
  for (let i = 0; i < maskedIndices.length; i++) {
    const idx = maskedIndices[i];
    const x = idx % w;
    const y = (idx - x) / w;
    if (
      (x > 0 && known[idx - 1]) ||
      (x + 1 < w && known[idx + 1]) ||
      (y > 0 && known[idx - w]) ||
      (y + 1 < h && known[idx + w])
    ) {
      frontier.push(idx);
    }
  }

  const inQueue = new Uint8Array(total);
  for (const idx of frontier) inQueue[idx] = 1;

  while (frontier.length > 0) {
    const nextFrontier = [];
    for (let f = 0; f < frontier.length; f++) {
      const idx = frontier[f];
      const x = idx % w;
      const y = (idx - x) / w;
      let r = 0;
      let g = 0;
      let b = 0;
      let cnt = 0;

      for (let dy = -1; dy <= 1; dy++) {
        const ny = y + dy;
        if (ny < 0 || ny >= h) continue;
        const row = ny * w;
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dy === 0) continue;
          const nx = x + dx;
          if (nx < 0 || nx >= w) continue;
          const nIdx = row + nx;
          if (known[nIdx]) {
            const p = nIdx << 2;
            const wt = dx === 0 || dy === 0 ? 2 : 1;
            r += rgba[p] * wt;
            g += rgba[p + 1] * wt;
            b += rgba[p + 2] * wt;
            cnt += wt;
          }
        }
      }

      if (cnt > 0) {
        const p = idx << 2;
        rgba[p] = Math.round(r / cnt);
        rgba[p + 1] = Math.round(g / cnt);
        rgba[p + 2] = Math.round(b / cnt);
        rgba[p + 3] = 255;
        known[idx] = 1;

        if (x > 0 && !known[idx - 1] && !inQueue[idx - 1]) {
          inQueue[idx - 1] = 1;
          nextFrontier.push(idx - 1);
        }
        if (x + 1 < w && !known[idx + 1] && !inQueue[idx + 1]) {
          inQueue[idx + 1] = 1;
          nextFrontier.push(idx + 1);
        }
        if (y > 0 && !known[idx - w] && !inQueue[idx - w]) {
          inQueue[idx - w] = 1;
          nextFrontier.push(idx - w);
        }
        if (y + 1 < h && !known[idx + w] && !inQueue[idx + w]) {
          inQueue[idx + w] = 1;
          nextFrontier.push(idx + w);
        }
      }
    }
    frontier = nextFrontier;
  }

  // تنعيم توافقي سريع (Gauss-Seidel) لإزالة أي أثر للخطوط أو الإطار تماماً
  const passes = 38;
  for (let pass = 0; pass < passes; pass++) {
    for (let i = 0; i < maskedIndices.length; i++) {
      const idx = maskedIndices[i];
      const x = idx % w;
      const y = (idx - x) / w;
      let r = 0;
      let g = 0;
      let b = 0;
      let cnt = 0;

      if (x > 0) {
        const p = (idx - 1) << 2;
        r += rgba[p];
        g += rgba[p + 1];
        b += rgba[p + 2];
        cnt++;
      }
      if (x + 1 < w) {
        const p = (idx + 1) << 2;
        r += rgba[p];
        g += rgba[p + 1];
        b += rgba[p + 2];
        cnt++;
      }
      if (y > 0) {
        const p = (idx - w) << 2;
        r += rgba[p];
        g += rgba[p + 1];
        b += rgba[p + 2];
        cnt++;
      }
      if (y + 1 < h) {
        const p = (idx + w) << 2;
        r += rgba[p];
        g += rgba[p + 1];
        b += rgba[p + 2];
        cnt++;
      }
      if (cnt > 0) {
        const p = idx << 2;
        rgba[p] = (r / cnt + 0.5) | 0;
        rgba[p + 1] = (g / cnt + 0.5) | 0;
        rgba[p + 2] = (b / cnt + 0.5) | 0;
        rgba[p + 3] = 255;
      }
    }
  }
}

function extractSlotsFromFrame(frameImg, tplImg) {
  const sx = frameImg.width / config.template.width;
  const sy = frameImg.height / config.template.height;
  const scale = (sx + sy) / 2;

  const bSlot = config.template.bannerSlot;
  const aSlot = config.template.avatarSlot;

  const bx = Math.round(bSlot.x * sx);
  const by = Math.round(bSlot.y * sy);
  const bw = Math.max(16, Math.min(frameImg.width - bx, Math.round(bSlot.width * sx)));
  const bh = Math.max(16, Math.min(frameImg.height - by, Math.round(bSlot.height * sy)));

  const ax = Math.round(aSlot.x * sx);
  const ay = Math.round(aSlot.y * sy);
  const aw = Math.max(16, Math.min(frameImg.width - ax, Math.round(aSlot.width * sx)));
  const ah = Math.max(16, Math.min(frameImg.height - ay, Math.round(aSlot.height * sy)));

  const acx = ax + aw / 2;
  const acy = ay + ah / 2;
  const outerRingR = 187 * scale;
  const innerCircleR = (Math.min(aw, ah) / 2) - Math.max(2.5, 3 * scale);

  // 1) استخراج البنر مع تنظيف منطقة تداخل دائرة الافاتار
  const bannerRgba = new Uint8Array(bw * bh * 4);
  const bannerMask = new Uint8Array(bw * bh);
  let bannerDiffSum = 0;
  let bannerValidCount = 0;

  for (let y = 0; y < bh; y++) {
    const fy = by + y;
    const ty = Math.min(tplImg.height - 1, Math.round(fy / sy));
    for (let x = 0; x < bw; x++) {
      const fx = bx + x;
      const tx = Math.min(tplImg.width - 1, Math.round(fx / sx));
      const fIdx = (fy * frameImg.width + fx) << 2;
      const dIdx = (y * bw + x) << 2;
      bannerRgba[dIdx] = frameImg.data[fIdx];
      bannerRgba[dIdx + 1] = frameImg.data[fIdx + 1];
      bannerRgba[dIdx + 2] = frameImg.data[fIdx + 2];
      bannerRgba[dIdx + 3] = 255;

      const tAlpha = tplImg.data[((ty * tplImg.width + tx) << 2) + 3];
      const distToAvatar = Math.hypot(fx - acx, fy - acy);
      if (tAlpha > 12 || distToAvatar <= outerRingR) {
        bannerMask[y * bw + x] = 1;
      } else {
        bannerDiffSum +=
          (Math.abs(bannerRgba[dIdx] - 22) +
            Math.abs(bannerRgba[dIdx + 1] - 24) +
            Math.abs(bannerRgba[dIdx + 2] - 29)) /
          3;
        bannerValidCount += 1;
      }
    }
  }

  const hasBanner = bannerValidCount > 0 && bannerDiffSum / bannerValidCount > 9;
  if (hasBanner) {
    inpaintMaskedRegion(bannerRgba, bw, bh, bannerMask);
  }

  // 2) استخراج الافاتار مع تنظيف الحلقة السوداء وشارة عدم الإزعاج الحمراء
  const avatarRgba = new Uint8Array(aw * ah * 4);
  const avatarMask = new Uint8Array(aw * ah);
  let avatarDiffSum = 0;
  let avatarValidCount = 0;

  for (let y = 0; y < ah; y++) {
    const fy = ay + y;
    const ty = Math.min(tplImg.height - 1, Math.round(fy / sy));
    for (let x = 0; x < aw; x++) {
      const fx = ax + x;
      const tx = Math.min(tplImg.width - 1, Math.round(fx / sx));
      const fIdx = (fy * frameImg.width + fx) << 2;
      const dIdx = (y * aw + x) << 2;
      avatarRgba[dIdx] = frameImg.data[fIdx];
      avatarRgba[dIdx + 1] = frameImg.data[fIdx + 1];
      avatarRgba[dIdx + 2] = frameImg.data[fIdx + 2];
      avatarRgba[dIdx + 3] = 255;

      const tAlpha = tplImg.data[((ty * tplImg.width + tx) << 2) + 3];
      const dist = Math.hypot(fx - acx, fy - acy);
      if (tAlpha > 10 || dist >= innerCircleR) {
        avatarMask[y * aw + x] = 1;
      } else {
        avatarDiffSum +=
          (Math.abs(avatarRgba[dIdx] - 17) +
            Math.abs(avatarRgba[dIdx + 1] - 18) +
            Math.abs(avatarRgba[dIdx + 2] - 20)) /
          3;
        avatarValidCount += 1;
      }
    }
  }

  // توسيع الماسك بمقدار 2 بكسل حول الشارة الحمراء فقط لإزالة الهالة المضغوطة
  const pad = Math.max(1, Math.round(2 * scale));
  const dilated = new Uint8Array(avatarMask);
  for (let y = 0; y < ah; y++) {
    for (let x = 0; x < aw; x++) {
      if (!avatarMask[y * aw + x]) continue;
      for (let dy = -pad; dy <= pad; dy++) {
        const ny = y + dy;
        if (ny < 0 || ny >= ah) continue;
        for (let dx = -pad; dx <= pad; dx++) {
          const nx = x + dx;
          if (nx < 0 || nx >= aw) continue;
          dilated[ny * aw + nx] = 1;
        }
      }
    }
  }

  const hasAvatar = avatarValidCount > 0 && avatarDiffSum / avatarValidCount > 9;
  if (hasAvatar) {
    inpaintMaskedRegion(avatarRgba, aw, ah, dilated);
  }

  return {
    bannerImg: hasBanner ? { width: bw, height: bh, data: bannerRgba } : null,
    avatarImg: hasAvatar ? { width: aw, height: ah, data: avatarRgba } : null,
  };
}

function areFramesAnimated(frames) {
  if (!Array.isArray(frames) || frames.length < 2) return false;
  const first = frames[0].data;
  const mid = frames[Math.floor(frames.length / 2)].data;
  const last = frames[frames.length - 1].data;
  let diff = 0;
  let samples = 0;
  const step = Math.max(4, Math.floor(first.length / 1600) * 4);
  for (let i = 0; i < first.length; i += step) {
    diff +=
      Math.abs(first[i] - mid[i]) +
      Math.abs(first[i + 1] - mid[i + 1]) +
      Math.abs(first[i] - last[i]) +
      Math.abs(first[i + 1] - last[i + 1]);
    samples += 4;
  }
  return samples > 0 && diff / samples > 4;
}

function encodeRgbaFramesToGifBuffer(frameImgs, delaysMs) {
  const w = frameImgs[0].width;
  const h = frameImgs[0].height;
  const gif = GIFEncoder();
  for (let i = 0; i < frameImgs.length; i++) {
    const img = frameImgs[i];
    const palette = quantize(img.data, 256);
    const index = applyPalette(img.data, palette);
    gif.writeFrame(index, w, h, {
      palette,
      delay: delaysMs[i] || 80,
      repeat: 0,
    });
  }
  gif.finish();
  return Buffer.from(gif.bytes());
}

async function extractAvatarAndBannerFromTemplateBuffer(rawBuffer, { force = false, attUrl = null } = {}) {
  if (!rawBuffer || rawBuffer.length === 0) return null;
  const tplImg = await getTemplateImage();

  // حالة القالب المتحرك GIF
  if (isAnimatedGifBuffer(rawBuffer)) {
    const decodedGif = decodeGifFrames(rawBuffer, config.gif?.maxFrames || 28);
    if (!decodedGif?.frames?.length) return null;
    if (!force && !isComposedTemplateImage(decodedGif.frames[0].img, tplImg)) {
      return null;
    }

    const bannerFrames = [];
    const avatarFrames = [];
    const delays = [];
    for (let i = 0; i < decodedGif.frames.length; i++) {
      const fr = decodedGif.frames[i];
      const extracted = extractSlotsFromFrame(fr.img, tplImg);
      if (extracted.bannerImg) bannerFrames.push(extracted.bannerImg);
      if (extracted.avatarImg) avatarFrames.push(extracted.avatarImg);
      delays.push(fr.delayMs);
      if (i % 4 === 3) await new Promise((r) => setImmediate(r));
    }

    let bannerAtt = null;
    if (bannerFrames.length > 0) {
      const animated = areFramesAnimated(bannerFrames);
      const buf = animated
        ? encodeRgbaFramesToGifBuffer(bannerFrames, delays)
        : encodePngBuffer(bannerFrames[0], true);
      const ext = animated ? 'gif' : 'png';
      bannerAtt = {
        name: `banner.${ext}`,
        contentType: animated ? 'image/gif' : 'image/png',
        width: bannerFrames[0].width,
        height: bannerFrames[0].height,
        url: attUrl || `local://banner.${ext}`,
        _cachedBuffer: buf,
      };
    }

    let avatarAtt = null;
    if (avatarFrames.length > 0) {
      const animated = areFramesAnimated(avatarFrames);
      const buf = animated
        ? encodeRgbaFramesToGifBuffer(avatarFrames, delays)
        : encodePngBuffer(avatarFrames[0], true);
      const ext = animated ? 'gif' : 'png';
      avatarAtt = {
        name: `avatar.${ext}`,
        contentType: animated ? 'image/gif' : 'image/png',
        width: avatarFrames[0].width,
        height: avatarFrames[0].height,
        url: attUrl || `local://avatar.${ext}`,
        _cachedBuffer: buf,
      };
    }

    if (!bannerAtt && !avatarAtt) return null;
    return { bannerAtt, avatarAtt };
  }

  // حالة القالب الثابت (PNG / JPG / WebP)
  let decoded = null;
  try {
    decoded = await decodeImageBuffer(rawBuffer);
  } catch {
    if (attUrl) {
      const pngProxy = buildDiscordPngProxyUrl(attUrl, 1280) || buildWsrvPngFallbackUrl(attUrl);
      if (pngProxy) {
        const pngBuf = await fetchBuffer(pngProxy, 15000).catch(() => null);
        if (pngBuf) decoded = await decodeImageBuffer(pngBuf).catch(() => null);
      }
    }
  }
  if (!decoded) return null;
  if (!force && !isComposedTemplateImage(decoded, tplImg)) {
    return null;
  }

  const { bannerImg, avatarImg } = extractSlotsFromFrame(decoded, tplImg);
  let bannerAtt = null;
  let avatarAtt = null;

  if (bannerImg) {
    const buf = encodePngBuffer(bannerImg, true);
    bannerAtt = {
      name: 'banner.png',
      contentType: 'image/png',
      width: bannerImg.width,
      height: bannerImg.height,
      url: attUrl || 'local://banner.png',
      _cachedBuffer: buf,
    };
  }
  if (avatarImg) {
    const buf = encodePngBuffer(avatarImg, true);
    avatarAtt = {
      name: 'avatar.png',
      contentType: 'image/png',
      width: avatarImg.width,
      height: avatarImg.height,
      url: attUrl || 'local://avatar.png',
      _cachedBuffer: buf,
    };
  }

  if (!bannerAtt && !avatarAtt) return null;
  return { bannerAtt, avatarAtt };
}

function buildComponents({ previewUrl, executorId, postId }) {
  const hexColor = (config.embed.color || '#2B2D31').replace('#', '');
  const accentInt = Number.parseInt(hexColor, 16) || 0x2b2d31;

  const container = new ContainerBuilder().setAccentColor(accentInt);

  if (config.embed.title) {
    container.addTextDisplayComponents(
      new TextDisplayBuilder().setContent(`## ${config.embed.title}`)
    );
  }

  container.addMediaGalleryComponents(
    new MediaGalleryBuilder().addItems(
      new MediaGalleryItemBuilder().setURL(previewUrl)
    )
  );

  container.addSeparatorComponents(
    new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Large)
  );

  const subtextLine = config.embed.footer
    ? `<@${executorId}> · ${config.embed.footer}`
    : `<@${executorId}>`;

  container.addTextDisplayComponents(
    new TextDisplayBuilder().setContent(subtextLine)
  );

  const downloadEmoji = config.button?.downloadEmoji || '💾';
  const previewLabel = config.button?.previewLabel || 'معاينة';

  const downloadButton = new ButtonBuilder()
    .setCustomId(`barq_dl:${postId}`)
    .setEmoji(downloadEmoji)
    .setStyle(ButtonStyle.Secondary);

  const previewButton = new ButtonBuilder()
    .setCustomId(`barq_pv:${postId}`)
    .setLabel(previewLabel)
    .setStyle(ButtonStyle.Secondary);

  const row = new ActionRowBuilder().addComponents(downloadButton, previewButton);
  container.addActionRowComponents(row);
  return [container];
}

async function buildEmbedJob({ bannerAtt, avatarAtt, executorId }) {
  const startedAt = Date.now();
  const postId = crypto.randomBytes(6).toString('hex');
  const postFolder = path.join(UPLOADS_DIR, postId);
  fs.mkdirSync(postFolder, { recursive: true });

  const savedFiles = [];
  const rawEntries = [];
  let bannerData = null;
  let avatarData = null;

  if (bannerAtt) {
    const rawBuffer = await fetchBestImageBuffer(bannerAtt);
    const rawExt = getExtension(bannerAtt.name, bannerAtt.contentType || '');
    const animated = isAnimatedGifBuffer(rawBuffer);
    const result = animated
      ? { buffer: rawBuffer, ext: 'gif', img: null }
      : await prepareStaticImage(
          rawBuffer,
          rawExt,
          'banner',
          bannerAtt.proxyURL || bannerAtt.url,
          bannerAtt.url
        );
    const renamedName = `${config.naming.bannerPrefix}.${result.ext}`;
    const localFile = path.join(postFolder, `banner.${result.ext}`);
    fs.writeFileSync(localFile, result.buffer);
    savedFiles.push({ role: 'banner', renamedName, localFile });
    rawEntries.push({ name: renamedName, data: result.buffer });
    bannerData = { buffer: result.buffer, animated, img: result.img };
  }

  if (avatarAtt) {
    const rawBuffer = await fetchBestImageBuffer(avatarAtt);
    const rawExt = getExtension(avatarAtt.name, avatarAtt.contentType || '');
    const animated = isAnimatedGifBuffer(rawBuffer);
    const result = animated
      ? { buffer: rawBuffer, ext: 'gif', img: null }
      : await prepareStaticImage(
          rawBuffer,
          rawExt,
          'avatar',
          avatarAtt.proxyURL || avatarAtt.url,
          avatarAtt.url
        );
    const renamedName = `${config.naming.avatarPrefix}.${result.ext}`;
    const localFile = path.join(postFolder, `avatar.${result.ext}`);
    fs.writeFileSync(localFile, result.buffer);
    savedFiles.push({ role: 'avatar', renamedName, localFile });
    rawEntries.push({ name: renamedName, data: result.buffer });
    avatarData = { buffer: result.buffer, animated, img: result.img };
  }

  const zipBuffer = rawEntries.length > 0 ? createUtf8ZipBuffer(rawEntries) : null;
  const localZipFile = zipBuffer ? path.join(postFolder, 'barq-pack.zip') : null;
  if (zipBuffer && localZipFile) {
    fs.writeFileSync(localZipFile, zipBuffer);
  }

  savePostRecord(postId, savedFiles, {
    zipFile: localZipFile,
  });

  const tplImg = await getTemplateImage();
  const hasAnimatedGif = Boolean(bannerData?.animated || avatarData?.animated);

  let previewBuffer;
  let previewFilename;

  if (hasAnimatedGif) {
    const maxW = config.gif?.maxWidth || 600;
    const maxFrames = config.gif?.maxFrames || 28;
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
    for (let fi = 0; fi < driver.frames.length; fi++) {
      const frame = driver.frames[fi];
      const bDraw = bannerGif ? pickFrameAt(bannerGif, elapsed) : bannerStatic;
      const aDraw = avatarGif ? pickFrameAt(avatarGif, elapsed) : avatarStatic;
      const composited = compositeSingleFrame(outW, outH, scaledTpl, bDraw, aDraw, scale);

      const palette = quantize(composited.data, 256);
      const index = applyPalette(composited.data, palette);
      gif.writeFrame(index, outW, outH, { palette, delay: frame.delayMs, repeat: 0 });
      elapsed += frame.delayMs;

      if (fi % 4 === 3) {
        await new Promise((r) => setImmediate(r));
      }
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

    previewBuffer = encodePngBuffer(composited, true);
    previewFilename = 'barq-preview.png';
  }

  const previewAttachment = new AttachmentBuilder(previewBuffer, {
    name: previewFilename,
  });

  const payload = {
    flags: MessageFlags.IsComponentsV2,
    components: buildComponents({
      previewUrl: `attachment://${previewFilename}`,
      executorId,
      postId,
    }),
    files: [previewAttachment],
    allowedMentions: { parse: [] },
  };

  console.log(`[avt] تم تجهيز القالب وحفظه في data/uploads/${postId} خلال ${Date.now() - startedAt}ms`);
  return { payload, postId, previewFilename, executorId, rawEntries };
}

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
  ],
});

function buildAllCommandsJson() {
  const avtCmd = new SlashCommandBuilder()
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

  const setRoomCmd = new SlashCommandBuilder()
    .setName('setroom')
    .setDescription('تحديد أو إيقاف الروم التلقائي الذي يحوّل أي صور تُرسل فيه إلى إمبد برق')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageChannels)
    .addChannelOption((opt) =>
      opt
        .setName('الروم')
        .setDescription('الروم المخصص للرصد التلقائي (يستخدم الروم الحالي إذا تُرك فارغاً)')
        .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
        .setRequired(false)
    )
    .addBooleanOption((opt) =>
      opt
        .setName('تفعيل')
        .setDescription('تفعيل أو إيقاف الرصد التلقائي للروم')
        .setRequired(false)
    )
    .toJSON();

  const syncCmd = new SlashCommandBuilder()
    .setName('sync')
    .setDescription('تصفية كل رسائل الصور القديمة في الروم ودمج كل افاتار مع بنره في إمبد برق بدون حذف القديم')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageChannels)
    .addIntegerOption((opt) =>
      opt
        .setName('الحد')
        .setDescription('أقصى عدد إمبدات للتحويل في هذه الدفعة (اختياري — اتركه فارغاً للكل)')
        .setMinValue(1)
        .setMaxValue(500)
        .setRequired(false)
    )
    .toJSON();

  const tgCmd = new SlashCommandBuilder()
    .setName('tg')
    .setDescription('ربط قناة تلقرام عامة وسحب خلفياتها كصور مباشرة إلى روم الخلفيات')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageChannels)
    .addStringOption((opt) =>
      opt
        .setName('القناة')
        .setDescription('رابط أو يوزر قناة تلقرام العامة (مثال: https://t.me/channelname)')
        .setRequired(false)
    )
    .addIntegerOption((opt) =>
      opt
        .setName('الحد')
        .setDescription('عدد منشورات الخلفيات المراد سحبها الآن (اختياري، الافتراضي 50)')
        .setMinValue(1)
        .setMaxValue(500)
        .setRequired(false)
    )
    .addChannelOption((opt) =>
      opt
        .setName('الروم')
        .setDescription('روم ديسكورد المستهدف للخلفيات (الافتراضي 1567005961527500840)')
        .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
        .setRequired(false)
    )
    .toJSON();

  return [avtCmd, setRoomCmd, syncCmd, tgCmd];
}

const PROCESSED_DB_PATH = path.join(DATA_DIR, 'processed_messages.json');
if (!fs.existsSync(PROCESSED_DB_PATH)) {
  fs.writeFileSync(PROCESSED_DB_PATH, JSON.stringify([], null, 2));
}

function readProcessedSet() {
  try {
    const arr = JSON.parse(fs.readFileSync(PROCESSED_DB_PATH, 'utf8'));
    return new Set(Array.isArray(arr) ? arr : []);
  } catch {
    return new Set();
  }
}

function markMessagesProcessed(ids) {
  const set = readProcessedSet();
  for (const id of ids) set.add(id);
  fs.writeFileSync(PROCESSED_DB_PATH, JSON.stringify(Array.from(set), null, 2));
}

function isImageAttachment(att) {
  if (!att) return false;
  if (att.contentType && att.contentType.toLowerCase().startsWith('image/')) return true;
  const name = (att.name || att.url || '').toLowerCase();
  return /\.(png|jpe?g|jfif|webp|avif|bmp|gif)(\?|$)/i.test(name);
}

function guessNameFromUrl(urlStr, fallback = 'image.png') {
  try {
    const pathname = new URL(urlStr).pathname;
    const base = pathname.split('/').filter(Boolean).pop();
    if (base && /\.(png|jpe?g|jfif|webp|avif|bmp|gif)$/i.test(base)) return base;
  } catch {
    // ignore malformed URL
  }
  return fallback;
}

function normalizeImageDedupKey(urlStr) {
  if (!urlStr) return '';
  try {
    const u = new URL(urlStr);
    return `${u.hostname}${u.pathname}`.toLowerCase();
  } catch {
    return urlStr.split('?')[0].toLowerCase();
  }
}

function isLikelyImageUrl(urlStr) {
  if (!urlStr || !/^https?:\/\//i.test(urlStr)) return false;
  try {
    const u = new URL(urlStr);
    const pathLower = u.pathname.toLowerCase();
    if (/\.(png|jpe?g|jfif|webp|avif|bmp|gif)$/i.test(pathLower)) return true;
    const host = u.hostname.toLowerCase();
    if (
      (host === 'cdn.discordapp.com' ||
        host === 'media.discordapp.net' ||
        /^images-ext-\d+\.discordapp\.net$/.test(host)) &&
      (pathLower.includes('/avatars/') ||
        pathLower.includes('/banners/') ||
        pathLower.includes('/attachments/') ||
        pathLower.includes('/external/'))
    ) {
      return true;
    }
    if (host.endsWith('.tenor.com') || host.endsWith('.giphy.com')) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

function peekBufferDimensions(buf) {
  if (!buf || buf.length < 16) return null;

  // PNG
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47 && buf.length >= 24) {
    return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
  }

  // GIF
  if (buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x38) {
    return { width: buf.readUInt16LE(6), height: buf.readUInt16LE(8) };
  }

  // WebP
  if (
    buf.length >= 30 &&
    buf.toString('ascii', 0, 4) === 'RIFF' &&
    buf.toString('ascii', 8, 12) === 'WEBP'
  ) {
    const chunk = buf.toString('ascii', 12, 16);
    if (chunk === 'VP8X') {
      const w = 1 + (buf[24] | (buf[25] << 8) | (buf[26] << 16));
      const h = 1 + (buf[27] | (buf[28] << 8) | (buf[29] << 16));
      return { width: w, height: h };
    }
    if (chunk === 'VP8 ' && buf.length >= 30) {
      const w = buf.readUInt16LE(26) & 0x3fff;
      const h = buf.readUInt16LE(28) & 0x3fff;
      return { width: w, height: h };
    }
    if (chunk === 'VP8L' && buf.length >= 25) {
      const bits = buf.readUInt32LE(21);
      const w = (bits & 0x3fff) + 1;
      const h = ((bits >> 14) & 0x3fff) + 1;
      return { width: w, height: h };
    }
  }

  // JPEG
  if (buf[0] === 0xff && buf[1] === 0xd8) {
    let offset = 2;
    while (offset + 9 < buf.length) {
      if (buf[offset] !== 0xff) {
        offset += 1;
        continue;
      }
      const marker = buf[offset + 1];
      if (
        (marker >= 0xc0 && marker <= 0xc3) ||
        (marker >= 0xc5 && marker <= 0xc7) ||
        (marker >= 0xc9 && marker <= 0xcb) ||
        (marker >= 0xcd && marker <= 0xcf)
      ) {
        const height = buf.readUInt16BE(offset + 5);
        const width = buf.readUInt16BE(offset + 7);
        if (width > 0 && height > 0) return { width, height };
        break;
      }
      if (marker === 0xd9 || marker === 0xda) break;
      const segLen = buf.readUInt16BE(offset + 2);
      if (segLen < 2) break;
      offset += 2 + segLen;
    }
  }

  return null;
}

async function ensureImageDimensions(imgObj) {
  if (!imgObj) return imgObj;
  if (imgObj.width > 0 && imgObj.height > 0) return imgObj;
  try {
    const buf = imgObj._cachedBuffer || (await fetchBuffer(imgObj.url));
    imgObj._cachedBuffer = buf;
    const dims = peekBufferDimensions(buf);
    if (dims && dims.width > 0 && dims.height > 0) {
      imgObj.width = dims.width;
      imgObj.height = dims.height;
    }
  } catch {
    // fallback to hintRole if unreachable during peek
  }
  return imgObj;
}

function collectImagesFromComponents(components, pushImage) {
  if (!Array.isArray(components)) return;
  for (const comp of components) {
    if (!comp) continue;
    // MediaGallery (type 12) items
    if (Array.isArray(comp.items)) {
      for (const item of comp.items) {
        const media = item?.media;
        if (media?.url) {
          pushImage({
            url: media.url,
            proxyURL: media.proxyURL || media.url,
            name: guessNameFromUrl(media.url),
            contentType: media.contentType || '',
            width: media.width || 0,
            height: media.height || 0,
            hintRole: null,
          });
        }
      }
    }
    // Section accessory Thumbnail
    if (comp.accessory?.media?.url) {
      const media = comp.accessory.media;
      pushImage({
        url: media.url,
        proxyURL: media.proxyURL || media.url,
        name: guessNameFromUrl(media.url),
        contentType: media.contentType || '',
        width: media.width || 0,
        height: media.height || 0,
        hintRole: 'avatar',
      });
    }
    // Nested Container / ActionRow components
    if (Array.isArray(comp.components)) {
      collectImagesFromComponents(comp.components, pushImage);
    }
  }
}

function extractImagesFromSourceObject(src, pushImage) {
  if (!src) return;

  // 1) المرفقات المباشرة (Attachments)
  const attachments = src.attachments
    ? typeof src.attachments.values === 'function'
      ? Array.from(src.attachments.values())
      : Array.isArray(src.attachments)
        ? src.attachments
        : []
    : [];
  for (const att of attachments) {
    if (!isImageAttachment(att)) continue;
    pushImage({
      url: att.url,
      proxyURL: att.proxyURL || att.url,
      name: att.name || guessNameFromUrl(att.url),
      contentType: att.contentType || '',
      width: att.width || 0,
      height: att.height || 0,
      hintRole: null,
    });
  }

  // 2) مكونات Components V2 (MediaGallery / Container / Section)
  if (Array.isArray(src.components) && src.components.length > 0) {
    collectImagesFromComponents(src.components, pushImage);
  }

  // 3) الإمبدات (Embeds: صورة البنر/الأفاتار أو الثامبنيل — بدون أيقونة الهيدر/الفوتر)
  if (Array.isArray(src.embeds) && src.embeds.length > 0) {
    for (const embed of src.embeds) {
      if (!embed) continue;
      if (embed.image?.url) {
        pushImage({
          url: embed.image.url,
          proxyURL: embed.image.proxyURL || embed.image.url,
          name: guessNameFromUrl(embed.image.url),
          contentType: '',
          width: embed.image.width || 0,
          height: embed.image.height || 0,
          hintRole: 'banner',
        });
      }
      if (embed.thumbnail?.url) {
        pushImage({
          url: embed.thumbnail.url,
          proxyURL: embed.thumbnail.proxyURL || embed.thumbnail.url,
          name: guessNameFromUrl(embed.thumbnail.url),
          contentType: '',
          width: embed.thumbnail.width || 0,
          height: embed.thumbnail.height || 0,
          hintRole: 'avatar',
        });
      }
    }
  }

  // 4) روابط الصور المباشرة داخل النص (Content)
  if (typeof src.content === 'string' && src.content.includes('http')) {
    const matches = src.content.match(/https?:\/\/[^\s<>()]+/gi) || [];
    for (const rawUrl of matches) {
      const cleaned = rawUrl.replace(/[.,!?;:'"`]+$/, '');
      if (!isLikelyImageUrl(cleaned)) continue;
      pushImage({
        url: cleaned,
        proxyURL: cleaned,
        name: guessNameFromUrl(cleaned),
        contentType: '',
        width: 0,
        height: 0,
        hintRole: cleaned.includes('/banners/')
          ? 'banner'
          : cleaned.includes('/avatars/')
            ? 'avatar'
            : null,
      });
    }
  }
}

/**
 * يستخرج كل الصور من الرسالة العادية ومن الرسائل المحوّلة (Discord Forwarded messageSnapshots)
 * سواء كانت مرفقات أو إمبدات أو Components V2 أو روابط صور مباشرة.
 */
function extractImagesFromMessage(msg) {
  if (!msg) return [];
  const results = [];
  const seen = new Set();

  const pushImage = (item) => {
    if (!item || !item.url) return;
    const key = normalizeImageDedupKey(item.url);
    if (!key || seen.has(key)) return;
    seen.add(key);
    results.push(item);
  };

  // الرسالة نفسها
  extractImagesFromSourceObject(msg, pushImage);

  // الرسائل المحوّلة (Forward من الخاص أو أي روم آخر)
  if (msg.messageSnapshots && typeof msg.messageSnapshots.values === 'function') {
    for (const snapshot of msg.messageSnapshots.values()) {
      extractImagesFromSourceObject(snapshot, pushImage);
    }
  }

  return results;
}

function getAttachmentRole(att) {
  if (att && att.width > 0 && att.height > 0) {
    const ratio = att.width / att.height;
    return ratio >= 1.25 ? 'banner' : 'avatar';
  }
  if (att?.hintRole === 'banner' || att?.hintRole === 'avatar') {
    return att.hintRole;
  }
  return 'avatar';
}

/**
 * يفرّق تلقائياً بين صورة البنر وصورة الافاتار من أبعاد الصور المرسلة:
 * - عند إرسال صورتين: الأعرض نسبةً (عرض/ارتفاع) توضع في البنر والأخرى في الافاتار.
 * - عند إرسال صورة واحدة: إذا كانت عرضية (نسبة >= 1.25) توضع في البنر وإلا في الافاتار.
 */
function classifyImageAttachments(attachments) {
  const images = attachments.slice(0, 2);
  if (images.length === 0) return { bannerAtt: null, avatarAtt: null };

  if (images.length === 1) {
    const img = images[0];
    return getAttachmentRole(img) === 'banner'
      ? { bannerAtt: img, avatarAtt: null }
      : { bannerAtt: null, avatarAtt: img };
  }

  const [first, second] = images;
  const r1 = first.width > 0 && first.height > 0 ? first.width / first.height : first.hintRole === 'banner' ? 1.8 : 1.0;
  const r2 = second.width > 0 && second.height > 0 ? second.width / second.height : second.hintRole === 'banner' ? 1.8 : 1.0;

  return r1 >= r2
    ? { bannerAtt: first, avatarAtt: second }
    : { bannerAtt: second, avatarAtt: first };
}

/**
 * تجميع رسائل الروم بترتيبها الزمني (من الأقدم للأحدث):
 * - إذا كانت الرسالة فيها صورتان تُعالج معاً مباشرة.
 * - إذا كانت الرسالة فردية (افاتار) والتي تليها مباشرة فردية (بنر) — أو العكس —
 *   يدمجهما البوت تلقائياً في إمبد واحد بناءً على المقاسات.
 */
function groupChannelImageMessages(messagesChronological, processedSet) {
  const imageMessages = [];
  for (const msg of messagesChronological) {
    if (!msg || msg.author?.bot) continue;
    if (processedSet.has(msg.id)) continue;
    const imgs = extractImagesFromMessage(msg);
    if (imgs.length === 0) continue;
    imageMessages.push({ msg, imgs });
  }

  const groups = [];
  let i = 0;
  while (i < imageMessages.length) {
    const curr = imageMessages[i];

    if (curr.imgs.length >= 2) {
      const { bannerAtt, avatarAtt } = classifyImageAttachments(curr.imgs);
      groups.push({
        bannerAtt,
        avatarAtt,
        executorId: curr.msg.author.id,
        sourceIds: [curr.msg.id],
      });
      i += 1;
      continue;
    }

    const currAtt = curr.imgs[0];
    const currRole = getAttachmentRole(currAtt);

    if (i + 1 < imageMessages.length && imageMessages[i + 1].imgs.length === 1) {
      const next = imageMessages[i + 1];
      const nextAtt = next.imgs[0];
      const nextRole = getAttachmentRole(nextAtt);

      if (currRole !== nextRole) {
        groups.push({
          bannerAtt: currRole === 'banner' ? currAtt : nextAtt,
          avatarAtt: currRole === 'avatar' ? currAtt : nextAtt,
          executorId: curr.msg.author.id,
          sourceIds: [curr.msg.id, next.msg.id],
        });
        i += 2;
        continue;
      }
    }

    groups.push({
      bannerAtt: currRole === 'banner' ? currAtt : null,
      avatarAtt: currRole === 'avatar' ? currAtt : null,
      executorId: curr.msg.author.id,
      sourceIds: [curr.msg.id],
    });
    i += 1;
  }

  return groups;
}

async function upgradePermanentDownloadNow() {
  // التخزين الدائم يتم الآن مباشرة في مخزن ديسكورد قبل الإرسال — لا حاجة لأي روابط خارجية قد تنتهي
}

function upgradePermanentDownloadInBackground() {}

let activeSyncState = { running: false, stopRequested: false };

async function fetchAllChannelMessages(channel, maxMessages = 3000) {
  const all = [];
  let beforeId = undefined;

  while (all.length < maxMessages) {
    const batch = await channel.messages.fetch({
      limit: 100,
      ...(beforeId ? { before: beforeId } : {}),
    });
    if (batch.size === 0) break;
    const arr = Array.from(batch.values());
    all.push(...arr);
    beforeId = arr[arr.length - 1].id;
    if (batch.size < 100) break;
    await new Promise((r) => setTimeout(r, 350));
  }

  // ترتيب زمني من الأقدم إلى الأحدث
  all.sort((a, b) => a.createdTimestamp - b.createdTimestamp);
  return all;
}

async function runChannelBatchSync(channel, maxEmbeds = null) {
  if (activeSyncState.running) {
    return { alreadyRunning: true, created: 0, total: 0 };
  }

  activeSyncState = { running: true, stopRequested: false };
  let created = 0;
  let failed = 0;

  try {
    console.log(`[sync] بدء فحص رسائل الروم ${channel.id} ...`);
    const allMessages = await fetchAllChannelMessages(channel);
    const processedSet = readProcessedSet();
    let groups = groupChannelImageMessages(allMessages, processedSet);

    if (maxEmbeds && maxEmbeds > 0) {
      groups = groups.slice(0, maxEmbeds);
    }

    const total = groups.length;
    console.log(`[sync] تم العثور على ${total} إمبد جاهز للتحويل (بدون حذف أي رسالة قديمة).`);

    for (let idx = 0; idx < total; idx++) {
      if (activeSyncState.stopRequested) {
        console.log(`[sync] تم إيقاف التصفية يدوياً عند ${created}/${total}.`);
        break;
      }

      const g = groups[idx];
      try {
        console.log(
          `[sync] (${idx + 1}/${total}) تحويل ${g.bannerAtt && g.avatarAtt ? 'افاتار + بنر' : g.bannerAtt ? 'بنر' : 'افاتار'}...`
        );
        const job = await buildEmbedJob({
          bannerAtt: g.bannerAtt,
          avatarAtt: g.avatarAtt,
          executorId: g.executorId,
          channel,
        });
        await channel.send(job.payload);
        markMessagesProcessed(g.sourceIds);
        created += 1;
      } catch (itemErr) {
        failed += 1;
        console.error(`[sync] تعذر تحويل العنصر ${idx + 1}:`, itemErr.message);
      }

      // فاصل زمني هادئ لتفادي Rate Limit ديسكورد وتخفيف الضغط على الاستضافة
      await new Promise((r) => setTimeout(r, 1500));
    }

    console.log(`[sync] اكتملت التصفية: نجح ${created} من ${total} (فشل ${failed}).`);
    return { alreadyRunning: false, created, total, failed, stopped: activeSyncState.stopRequested };
  } finally {
    activeSyncState.running = false;
    activeSyncState.stopRequested = false;
  }
}

let tgSyncState = { running: false, stopRequested: false };

async function fetchTelegramPublicPage(username, beforeId = null) {
  const cleanUser = normalizeTelegramUsername(username);
  if (!cleanUser) {
    return { ok: false, error: 'اسم قناة تلقرام غير صالح.' };
  }

  const url = beforeId
    ? `https://t.me/s/${encodeURIComponent(cleanUser)}?before=${beforeId}`
    : `https://t.me/s/${encodeURIComponent(cleanUser)}`;

  const res = await fetch(url, {
    headers: {
      'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
    },
    redirect: 'follow',
    signal: AbortSignal.timeout(12000),
  });

  if (!res.ok) {
    return { ok: false, error: `تعذر فتح قناة تلقرام (HTTP ${res.status}).` };
  }

  const finalUrl = res.url || '';
  const html = await res.text();
  if (!finalUrl.includes('/s/') || !html.includes('tgme_widget_message')) {
    return {
      ok: false,
      error: `لم يتم العثور على قناة تلقرام عامة باليوزر \`@${cleanUser}\` (تأكد من نسخ اليوزر الصحيح من رابط \`t.me/...\`، فاليوزر لا يبدأ بـ \`_\` ويجب أن يكون 5 أحرف على الأقل).`,
    };
  }

  const titleMatch = html.match(/<div class="tgme_channel_info_header_title"[^>]*>([\s\S]*?)<\/div>/);
  const title = titleMatch ? titleMatch[1].replace(/<[^>]+>/g, '').trim() : `@${cleanUser}`;

  const posts = [];
  const blocks = html.split('data-post="');
  for (let i = 1; i < blocks.length; i++) {
    const block = blocks[i];
    const postKey = block.slice(0, block.indexOf('"'));
    const idStr = postKey.split('/').pop();
    const id = Number.parseInt(idStr || '', 10);
    if (!Number.isFinite(id) || id <= 0) continue;

    // استخراج كل صور الخلفيات داخل المنشور (فردية أو ألبوم صور)
    const imgUrls = [];
    const seenUrls = new Set();
    const photoRegex =
      /tgme_widget_message_photo_wrap[^>]*style="[^"]*background-image:url\(['"]?([^'")]+)['"]?\)/g;
    let m;
    while ((m = photoRegex.exec(block)) !== null) {
      const imgUrl = m[1].replace(/&amp;/g, '&');
      if (imgUrl.startsWith('http') && !seenUrls.has(imgUrl)) {
        seenUrls.add(imgUrl);
        imgUrls.push(imgUrl);
      }
    }

    if (imgUrls.length > 0) {
      posts.push({ id, key: postKey, images: imgUrls });
    }
  }

  posts.sort((a, b) => a.id - b.id);
  const beforeMatch = html.match(/data-before="(\d+)"|href="\/s\/[^"?]+\?before=(\d+)"/);
  const prevBeforeId = beforeMatch ? Number.parseInt(beforeMatch[1] || beforeMatch[2], 10) : null;

  return { ok: true, username: cleanUser, title, posts, prevBeforeId };
}

async function sendTelegramPostAsDirectImages(discordChannel, post) {
  const files = [];
  for (let i = 0; i < post.images.length; i++) {
    const imgUrl = post.images[i];
    try {
      const buf = await fetchBuffer(imgUrl, 15000);
      const ext = isPngBuffer(buf) ? 'png' : isGifBuffer(buf) ? 'gif' : 'jpg';
      files.push(new AttachmentBuilder(buf, { name: `wallpaper-${post.id}-${i + 1}.${ext}` }));
    } catch (err) {
      console.warn(`[tg] تعذر تحميل صورة من المنشور ${post.id}:`, err.message);
    }
  }

  if (files.length === 0) return 0;

  // إرسال مباشر كصور نظيفة بدون إمبد (بحد أقصى 4 صور في الرسالة الواحدة)
  for (let start = 0; start < files.length; start += 4) {
    const chunk = files.slice(start, start + 4);
    await discordChannel.send({ files: chunk });
    if (start + 4 < files.length) {
      await new Promise((r) => setTimeout(r, 800));
    }
  }

  return files.length;
}

async function runTelegramBackfill(discordChannel, username, maxPosts = 50) {
  if (tgSyncState.running) {
    return { alreadyRunning: true, sentPosts: 0, sentImages: 0 };
  }

  tgSyncState = { running: true, stopRequested: false };
  let sentPosts = 0;
  let sentImages = 0;

  try {
    const cleanUser = normalizeTelegramUsername(username);
    const sentSet = getTgSentSet(cleanUser);
    const collected = [];
    const seenIds = new Set();
    let beforeId = null;
    let pageCount = 0;
    const maxPages = Math.min(40, Math.ceil((maxPosts || 50) / 8) + 3);

    while (collected.length < maxPosts && pageCount < maxPages) {
      const page = await fetchTelegramPublicPage(cleanUser, beforeId);
      if (!page.ok) {
        if (pageCount === 0) return { ok: false, error: page.error, sentPosts: 0, sentImages: 0 };
        break;
      }

      let addedThisPage = 0;
      // نجمع الأحدث فالأقدم ثم نرتبهم لاحقاً
      for (let i = page.posts.length - 1; i >= 0; i--) {
        const p = page.posts[i];
        if (seenIds.has(p.id) || sentSet.has(p.id)) continue;
        seenIds.add(p.id);
        collected.push(p);
        addedThisPage += 1;
        if (collected.length >= maxPosts) break;
      }

      pageCount += 1;
      if (!page.prevBeforeId || page.prevBeforeId === beforeId || addedThisPage === 0) {
        if (!page.prevBeforeId || page.prevBeforeId === beforeId) break;
      }
      beforeId = page.prevBeforeId;
      await new Promise((r) => setTimeout(r, 500));
    }

    // نشر بترتيب زمني مرتب (من الأقدم إلى الأحدث ضمن الدفعة)
    collected.sort((a, b) => a.id - b.id);
    console.log(`[tg] بدء إرسال ${collected.length} منشور خلفيات من @${cleanUser} إلى ${discordChannel.id}...`);

    for (const post of collected) {
      if (tgSyncState.stopRequested) {
        console.log(`[tg] تم إيقاف سحب خلفيات تلقرام يدوياً عند ${sentPosts}/${collected.length}.`);
        break;
      }
      try {
        const count = await sendTelegramPostAsDirectImages(discordChannel, post);
        if (count > 0) {
          markTgPostsSent(cleanUser, [post.id]);
          sentPosts += 1;
          sentImages += count;
        }
      } catch (postErr) {
        console.warn(`[tg] تعذر إرسال المنشور ${post.id}:`, postErr.message);
      }
      await new Promise((r) => setTimeout(r, 1200));
    }

    console.log(`[tg] اكتمل السحب من @${cleanUser}: ${sentPosts} منشور (${sentImages} صورة مباشرة).`);
    return {
      ok: true,
      alreadyRunning: false,
      sentPosts,
      sentImages,
      totalFound: collected.length,
      stopped: tgSyncState.stopRequested,
    };
  } finally {
    tgSyncState.running = false;
    tgSyncState.stopRequested = false;
  }
}

let tgPollTimer = null;
async function pollTelegramForNewWallpapers() {
  if (tgSyncState.running) return;
  const tgCfg = getTelegramBridgeConfig();
  if (!tgCfg.enabled || !tgCfg.channelUsername || !tgCfg.discordChannelId) return;

  try {
    const page = await fetchTelegramPublicPage(tgCfg.channelUsername);
    if (!page.ok || page.posts.length === 0) return;

    const sentSet = getTgSentSet(tgCfg.channelUsername);
    // في أول تشغيل بدون سجل سابق، نسجل آخر المنشورات الحالية كنقطة بداية حتى لا يكرر القديم تلقائياً
    // (والقديم يُسحب بالطلب عبر !tgsync أو /tg)
    if (sentSet.size === 0) {
      markTgPostsSent(
        tgCfg.channelUsername,
        page.posts.map((p) => p.id)
      );
      console.log(
        `[tg] تم تفعيل المتابعة التلقائية لقناة @${tgCfg.channelUsername} (أي خلفية جديدة ستُرسل فوراً إلى ${tgCfg.discordChannelId}).`
      );
      return;
    }

    const newPosts = page.posts.filter((p) => !sentSet.has(p.id));
    if (newPosts.length === 0) return;

    const targetChannel = await client.channels.fetch(tgCfg.discordChannelId).catch(() => null);
    if (!targetChannel || typeof targetChannel.send !== 'function') return;

    console.log(`[tg] تم رصد ${newPosts.length} خلفية جديدة في @${tgCfg.channelUsername}!`);
    for (const post of newPosts) {
      try {
        const count = await sendTelegramPostAsDirectImages(targetChannel, post);
        if (count > 0) {
          markTgPostsSent(tgCfg.channelUsername, [post.id]);
        }
      } catch (err) {
        console.warn(`[tg] تعذر نشر الخلفية الجديدة ${post.id}:`, err.message);
      }
      await new Promise((r) => setTimeout(r, 1200));
    }
  } catch (err) {
    console.warn('[tg] تنبيه أثناء فحص قناة تلقرام:', err.message);
  }
}

function startTelegramPoller() {
  if (tgPollTimer) clearInterval(tgPollTimer);
  const tgCfg = getTelegramBridgeConfig();
  if (!tgCfg.enabled) return;

  const intervalMs = tgCfg.pollIntervalSeconds * 1000;
  if (tgCfg.channelUsername) {
    console.log(
      `[tg] جسر تلقرام جاهز: @${tgCfg.channelUsername} -> الروم ${tgCfg.discordChannelId} (فحص كل ${tgCfg.pollIntervalSeconds} ثانية)`
    );
    setTimeout(() => pollTelegramForNewWallpapers().catch(() => {}), 8000);
  }
  tgPollTimer = setInterval(() => {
    pollTelegramForNewWallpapers().catch(() => {});
  }, intervalMs);
}

function cleanupTempFilesOnStartup() {
  // تنظيف ملفات ZIP المؤقتة القديمة في /tmp فقط (لا نحذف data/uploads أبداً حتى تبقى ملفات التحميل والمعاينة محفوظة)
  try {
    const tmpDir = os.tmpdir();
    for (const name of fs.readdirSync(tmpDir)) {
      if (name.startsWith('barq-zip-') && name.endsWith('.zip')) {
        fs.unlinkSync(path.join(tmpDir, name));
      }
    }
  } catch {
    // ignore
  }
}

let zipBlastState = { running: false, stopRequested: false };

function isValidWallpaperZipEntry(rawName, uncompSize, method) {
  const baseName = rawName.split('/').pop() || '';
  const lowerPath = rawName.toLowerCase();
  const lowerBase = baseName.toLowerCase();

  if (
    !baseName ||
    rawName.endsWith('/') ||
    lowerPath.includes('__macosx/') ||
    lowerBase.startsWith('._') ||
    lowerBase.includes('_thumb.') ||
    (uncompSize > 0 && uncompSize > 9_500_000) ||
    (method !== 0 && method !== 8)
  ) {
    return false;
  }

  return /\.(png|jpe?g|jfif|webp|gif)$/i.test(lowerBase);
}

async function tryOpenRangeZipSource(downloadUrl) {
  try {
    const probe = await fetch(downloadUrl, {
      headers: {
        'User-Agent': 'Mozilla/5.0',
        Range: 'bytes=0-1',
      },
      redirect: 'follow',
      signal: AbortSignal.timeout(15000),
    });

    if (probe.status === 206) {
      const contentRange = probe.headers.get('content-range') || '';
      const totalMatch = contentRange.match(/\/(\d+)$/);
      const totalSize = totalMatch ? Number(totalMatch[1]) : 0;
      const resolvedUrl = probe.url || downloadUrl;
      await probe.body?.cancel?.().catch(() => {});

      if (Number.isFinite(totalSize) && totalSize >= 22) {
        console.log(
          `[zip-blast] وضع القراءة الخفيفة (HTTP Range) جاهز — حجم الملف ${(totalSize / 1024 / 1024).toFixed(1)}MB (صفر قرص / ~10MB رام).`
        );
        return {
          mode: 'range',
          size: totalSize,
          async readSlice(offset, length) {
            if (length <= 0) return Buffer.alloc(0);
            const end = Math.min(totalSize - 1, offset + length - 1);
            const res = await fetch(resolvedUrl, {
              headers: {
                'User-Agent': 'Mozilla/5.0',
                Range: `bytes=${offset}-${end}`,
              },
              signal: AbortSignal.timeout(25000),
            });
            if (res.status !== 206 && res.status !== 200) {
              throw new Error(`فشل قراءة جزء من الملف (${res.status})`);
            }
            return Buffer.from(await res.arrayBuffer());
          },
          close() {},
        };
      }
    } else {
      await probe.body?.cancel?.().catch(() => {});
    }
  } catch (probeErr) {
    console.warn('[zip-blast] الرابط لا يدعم HTTP Range، سيتم استخدام التدفق المباشر بدون قرص:', probeErr.message);
  }
  return null;
}

async function parseZipImageEntriesFromSource(source) {
  if (!source || source.size < 22) return [];

  const tailLen = Math.min(source.size, 65557);
  const tailStart = source.size - tailLen;
  const tailBuf = await source.readSlice(tailStart, tailLen);

  let eocdPos = -1;
  for (let i = tailBuf.length - 22; i >= 0; i--) {
    if (tailBuf.readUInt32LE(i) === 0x06054b50) {
      eocdPos = i;
      break;
    }
  }
  if (eocdPos === -1) return [];

  const totalEntries = tailBuf.readUInt16LE(eocdPos + 10);
  const cdSize = tailBuf.readUInt32LE(eocdPos + 12);
  const cdOffset = tailBuf.readUInt32LE(eocdPos + 16);

  if (cdSize <= 0 || cdSize > 32 * 1024 * 1024 || cdOffset + cdSize > source.size) {
    return [];
  }

  const cdBuf = await source.readSlice(cdOffset, cdSize);
  const entries = [];
  let pos = 0;

  for (let i = 0; i < totalEntries && pos + 46 <= cdBuf.length; i++) {
    if (cdBuf.readUInt32LE(pos) !== 0x02014b50) break;
    const method = cdBuf.readUInt16LE(pos + 10);
    const compSize = cdBuf.readUInt32LE(pos + 20);
    const uncompSize = cdBuf.readUInt32LE(pos + 24);
    const nameLen = cdBuf.readUInt16LE(pos + 28);
    const extraLen = cdBuf.readUInt16LE(pos + 30);
    const commentLen = cdBuf.readUInt16LE(pos + 32);
    const localHeaderOffset = cdBuf.readUInt32LE(pos + 42);
    const rawName = cdBuf.subarray(pos + 46, pos + 46 + nameLen).toString('utf8');
    pos += 46 + nameLen + extraLen + commentLen;

    if (!isValidWallpaperZipEntry(rawName, uncompSize, method) || uncompSize <= 0) continue;

    entries.push({
      rawName,
      baseName: rawName.split('/').pop() || 'wallpaper.jpg',
      nameLen,
      method,
      compSize,
      uncompSize,
      localHeaderOffset,
    });
  }

  entries.sort((a, b) => a.rawName.localeCompare(b.rawName, undefined, { numeric: true }));
  return entries;
}

async function readSingleZipEntryImage(source, entry) {
  const prefetchLen = 30 + entry.nameLen + 256 + entry.compSize;
  const chunk = await source.readSlice(entry.localHeaderOffset, prefetchLen);
  if (chunk.length < 30 || chunk.readUInt32LE(0) !== 0x04034b50) return null;

  const lNameLen = chunk.readUInt16LE(26);
  const lExtraLen = chunk.readUInt16LE(28);
  const relStart = 30 + lNameLen + lExtraLen;

  let compSlice;
  if (relStart + entry.compSize <= chunk.length) {
    compSlice = chunk.subarray(relStart, relStart + entry.compSize);
  } else {
    compSlice = await source.readSlice(entry.localHeaderOffset + relStart, entry.compSize);
  }

  if (entry.method === 0) return Buffer.from(compSlice);
  if (entry.method === 8) return zlib.inflateRawSync(compSlice);
  return null;
}

/**
 * قارئ ZIP بالتدفق الشبكي المباشر بدون كتابة أي بايت على القرص (0 bytes disk / ~15MB RAM)
 * يُستخدم تلقائياً إذا كان موقع الرفع لا يدعم HTTP Range.
 */
async function streamZipWallpapersZeroDisk(targetChannel, downloadUrl) {
  const connectCtrl = new AbortController();
  const connectTimer = setTimeout(() => connectCtrl.abort(), 30000);
  let res;
  try {
    res = await fetch(downloadUrl, {
      headers: { 'User-Agent': 'Mozilla/5.0' },
      redirect: 'follow',
      signal: connectCtrl.signal,
    });
  } finally {
    clearTimeout(connectTimer);
  }
  if (!res.ok || !res.body) {
    throw new Error(`تعذر فتح رابط ملف الـ ZIP (${res.status})`);
  }

  const ct = (res.headers.get('content-type') || '').toLowerCase();
  if (ct.includes('text/html')) {
    await res.body.cancel().catch(() => {});
    throw new Error(
      'الرابط يرجّع صفحة ويب HTML وليس ملف `.zip` مباشر! ارفع الملف على `https://pone.rs` وانسخ الرابط المباشر منه.'
    );
  }

  const reader = res.body.getReader();
  let buf = Buffer.alloc(0);
  let eof = false;

  async function ensureBytes(n) {
    while (buf.length < n && !eof) {
      const { value, done } = await reader.read();
      if (done) {
        eof = true;
        break;
      }
      if (value && value.length > 0) {
        buf = buf.length === 0 ? Buffer.from(value) : Buffer.concat([buf, Buffer.from(value)]);
      }
    }
    return buf.length >= n;
  }

  async function skipBytes(n) {
    let remaining = n;
    while (remaining > 0) {
      if (buf.length >= remaining) {
        buf = buf.length > remaining ? Buffer.from(buf.subarray(remaining)) : Buffer.alloc(0);
        return true;
      }
      remaining -= buf.length;
      buf = Buffer.alloc(0);
      if (eof) return false;
      const { value, done } = await reader.read();
      if (done) {
        eof = true;
        return false;
      }
      if (value && value.length > 0) {
        buf = Buffer.from(value);
      }
    }
    return true;
  }

  let sent = 0;
  let failed = 0;
  let totalSeen = 0;

  try {
    console.log('[zip-blast] بدء النشر المباشر بالتدفق (صفر مساحة قرص)...');
    while (await ensureBytes(4)) {
      if (zipBlastState.stopRequested) {
        console.log(`[zip-blast] تم إيقاف النشر يدوياً عند ${sent}.`);
        break;
      }

      const sig = buf.readUInt32LE(0);
      if (sig === 0x02014b50 || sig === 0x06054b50) {
        // وصلنا لنهاية الملفات (Central Directory)
        break;
      }
      if (sig !== 0x04034b50) {
        // تجاوز أي Data Descriptor أو بايتات زائدة حتى التوقيع التالي
        const nextIdx = buf.indexOf(Buffer.from([0x50, 0x4b, 0x03, 0x04]), 1);
        if (nextIdx !== -1) {
          buf = Buffer.from(buf.subarray(nextIdx));
          continue;
        }
        const cdIdx = buf.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]), 1);
        if (cdIdx !== -1) break;
        if (!(await skipBytes(Math.max(1, buf.length - 3)))) break;
        continue;
      }

      if (!(await ensureBytes(30))) break;
      const flags = buf.readUInt16LE(6);
      const method = buf.readUInt16LE(8);
      const compSize = buf.readUInt32LE(18);
      const uncompSize = buf.readUInt32LE(22);
      const nameLen = buf.readUInt16LE(26);
      const extraLen = buf.readUInt16LE(28);

      if (!(await ensureBytes(30 + nameLen + extraLen))) break;
      const rawName = buf.subarray(30, 30 + nameLen).toString('utf8');
      const headerLen = 30 + nameLen + extraLen;
      buf = buf.length > headerLen ? Buffer.from(buf.subarray(headerLen)) : Buffer.alloc(0);

      const hasDataDescriptor = (flags & 0x08) !== 0 && compSize === 0;
      if (hasDataDescriptor) {
        throw new Error(
          'هذا الملف يحتاج رابط يدعم القراءة الجزئية (HTTP Range). ارفعه على `https://pone.rs` وراح ينفتح فوراً بدون مساحة قرص!'
        );
      }

      const wantImage = isValidWallpaperZipEntry(rawName, uncompSize, method) && compSize > 0 && compSize <= 10_000_000;
      if (!wantImage) {
        if (!(await skipBytes(compSize))) break;
        continue;
      }

      totalSeen += 1;
      if (!(await ensureBytes(compSize))) break;
      const compSlice = Buffer.from(buf.subarray(0, compSize));
      buf = buf.length > compSize ? Buffer.from(buf.subarray(compSize)) : Buffer.alloc(0);

      try {
        const imgData = method === 0 ? compSlice : zlib.inflateRawSync(compSlice);
        if (imgData && imgData.length > 0 && imgData.length <= 9_500_000) {
          const baseName = rawName.split('/').pop() || 'wallpaper.jpg';
          const safeExt = (baseName.split('.').pop() || 'jpg').toLowerCase().replace('jfif', 'jpg');
          const att = new AttachmentBuilder(imgData, { name: `wallpaper-${sent + 1}.${safeExt}` });
          await targetChannel.send({ files: [att] });
          sent += 1;
        }
      } catch (imgErr) {
        failed += 1;
        console.warn(`[zip-blast] تعذر نشر الصورة ${rawName}:`, imgErr.message);
      }

      await new Promise((r) => setTimeout(r, 1100));
    }
  } finally {
    await reader.cancel().catch(() => {});
  }

  return { ok: sent > 0 || totalSeen > 0, alreadyRunning: false, sent, total: totalSeen, failed, stopped: zipBlastState.stopRequested };
}

function normalizeDirectZipDownloadUrl(rawUrl) {
  const cleaned = rawUrl.trim().replace(/^<|>$/g, '');
  // روابط Google Drive الكبيرة (>100MB) تستخدم drive.usercontent.google.com مع confirm=t لتجاوز صفحة الفحص
  const gdrive =
    cleaned.match(/drive\.google\.com\/file\/d\/([a-zA-Z0-9_-]+)/i) ||
    cleaned.match(/drive\.google\.com\/open\?id=([a-zA-Z0-9_-]+)/i) ||
    cleaned.match(/drive\.google\.com\/uc\?.*id=([a-zA-Z0-9_-]+)/i);
  if (gdrive) {
    return `https://drive.usercontent.google.com/download?id=${gdrive[1]}&export=download&confirm=t`;
  }
  return cleaned;
}

async function runZipWallpaperBlast(targetChannel, zipUrl, sourceMessage = null) {
  if (zipBlastState.running) {
    return { alreadyRunning: true, sent: 0, total: 0 };
  }

  zipBlastState = { running: true, stopRequested: false };
  let sent = 0;
  let failed = 0;
  let source = null;

  try {
    const downloadUrl = normalizeDirectZipDownloadUrl(zipUrl);
    console.log(`[zip-blast] فتح ملف الصور بدون مساحة قرص: ${downloadUrl}`);
    source = await tryOpenRangeZipSource(downloadUrl);

    if (!source) {
      const streamRes = await streamZipWallpapersZeroDisk(targetChannel, downloadUrl);
      if (sourceMessage) {
        await deleteSourceMessagesReliably(sourceMessage.channel, [sourceMessage]);
      }
      console.log(`[zip-blast] اكتمل النشر بالتدفق: نجح ${streamRes.sent} من ${streamRes.total}.`);
      return streamRes;
    }

    const entries = await parseZipImageEntriesFromSource(source);
    if (entries.length === 0) {
      return {
        ok: false,
        error: 'ما لقيت صور صالحة داخل ملف الـ ZIP (تأكد أنه رابط تحميل مباشر لملف `.zip` حقيقي مثل رابط `https://u.pone.rs/...`).',
        sent: 0,
        total: 0,
      };
    }

    console.log(`[zip-blast] تم العثور على ${entries.length} صورة جاهزة للنشر في الروم ${targetChannel.id}...`);

    for (let i = 0; i < entries.length; i++) {
      if (zipBlastState.stopRequested) {
        console.log(`[zip-blast] تم إيقاف النشر يدوياً عند ${sent}/${entries.length}.`);
        break;
      }

      const entry = entries[i];
      try {
        const imgData = await readSingleZipEntryImage(source, entry);
        if (!imgData || imgData.length === 0) continue;
        const safeExt = (entry.baseName.split('.').pop() || 'jpg').toLowerCase().replace('jfif', 'jpg');
        const att = new AttachmentBuilder(imgData, { name: `wallpaper-${i + 1}.${safeExt}` });
        await targetChannel.send({ files: [att] });
        sent += 1;
      } catch (imgErr) {
        failed += 1;
        console.warn(`[zip-blast] تعذر نشر الصورة ${entry.baseName}:`, imgErr.message);
      }

      await new Promise((r) => setTimeout(r, 1100));
    }

    if (sourceMessage) {
      await deleteSourceMessagesReliably(sourceMessage.channel, [sourceMessage]);
    }

    console.log(`[zip-blast] اكتمل نشر الخلفيات: نجح ${sent} من ${entries.length} (فشل ${failed}).`);
    return { ok: true, alreadyRunning: false, sent, total: entries.length, failed, stopped: zipBlastState.stopRequested };
  } catch (err) {
    console.error('[zip-blast] خطأ أثناء معالجة ملف ZIP:', err.message);
    return { ok: false, error: `تعذر تحميل أو فك ملف الـ ZIP: ${err.message}`, sent, total: 0 };
  } finally {
    if (source) source.close();
    zipBlastState.running = false;
    zipBlastState.stopRequested = false;
  }
}

async function clearAllSlashCommands() {
  const clientId = client.application?.id || client.user.id;
  const rest = new REST({ version: '10' }).setToken(BOT_TOKEN);

  // حذف جميع أوامر السلاش العالمية
  await rest.put(Routes.applicationCommands(clientId), { body: [] }).catch(() => {});

  // حذف جميع أوامر السلاش الخاصة بكل سيرفر
  const guildIds = new Set(client.guilds.cache.keys());
  if (process.env.GUILD_ID) guildIds.add(process.env.GUILD_ID.trim());

  for (const guildId of guildIds) {
    await rest.put(Routes.applicationGuildCommands(clientId, guildId), { body: [] }).catch(() => {});
  }

  console.log(
    `[auth] تم حذف جميع أوامر السلاش من البوت بالكامل (${guildIds.size} سيرفر). الأوامر متاحة فقط لصاحب السيرفر أو رتبة ${ALLOWED_ROLE_ID}.`
  );
}

let repairState = { running: false, stopRequested: false };

function inspectEmbedForRepair(msg) {
  if (!msg || msg.author?.id !== client.user?.id) return null;
  const comps = Array.isArray(msg.components) ? msg.components : [];
  if (comps.length === 0) return null;

  let downloadBtn = null;
  let previewBtn = null;
  let executorId = null;
  let mediaUrl = null;

  const stack = comps.map((c) => (typeof c?.toJSON === 'function' ? c.toJSON() : c));
  while (stack.length > 0) {
    const node = stack.pop();
    if (!node || typeof node !== 'object') continue;

    if (typeof node.content === 'string' && !executorId) {
      const m = node.content.match(/<@!?(\d+)>/);
      if (m) executorId = m[1];
    }

    if (Array.isArray(node.items) && !mediaUrl) {
      for (const item of node.items) {
        const u = item?.media?.url || item?.media?.proxy_url;
        if (typeof u === 'string' && u.startsWith('http')) {
          mediaUrl = u;
          break;
        }
      }
    }

    if (node.type === 2) {
      const cid = typeof node.custom_id === 'string' ? node.custom_id : '';
      const url = typeof node.url === 'string' ? node.url : '';
      if (cid.startsWith('barq_pv:')) {
        previewBtn = node;
      } else if (cid.startsWith('barq_dl:') || node.style === ButtonStyle.Link || url) {
        downloadBtn = node;
      }
    }

    if (Array.isArray(node.components)) {
      for (const child of node.components) stack.push(child);
    }
  }

  if (!previewBtn && !downloadBtn) return null;

  const pvCid = typeof previewBtn?.custom_id === 'string' ? previewBtn.custom_id : '';
  const dlCid = typeof downloadBtn?.custom_id === 'string' ? downloadBtn.custom_id : '';

  const refCid = pvCid || dlCid;
  const payloadPart = refCid.includes(':') ? refCid.slice(refCid.indexOf(':') + 1) : '';
  const [existingPostId, legacyToken] = payloadPart.split('|');
  const postId = existingPostId || crypto.randomBytes(6).toString('hex');

  const localCheck = loadLocalFilesForPost(postId);
  const hasCleanLocalButtons =
    dlCid === `barq_dl:${postId}` &&
    pvCid === `barq_pv:${postId}` &&
    (Boolean(localCheck.zipFile) || localCheck.files.length > 0);

  if (hasCleanLocalButtons) {
    return { needsRepair: false };
  }

  const legacyUrl =
    (typeof downloadBtn?.url === 'string' && downloadBtn.url.startsWith('http')
      ? downloadBtn.url
      : null) || decodePermanentToken(legacyToken);

  const directAtt = Array.from(msg.attachments?.values?.() || []).find(
    (a) => /\.(png|gif|jpe?g|webp)$/i.test(a.name || '') || (a.contentType || '').startsWith('image/')
  );

  return {
    needsRepair: true,
    postId,
    legacyToken: legacyToken || '',
    legacyUrl,
    executorId: executorId || client.user.id,
    previewFilename: directAtt?.name || null,
    previewUrl: directAtt?.url || mediaUrl || null,
    hasAttachments: msg.attachments?.size > 0,
  };
}

async function repairOldEmbedsInChannel(channel, { silent = false } = {}) {
  if (!channel || !channel.isTextBased?.()) {
    return { ok: false, repaired: 0, restoredOriginal: 0, restoredPreview: 0, skipped: 0, failed: 0 };
  }
  if (repairState.running) {
    return { alreadyRunning: true, repaired: 0, restoredOriginal: 0, restoredPreview: 0, skipped: 0, failed: 0 };
  }

  repairState = { running: true, stopRequested: false };
  let repaired = 0;
  let restoredOriginal = 0;
  let restoredPreview = 0;
  let skipped = 0;
  let failed = 0;

  try {
    if (!silent) console.log(`[repair] بدء فحص المنشورات القديمة في الروم ${channel.id}...`);
    const allMessages = await fetchAllChannelMessages(channel, 3000);
    const targets = [];

    for (const msg of allMessages) {
      const info = inspectEmbedForRepair(msg);
      if (!info) continue;
      if (!info.needsRepair) {
        skipped += 1;
        continue;
      }
      targets.push({ msg, info });
    }

    if (targets.length === 0) {
      console.log(`[repair] جميع المنشورات (${skipped}) محفوظة بالفعل في داتا البوت ولا تحتاج إصلاح.`);
      return { ok: true, repaired: 0, restoredOriginal: 0, restoredPreview: 0, skipped, failed: 0 };
    }

    console.log(
      `[repair] تم العثور على ${targets.length} منشور قديم سيتم حفظه في مجلد data وإصلاح أزراره...`
    );

    for (let i = 0; i < targets.length; i++) {
      if (repairState.stopRequested) {
        console.log(`[repair] تم إيقاف الإصلاح يدوياً عند ${repaired}/${targets.length}.`);
        break;
      }

      const { msg, info } = targets[i];
      try {
        const local = loadLocalFilesForPost(info.postId);
        let zipBuffer = null;
        let isOriginal = false;
        let savedFiles = local.files;

        // 1) استعادة الأصل من مجلد data/uploads إن كان موجوداً
        if (local.zipFile && fs.existsSync(local.zipFile)) {
          zipBuffer = fs.readFileSync(local.zipFile);
          isOriginal = true;
        } else if (local.files.length > 0) {
          zipBuffer = createUtf8ZipBuffer(
            local.files.map((f) => ({ name: f.renamedName, data: fs.readFileSync(f.localFile) }))
          );
          isOriginal = true;
        }

        // 2) محاولة استعادة الأصل من الرابط الخارجي السابق إن كان ما زال شغالاً
        if (!zipBuffer && info.legacyUrl) {
          try {
            const candidateZip = await fetchBuffer(info.legacyUrl, 10000);
            const entries = extractUtf8ZipBuffer(candidateZip);
            if (entries.length > 0) {
              zipBuffer = candidateZip;
              isOriginal = true;
            }
          } catch {
            // الرابط الخارجي انتهى/محذوف (404)
          }
        }

        // 3) إذا كان الرابط الخارجي محذوفاً والملف غير موجود محلياً، نستخرج الافاتار والبنر من صورة القالب ونحفظهما في data
        if (!zipBuffer && info.previewUrl) {
          const previewBuf = await fetchBuffer(info.previewUrl, 15000);
          if (previewBuf && previewBuf.length > 0) {
            const extractedPair = await extractAvatarAndBannerFromTemplateBuffer(previewBuf, {
              force: true,
              attUrl: info.previewUrl,
            });
            const entries = [];
            if (extractedPair?.bannerAtt?._cachedBuffer) {
              const ext = getExtension(extractedPair.bannerAtt.name, extractedPair.bannerAtt.contentType);
              entries.push({
                name: `${config.naming.bannerPrefix}.${ext}`,
                data: extractedPair.bannerAtt._cachedBuffer,
              });
            }
            if (extractedPair?.avatarAtt?._cachedBuffer) {
              const ext = getExtension(extractedPair.avatarAtt.name, extractedPair.avatarAtt.contentType);
              entries.push({
                name: `${config.naming.avatarPrefix}.${ext}`,
                data: extractedPair.avatarAtt._cachedBuffer,
              });
            }
            if (entries.length > 0) {
              zipBuffer = createUtf8ZipBuffer(entries);
            }
          }
        }

        if (!zipBuffer || zipBuffer.length === 0) {
          failed += 1;
          continue;
        }

        // حفظ النسخة في مجلد data/uploads/<postId> وملف data/posts.json فقط
        const postFolder = path.join(UPLOADS_DIR, info.postId);
        fs.mkdirSync(postFolder, { recursive: true });
        const localZipPath = path.join(postFolder, 'barq-pack.zip');
        fs.writeFileSync(localZipPath, zipBuffer);

        if (savedFiles.length === 0) {
          const extracted = extractUtf8ZipBuffer(zipBuffer);
          savedFiles = extracted.map((entry, idx) => {
            const ext = (entry.name.split('.').pop() || 'png').toLowerCase();
            const localFile = path.join(postFolder, `file-${idx + 1}.${ext}`);
            fs.writeFileSync(localFile, entry.data);
            return { role: 'image', renamedName: entry.name, localFile };
          });
        }

        savePostRecord(info.postId, savedFiles, {
          zipFile: localZipPath,
        });

        const componentPreviewUrl =
          info.hasAttachments && info.previewFilename
            ? `attachment://${info.previewFilename}`
            : info.previewUrl;

        if (!componentPreviewUrl) {
          failed += 1;
          continue;
        }

        const editPayload = {
          flags: MessageFlags.IsComponentsV2,
          components: buildComponents({
            previewUrl: componentPreviewUrl,
            executorId: info.executorId,
            postId: info.postId,
          }),
          allowedMentions: { parse: [] },
        };
        if (info.hasAttachments) {
          editPayload.attachments = Array.from(msg.attachments.values());
        }

        await msg.edit(editPayload);
        repaired += 1;
        if (isOriginal) restoredOriginal += 1;
        else restoredPreview += 1;

        console.log(
          `[repair] (${repaired}/${targets.length}) تم حفظ المنشور ${msg.id} في data وإصلاح أزراره ✅`
        );
      } catch (itemErr) {
        failed += 1;
        console.warn(`[repair] تعذر إصلاح المنشور ${msg.id}:`, itemErr.message);
      }

      await new Promise((r) => setTimeout(r, 1100));
    }

    console.log(
      `[repair] اكتمل حفظ المنشورات القديمة في data: تم إصلاح ${repaired} (أصل كامل: ${restoredOriginal}، صورة المنشور: ${restoredPreview})، تخطي ${skipped}، فشل ${failed}.`
    );
    return {
      ok: true,
      repaired,
      restoredOriginal,
      restoredPreview,
      skipped,
      failed,
      stopped: repairState.stopRequested,
    };
  } finally {
    repairState.running = false;
    repairState.stopRequested = false;
  }
}

client.once('clientReady', async () => {
  console.log(`تم تشغيل ${config.botName} بنجاح: ${client.user.tag}`);
  cleanupTempFilesOnStartup();
  const envWatch = (process.env.WATCH_CHANNEL_ID || config.watchChannelId || '').trim();
  if (envWatch) {
    console.log(`[auto] الرصد التلقائي مفعّل للروم: ${envWatch}`);
  }
  startTelegramPoller();
  try {
    await clearAllSlashCommands();
  } catch (err) {
    console.error('تنبيه أثناء حذف أوامر السلاش:', err.message);
  }
});

client.on('guildCreate', async (guild) => {
  try {
    const clientId = client.application?.id || client.user.id;
    const rest = new REST({ version: '10' }).setToken(BOT_TOKEN);
    await rest.put(Routes.applicationGuildCommands(clientId, guild.id), { body: [] });
  } catch (err) {
    console.error('تنبيه أثناء تنظيف الأوامر في السيرفر الجديد:', err.message);
  }
});

client.on('error', (err) => {
  console.error('[discord error]', err.message);
});

client.on('shardError', (err) => {
  console.error('[shard error]', err.message);
});

// مخزن مؤقت لمدة 5 ثوانٍ لدمج الرسالة الفردية (افاتار) مع الرسالة التالية لها مباشرة (بنر)
const pendingSingleUploads = new Map();
// طابور تسلسلي لكل روم يمنع التضارب عند تحويل عدة رسائل متتالية بسرعة ويضمن عدم نسيان أي حذف
const liveChannelQueues = new Map();

function enqueueLiveChannelTask(channelId, taskFn) {
  const prev = liveChannelQueues.get(channelId) || Promise.resolve();
  const next = prev
    .catch(() => {})
    .then(taskFn)
    .catch((err) => {
      console.error('[auto] خطأ أثناء تنفيذ مهمة النشر المباشر:', err);
    });
  liveChannelQueues.set(channelId, next);
  return next;
}

async function deleteSourceMessagesReliably(channel, sourceMessages) {
  if (!Array.isArray(sourceMessages) || sourceMessages.length === 0) return;

  for (const m of sourceMessages) {
    if (!m?.id) continue;
    let deleted = false;

    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        if (attempt === 1 && typeof m.delete === 'function') {
          await m.delete();
        } else {
          await channel.messages.delete(m.id);
        }
        deleted = true;
        break;
      } catch (delErr) {
        const code = delErr?.code;
        // 10008 = الرسالة محذوفة مسبقاً
        if (code === 10008) {
          deleted = true;
          break;
        }
        // 50013 = البوت لا يملك صلاحية Manage Messages في الروم
        if (code === 50013) {
          console.error(
            `[auto] ⚠️ تعذر حذف الرسالة ${m.id}: البوت يحتاج صلاحية Manage Messages (إدارة الرسائل) في هذا الروم.`
          );
          break;
        }
        if (attempt < 3) {
          await new Promise((r) => setTimeout(r, 600 * attempt));
        } else {
          console.warn(`[auto] تعذر حذف الرسالة ${m.id} بعد 3 محاولات:`, delErr?.message || delErr);
        }
      }
    }

    if (deleted) {
      console.log(`[auto] تم حذف الرسالة المصدر (${m.id}) تلقائياً.`);
    }
  }
}

async function publishLivePair({ channel, bannerAtt, avatarAtt, executorId, sourceMessages }) {
  const job = await buildEmbedJob({
    bannerAtt,
    avatarAtt,
    executorId,
    channel,
  });

  await channel.send(job.payload);
  markMessagesProcessed(sourceMessages.map((m) => m.id));

  // حذف الرسائل الجديدة والمحوّلة دائماً بعد النشر (لا يمس رسائل !sync القديمة)
  if (config.deleteSourceMessage !== false) {
    await deleteSourceMessagesReliably(channel, sourceMessages);
  }
}

// الرصد التلقائي وأوامر البوت مقصورة حصرياً على صاحب السيرفر أو رتبة 1097800649854431302
client.on('messageCreate', async (message) => {
  try {
    if (!message.guild || message.author.bot) return;

    const member =
      message.member || (await message.guild.members.fetch(message.author.id).catch(() => null));
    if (!isAuthorizedBotUser(message.guild, member, message.author.id)) return;

    const rawText = (message.content || '').trim();
    const text = rawText.toLowerCase();

    // إيقاف نشر ملف ZIP الجاري
    if (text === '!zipstop') {
      if (zipBlastState.running) {
        zipBlastState.stopRequested = true;
        await message.react('🛑').catch(() => {});
      }
      return;
    }

    // إيقاف إصلاح المنشورات القديمة
    if (text === '!repairstop') {
      if (repairState.running) {
        repairState.stopRequested = true;
        await message.react('🛑').catch(() => {});
      }
      return;
    }

    // إصلاح جميع المنشورات القديمة في الروم الحالي (أو روم الرصد التلقائي) وتحديث أزرار التحميل والمعاينة
    if (text === '!repair' || text === '!اصلاح' || text === '!إصلاح') {
      if (repairState.running) {
        await message.react('⏳').catch(() => {});
        return;
      }
      await message.react('🔧').catch(() => {});
      const res = await repairOldEmbedsInChannel(message.channel, { silent: false });
      await message.react(res.repaired > 0 ? '✅' : 'ℹ️').catch(() => {});
      return;
    }

    // نشر كل الصور من ملف ZIP مرفق أو رابط (!zip https://... أو رفع .zip مباشرة في روم الخلفيات 1567005961527500840)
    const wallpaperRoomId = getTelegramBridgeConfig().discordChannelId || '1567005961527500840';
    const zipAttachment = Array.from(message.attachments.values()).find(
      (a) =>
        (a.name && a.name.toLowerCase().endsWith('.zip')) ||
        (a.contentType && a.contentType.toLowerCase().includes('zip'))
    );

    if (
      text.startsWith('!zip ') ||
      text === '!zip' ||
      (zipAttachment && message.channel.id === wallpaperRoomId)
    ) {
      if (zipBlastState.running) {
        await message.react('⏳').catch(() => {});
        return;
      }

      const urlArg = text.startsWith('!zip ') ? rawText.slice(5).trim() : '';
      const zipUrl = zipAttachment?.url || (urlArg.startsWith('http') ? urlArg : '');
      if (!zipUrl) {
        await message.reply(
          `ارفع ملف \`.zip\` مباشرة في <#${wallpaperRoomId}> أو اكتب:\n\`!zip https://رابط-ملف-الصور.zip\``
        );
        return;
      }

      const targetChannel =
        (await client.channels.fetch(wallpaperRoomId).catch(() => null)) || message.channel;

      await message.react('⚡').catch(() => {});
      const shouldDeleteSource = message.channel.id === wallpaperRoomId;
      const result = await runZipWallpaperBlast(
        targetChannel,
        zipUrl,
        shouldDeleteSource ? message : null
      );
      if (result.ok === false) {
        await message.channel.send(result.error).catch(() => {});
        return;
      }
      if (!shouldDeleteSource) {
        await message.react(result.sent > 0 ? '✅' : 'ℹ️').catch(() => {});
      }
      return;
    }

    // أوامر جسر تلقرام السريعة (!tgset و !tgsync و !tgstop)
    if (text === '!tgstop') {
      if (tgSyncState.running) {
        tgSyncState.stopRequested = true;
        await message.react('🛑').catch(() => {});
      }
      return;
    }

    if (text.startsWith('!tgset ')) {
      const candidate = normalizeTelegramUsername(rawText.slice(7).trim());
      if (!candidate) {
        await message.reply('اكتب يوزر أو رابط قناة تلقرام العامة بعد الأمر، مثال: `!tgset https://t.me/channelname`');
        return;
      }

      const check = await fetchTelegramPublicPage(candidate);
      if (!check.ok) {
        await message.reply(check.error);
        return;
      }

      const tgCfg = getTelegramBridgeConfig();
      saveTelegramBridgeConfig({
        channelUsername: check.username,
        discordChannelId: tgCfg.discordChannelId,
      });
      startTelegramPoller();
      await message.reply(
        `✅ تم ربط قناة تلقرام العامة **${check.title}** (\`@${check.username}\`) بنجاح بروم الخلفيات <#${tgCfg.discordChannelId}>!\n- لسحب الخلفيات القديمة الآن كصور مباشرة اكتب: \`!tgsync 50\` (أو \`!tgsync\` للدفعة الكاملة)\n- ولإيقاف السحب بأي وقت اكتب: \`!tgstop\``
      );
      return;
    }

    if (text === '!tgsync' || text.startsWith('!tgsync ')) {
      const parts = rawText.split(/\s+/).slice(1);
      let maxPosts = 50;
      let explicitChannel = '';

      for (const part of parts) {
        if (/^\d+$/.test(part)) {
          maxPosts = Math.min(500, Math.max(1, Number.parseInt(part, 10)));
        } else if (!explicitChannel) {
          explicitChannel = normalizeTelegramUsername(part);
        }
      }

      const tgCfg = getTelegramBridgeConfig();
      const targetUsername = explicitChannel || tgCfg.channelUsername;
      if (!targetUsername) {
        await message.reply(
          'حدد قناة تلقرام العامة أولاً عبر الأمر:\n`!tgset https://t.me/اسم_القناة`\nأو اكتب مباشرة: `!tgsync https://t.me/اسم_القناة 30`'
        );
        return;
      }

      if (explicitChannel && explicitChannel !== tgCfg.channelUsername) {
        saveTelegramBridgeConfig({
          channelUsername: explicitChannel,
          discordChannelId: tgCfg.discordChannelId,
        });
      }

      if (tgSyncState.running) {
        await message.react('⏳').catch(() => {});
        return;
      }

      const targetChannel =
        (await client.channels.fetch(tgCfg.discordChannelId).catch(() => null)) || message.channel;

      await message.react('⚡').catch(() => {});
      const result = await runTelegramBackfill(targetChannel, targetUsername, maxPosts);
      if (result.ok === false) {
        await message.reply(result.error);
        return;
      }
      await message.react(result.sentImages > 0 ? '✅' : 'ℹ️').catch(() => {});
      return;
    }

    const watchChannelId = getWatchChannelId(message.guild.id);
    if (!watchChannelId || message.channel.id !== watchChannelId) return;

    // أمر نصي مباشر !stopsync لإيقاف التصفية الجارية
    if (text === '!stopsync') {
      if (activeSyncState.running) {
        activeSyncState.stopRequested = true;
        await message.react('🛑').catch(() => {});
      }
      return;
    }

    // أمر نصي مباشر !sync لتصفية كل الرسائل القديمة في الروم بدون حذفها
    if (text === '!sync' || text.startsWith('!sync ')) {
      const limitArg = Number.parseInt(text.split(/\s+/)[1] || '', 10);
      const maxEmbeds = Number.isFinite(limitArg) && limitArg > 0 ? limitArg : null;

      if (activeSyncState.running) {
        await message.react('⏳').catch(() => {});
        return;
      }

      await message.react('⚡').catch(() => {});
      const result = await runChannelBatchSync(message.channel, maxEmbeds);
      await message.react(result.created > 0 ? '✅' : 'ℹ️').catch(() => {});
      return;
    }

    const images = extractImagesFromMessage(message);
    if (images.length === 0) return;

    const isForwarded = Boolean(message.messageSnapshots && message.messageSnapshots.size > 0);
    const forceTemplateExtract = text === '!extract' || text === '!استخراج';

    // التأكد من أبعاد الصور المستخرجة من الإمبدات أو الروابط قبل تصنيفها (افاتار أم بنر)
    await Promise.all(images.slice(0, 2).map((img) => ensureImageDimensions(img)));

    const pairKey = `${message.channel.id}:${message.author.id}`;

    // إذا أرسل المستخدم صورة (أو عدة صور) بقالب برق (أو كتب !استخراج): نستخرج البنر والافاتار تلقائياً لكل قالب ونركبهم بقالب جديد ونحفظهم في data ونحذف رسالته فوراً
    {
      const firstAtt = images[0];
      const fw = firstAtt.width || 0;
      const fh = firstAtt.height || 0;
      const firstLooksLikeTemplate =
        forceTemplateExtract || (fw >= 180 && fh >= 120 && Math.abs(fw / fh - 1.5018) <= 0.14);

      if (firstLooksLikeTemplate) {
        try {
          const firstBuf = await fetchBestImageBuffer(firstAtt);
          firstAtt._cachedBuffer = firstBuf;
          const firstExtracted = await extractAvatarAndBannerFromTemplateBuffer(firstBuf, {
            force: forceTemplateExtract,
            attUrl: firstAtt.url || firstAtt.proxyURL,
          });

          if (firstExtracted && (firstExtracted.bannerAtt || firstExtracted.avatarAtt)) {
            const extractedJobs = [firstExtracted];
            for (let idx = 1; idx < images.length; idx++) {
              const att = images[idx];
              try {
                const buf = await fetchBestImageBuffer(att);
                att._cachedBuffer = buf;
                const pair = await extractAvatarAndBannerFromTemplateBuffer(buf, {
                  force: forceTemplateExtract,
                  attUrl: att.url || att.proxyURL,
                });
                if (pair && (pair.bannerAtt || pair.avatarAtt)) {
                  extractedJobs.push(pair);
                }
              } catch (subErr) {
                console.warn(`[extract] تعذر استخراج القالب رقم ${idx + 1}:`, subErr.message);
              }
            }

            console.log(
              `[extract] تم اكتشاف ${extractedJobs.length} صورة بقالب برق — استخراج البنر والافاتار وتركيبهما بقالب جديد وحفظهما في data...`
            );

            enqueueLiveChannelTask(message.channel.id, async () => {
              for (let j = 0; j < extractedJobs.length; j++) {
                const pair = extractedJobs[j];
                const isLast = j === extractedJobs.length - 1;
                await publishLivePair({
                  channel: message.channel,
                  bannerAtt: pair.bannerAtt,
                  avatarAtt: pair.avatarAtt,
                  executorId: message.author.id,
                  sourceMessages: isLast ? [message] : [],
                });
              }
            });
            return;
          }
        } catch (extractErr) {
          console.warn('[extract] تعذر فحص/استخراج القالب، سيتم التعامل معها كصورة عادية:', extractErr.message);
        }
      }
    }

    // إذا كانت الرسالة (العادية أو المحوّلة) تحتوي على صورتين معاً: نشر فوري وحذف فوري
    if (images.length >= 2) {
      const existing = pendingSingleUploads.get(pairKey);
      if (existing) {
        clearTimeout(existing.timer);
        pendingSingleUploads.delete(pairKey);
        enqueueLiveChannelTask(existing.channel.id, () =>
          publishLivePair({
            channel: existing.channel,
            bannerAtt: existing.role === 'banner' ? existing.att : null,
            avatarAtt: existing.role === 'avatar' ? existing.att : null,
            executorId: existing.message.author.id,
            sourceMessages: [existing.message],
          })
        );
      }

      const { bannerAtt, avatarAtt } = classifyImageAttachments(images);
      console.log(
        `[auto] استلام صورتين ${isForwarded ? '(رسالة محوّلة)' : '(مباشرة)'} من ${message.author.tag}`
      );
      enqueueLiveChannelTask(message.channel.id, () =>
        publishLivePair({
          channel: message.channel,
          bannerAtt,
          avatarAtt,
          executorId: message.author.id,
          sourceMessages: [message],
        })
      );
      return;
    }

    // إذا كانت الرسالة تحتوي على صورة واحدة: ننتظر 5 ثوانٍ لاحتمال وصول الصورة المكملة (افاتار + بنر)
    const currAtt = images[0];
    const currRole = getAttachmentRole(currAtt);
    const pending = pendingSingleUploads.get(pairKey);

    if (pending && pending.role !== currRole) {
      clearTimeout(pending.timer);
      pendingSingleUploads.delete(pairKey);
      console.log(
        `[auto] دمج رسالتين متتاليتين ${isForwarded ? '(محوّلة)' : ''} (افاتار + بنر) من ${message.author.tag}`
      );
      enqueueLiveChannelTask(message.channel.id, () =>
        publishLivePair({
          channel: message.channel,
          bannerAtt: currRole === 'banner' ? currAtt : pending.att,
          avatarAtt: currRole === 'avatar' ? currAtt : pending.att,
          executorId: message.author.id,
          sourceMessages: [pending.message, message],
        })
      );
      return;
    }

    if (pending) {
      clearTimeout(pending.timer);
      pendingSingleUploads.delete(pairKey);
      const prevPending = pending;
      enqueueLiveChannelTask(prevPending.channel.id, () =>
        publishLivePair({
          channel: prevPending.channel,
          bannerAtt: prevPending.role === 'banner' ? prevPending.att : null,
          avatarAtt: prevPending.role === 'avatar' ? prevPending.att : null,
          executorId: prevPending.message.author.id,
          sourceMessages: [prevPending.message],
        })
      );
    }

    const timer = setTimeout(() => {
      pendingSingleUploads.delete(pairKey);
      console.log(
        `[auto] استلام ${currRole === 'banner' ? 'بنر' : 'افاتار'} ${isForwarded ? '(رسالة محوّلة)' : ''} من ${message.author.tag}`
      );
      enqueueLiveChannelTask(message.channel.id, () =>
        publishLivePair({
          channel: message.channel,
          bannerAtt: currRole === 'banner' ? currAtt : null,
          avatarAtt: currRole === 'avatar' ? currAtt : null,
          executorId: message.author.id,
          sourceMessages: [message],
        })
      );
    }, 5000);

    pendingSingleUploads.set(pairKey, {
      att: currAtt,
      role: currRole,
      message,
      channel: message.channel,
      timer,
    });
  } catch (err) {
    console.error('[auto] خطأ أثناء معالجة رسالة الروم التلقائي:', err);
  }
});

client.on('interactionCreate', async (interaction) => {
  console.log(
    `[interaction] type=${interaction.type} name=${interaction.commandName || interaction.customId || 'unknown'} user=${interaction.user?.tag}`
  );
  try {
    // جميع أوامر السلاش محذوفة بالكامل — ولو وصل أمر قديم من الكاش يتم رفضه فوراً
    if (interaction.isChatInputCommand()) {
      return interaction.reply({
        content: 'تم إيقاف وحذف جميع أوامر السلاش من هذا البوت.',
        flags: MessageFlags.Ephemeral,
      });
    }

    if (
      interaction.isButton() &&
      (interaction.customId.startsWith('barq_pv:') || interaction.customId.startsWith('barq_dl:'))
    ) {
      const isDownload = interaction.customId.startsWith('barq_dl:');
      const payloadPart = interaction.customId.slice(interaction.customId.indexOf(':') + 1);
      const [postId, packToken] = payloadPart.split('|');

      const local = loadLocalFilesForPost(postId);
      const existingLocalFiles = local.files;

      // 1) إذا كانت الملفات موجودة في داتا البوت (data/uploads) -> رد فوري
      if (isDownload) {
        if (local.zipFile && fs.existsSync(local.zipFile)) {
          await interaction.reply({
            files: [new AttachmentBuilder(local.zipFile, { name: `barq-${postId}.zip` })],
            flags: MessageFlags.Ephemeral,
          });
          return;
        }
        if (existingLocalFiles.length > 0) {
          const zipBuf = createUtf8ZipBuffer(
            existingLocalFiles.map((f) => ({
              name: f.renamedName,
              data: fs.readFileSync(f.localFile),
            }))
          );
          await interaction.reply({
            files: [new AttachmentBuilder(zipBuf, { name: `barq-${postId}.zip` })],
            flags: MessageFlags.Ephemeral,
          });
          return;
        }
      } else if (existingLocalFiles.length > 0) {
        await interaction.reply({
          files: existingLocalFiles.map(
            (f) => new AttachmentBuilder(f.localFile, { name: f.renamedName })
          ),
          flags: MessageFlags.Ephemeral,
        });
        return;
      }

      await interaction.deferReply({ flags: MessageFlags.Ephemeral });

      // 2) محاولة استرجاع من رابط قديم إن وجد وحفظه مباشرة في مجلد data
      let zipBuf = null;
      const legacyUrl = decodePermanentToken(packToken);
      if (legacyUrl) {
        try {
          zipBuf = await fetchBuffer(legacyUrl, 12000);
        } catch {
          zipBuf = null;
        }
      }

      if (zipBuf && zipBuf.length > 0) {
        const postFolder = path.join(UPLOADS_DIR, postId);
        fs.mkdirSync(postFolder, { recursive: true });
        const localZipPath = path.join(postFolder, 'barq-pack.zip');
        fs.writeFileSync(localZipPath, zipBuf);
        const extracted = extractUtf8ZipBuffer(zipBuf);
        const saved = extracted.map((entry, idx) => {
          const ext = (entry.name.split('.').pop() || 'png').toLowerCase();
          const localFile = path.join(postFolder, `file-${idx + 1}.${ext}`);
          fs.writeFileSync(localFile, entry.data);
          return { role: 'image', renamedName: entry.name, localFile };
        });
        savePostRecord(postId, saved, { zipFile: localZipPath });

        if (isDownload) {
          await interaction.editReply({
            files: [new AttachmentBuilder(zipBuf, { name: `barq-${postId}.zip` })],
          });
          return;
        }
        if (extracted.length > 0) {
          await interaction.editReply({
            files: extracted.map((entry) => new AttachmentBuilder(entry.data, { name: entry.name })),
          });
          return;
        }
      }

      // 3) حل احتياطي نظيف للمنشورات القديمة: استخراج الافاتار والبنر من صورة القالب وحفظهما في مجلد data مباشرة
      const freshPreview = extractFreshPreviewAttachmentUrl(interaction.message);
      if (freshPreview?.url) {
        try {
          const previewBuf = await fetchBuffer(freshPreview.url, 15000);
          const extractedPair = await extractAvatarAndBannerFromTemplateBuffer(previewBuf, {
            force: true,
            attUrl: freshPreview.url,
          });
          const entries = [];
          if (extractedPair?.bannerAtt?._cachedBuffer) {
            const ext = getExtension(extractedPair.bannerAtt.name, extractedPair.bannerAtt.contentType);
            entries.push({
              role: 'banner',
              name: `${config.naming.bannerPrefix}.${ext}`,
              ext,
              data: extractedPair.bannerAtt._cachedBuffer,
            });
          }
          if (extractedPair?.avatarAtt?._cachedBuffer) {
            const ext = getExtension(extractedPair.avatarAtt.name, extractedPair.avatarAtt.contentType);
            entries.push({
              role: 'avatar',
              name: `${config.naming.avatarPrefix}.${ext}`,
              ext,
              data: extractedPair.avatarAtt._cachedBuffer,
            });
          }

          if (entries.length > 0) {
            const postFolder = path.join(UPLOADS_DIR, postId);
            fs.mkdirSync(postFolder, { recursive: true });
            const saved = entries.map((e) => {
              const localFile = path.join(postFolder, `${e.role}.${e.ext}`);
              fs.writeFileSync(localFile, e.data);
              return { role: e.role, renamedName: e.name, localFile };
            });
            const localZipPath = path.join(postFolder, 'barq-pack.zip');
            const fallbackZip = createUtf8ZipBuffer(
              entries.map((e) => ({ name: e.name, data: e.data }))
            );
            fs.writeFileSync(localZipPath, fallbackZip);
            savePostRecord(postId, saved, { zipFile: localZipPath });

            if (isDownload) {
              await interaction.editReply({
                files: [new AttachmentBuilder(fallbackZip, { name: `barq-${postId}.zip` })],
              });
            } else {
              await interaction.editReply({
                files: entries.map((e) => new AttachmentBuilder(e.data, { name: e.name })),
              });
            }
            return;
          }
        } catch {
          // ننتقل للرسالة النظيفة
        }
      }

      await interaction.editReply({
        content: 'الملفات غير متوفرة حالياً.',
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

console.log('[boot] جاري تسجيل الدخول إلى ديسكورد...');
client.login(BOT_TOKEN).catch((err) => {
  if (String(err?.message || '').toLowerCase().includes('disallowed intents')) {
    console.error(
      'تنبيه مهم: فعّل خيار Message Content Intent من Discord Developer Portal -> Bot -> Privileged Gateway Intents -> Save ثم أعد التشغيل.'
    );
  } else {
    console.error('فشل تسجيل الدخول إلى ديسكورد:', err.message);
  }
  process.exit(1);
});
