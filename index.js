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
  Options,
  PermissionFlagsBits,
  REST,
  Routes,
  SeparatorBuilder,
  SeparatorSpacingSize,
  SlashCommandBuilder,
  StringSelectMenuBuilder,
  StringSelectMenuOptionBuilder,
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
try {
  const savedFolders = fs.readdirSync(UPLOADS_DIR).length;
  console.log(`[data] المسار=${UPLOADS_DIR} | عدد المنشورات المحفوظة=${savedFolders}`);
} catch {
  // ignore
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

const VAULT_CHANNEL_ID = String(
  process.env.VAULT_CHANNEL_ID || config.vaultChannelId || '1587487187732005146'
).trim();

const PIN_APPROVAL_CHANNEL_ID = String(
  process.env.PIN_APPROVAL_CHANNEL_ID ||
    config.pinterest?.approvalChannelId ||
    '1587974113501118534'
).trim();
const PIN_USED_DB_PATH = path.join(DATA_DIR, 'pin_used.json');
const PIN_BATCHES_DB_PATH = path.join(DATA_DIR, 'pin_batches.json');
if (!fs.existsSync(PIN_USED_DB_PATH)) {
  fs.writeFileSync(PIN_USED_DB_PATH, JSON.stringify([], null, 2));
}
if (!fs.existsSync(PIN_BATCHES_DB_PATH)) {
  fs.writeFileSync(PIN_BATCHES_DB_PATH, JSON.stringify({}, null, 2));
}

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

function resolveLocalUploadPath(postId, rawPath) {
  if (!rawPath) return null;
  if (fs.existsSync(rawPath)) return rawPath;
  const fallback = path.join(UPLOADS_DIR, postId, path.basename(rawPath));
  if (fs.existsSync(fallback)) return fallback;
  return null;
}

function loadLocalFilesForPost(postId) {
  if (!postId) return { files: [], zipFile: null, record: null };
  const db = readPostsDb();
  const record = db[postId] || null;
  const files = [];

  if (record && Array.isArray(record.files)) {
    for (const f of record.files) {
      const resolved = resolveLocalUploadPath(postId, f?.localFile);
      if (resolved) {
        files.push({ ...f, localFile: resolved });
      }
    }
  }

  let zipFile = resolveLocalUploadPath(postId, record?.zipFile);

  // فحص مجلد data/uploads/<postId> مباشرة حتى لو تغيّر المسار المطلق أو لم يكن مسجلاً في posts.json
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

  // الحفاظ على الترتيب الثابت دائماً: البنر أولاً ثم الافاتار
  files.sort((a, b) => {
    const rank = (r) => (r === 'banner' ? 0 : r === 'avatar' ? 1 : 2);
    return rank(a.role) - rank(b.role);
  });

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
      maxMemoryUsageInMB: 48,
      maxResolutionInMP: 16,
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

async function getVaultChannel() {
  if (!VAULT_CHANNEL_ID) return null;
  try {
    const ch =
      client.channels.cache.get(VAULT_CHANNEL_ID) ||
      (await client.channels.fetch(VAULT_CHANNEL_ID));
    if (ch && ch.isTextBased?.()) return ch;
  } catch (err) {
    console.error(`[vault] تعذر الوصول إلى الروم المخفي (${VAULT_CHANNEL_ID}):`, err.message);
  }
  return null;
}

async function saveFilesToVaultChannel(postId, entries) {
  if (!entries || entries.length === 0) return [];
  const vaultCh = await getVaultChannel();
  if (!vaultCh) {
    console.warn(`[vault] الروم المخفي (${VAULT_CHANNEL_ID}) غير متاح للحفظ.`);
    return [];
  }

  const MAX_MSG_BYTES = 9_500_000;
  const totalBytes = entries.reduce((sum, e) => sum + e.data.length, 0);
  const toAtt = (e, idx) => {
    const asciiName =
      e.role === 'banner'
        ? `banner.${e.ext}`
        : e.role === 'avatar'
          ? `avatar.${e.ext}`
          : `file-${idx + 1}.${e.ext}`;
    return new AttachmentBuilder(e.data, { name: asciiName });
  };

  try {
    if (entries.length <= 1 || totalBytes <= MAX_MSG_BYTES) {
      const msg = await vaultCh.send({
        content: `برق | \`${postId}\``,
        files: entries.map((e, idx) => toAtt(e, idx)),
      });
      return [msg.id];
    }

    const msgIds = [];
    for (let i = 0; i < entries.length; i++) {
      const msg = await vaultCh.send({
        content: `برق | \`${postId}\` (${i + 1}/${entries.length})`,
        files: [toAtt(entries[i], i)],
      });
      msgIds.push(msg.id);
    }
    return msgIds;
  } catch (err) {
    console.error(`[vault] فشل رفع ملفات المنشور ${postId} إلى الروم المخفي:`, err.message);
    return [];
  }
}

async function loadFilesFromVaultChannel(vaultMsgIds) {
  if (!Array.isArray(vaultMsgIds) || vaultMsgIds.length === 0) return [];
  const vaultCh = await getVaultChannel();
  if (!vaultCh) return [];

  const collected = [];
  for (const msgId of vaultMsgIds) {
    if (!msgId) continue;
    try {
      const msg = await vaultCh.messages.fetch(msgId);
      const attachments = Array.from(msg.attachments.values());
      for (const att of attachments) {
        const lower = (att.name || '').toLowerCase();
        const ext = getExtension(att.name || 'image.png', att.contentType || '');
        const isBanner = lower.startsWith('banner');
        const isAvatar = lower.startsWith('avatar');
        const role = isBanner ? 'banner' : isAvatar ? 'avatar' : 'image';
        const data = await fetchBuffer(att.url, 20000);
        if (!data || data.length === 0) continue;
        const zipName = isBanner
          ? `${config.naming.bannerPrefix}.${ext}`
          : isAvatar
            ? `${config.naming.avatarPrefix}.${ext}`
            : att.name || `image.${ext}`;
        const discordName = isBanner
          ? `barq-banner.${ext}`
          : isAvatar
            ? `barq-avatar.${ext}`
            : `barq-${collected.length + 1}.${ext}`;
        collected.push({ role, ext, zipName, discordName, data });
      }
    } catch (err) {
      console.error(`[vault] فشل قراءة الرسالة ${msgId} من الروم المخفي:`, err.message);
    }
  }

  // ترتيب ثابت دائماً: البنر أولاً ثم الأفاتار
  collected.sort((a, b) => {
    const rank = (r) => (r === 'banner' ? 0 : r === 'avatar' ? 1 : 2);
    return rank(a.role) - rank(b.role);
  });

  return collected;
}

function buildComponents({ previewUrl, executorId, postId, vaultMsgIds = [] }) {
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

  const idSuffix =
    Array.isArray(vaultMsgIds) && vaultMsgIds.length > 0
      ? `${postId}|v:${vaultMsgIds.join(',')}`
      : postId;

  const downloadButton = new ButtonBuilder()
    .setCustomId(`barq_dl:${idSuffix}`)
    .setEmoji(downloadEmoji)
    .setStyle(ButtonStyle.Secondary);

  const previewButton = new ButtonBuilder()
    .setCustomId(`barq_pv:${idSuffix}`)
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
  const vaultEntries = [];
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
    vaultEntries.push({ role: 'banner', ext: result.ext, renamedName, data: result.buffer });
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
    vaultEntries.push({ role: 'avatar', ext: result.ext, renamedName, data: result.buffer });
    avatarData = { buffer: result.buffer, animated, img: result.img };
  }

  // حفظ نسخة دائمة في الروم المخفي (1587487187732005146) بحيث تعمل الأزرار للأبد حتى بعد النشر أو حذف قرص الاستضافة
  const vaultMsgIds = await saveFilesToVaultChannel(postId, vaultEntries);

  const zipBuffer = rawEntries.length > 0 ? createUtf8ZipBuffer(rawEntries) : null;
  const localZipFile = zipBuffer ? path.join(postFolder, 'barq-pack.zip') : null;
  if (zipBuffer && localZipFile) {
    fs.writeFileSync(localZipFile, zipBuffer);
  }

  savePostRecord(postId, savedFiles, {
    zipFile: localZipFile,
    vaultMsgIds,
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

      if (fi % 2 === 1) {
        await new Promise((r) => setTimeout(r, 15));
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
      vaultMsgIds,
    }),
    files: [previewAttachment],
    allowedMentions: { parse: [] },
  };

  console.log(
    `[avt] تم تجهيز القالب وحفظه (vault=${vaultMsgIds.join(',') || 'none'} | local=data/uploads/${postId}) خلال ${Date.now() - startedAt}ms`
  );
  return { payload, postId, previewFilename, executorId, rawEntries, vaultMsgIds };
}

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
  ],
  makeCache: Options.cacheWithLimits({
    MessageManager: 40,
    GuildMemberManager: 50,
    UserManager: 50,
    ThreadManager: 10,
    GuildEmojiManager: 15,
    PresenceManager: 0,
    ReactionManager: 0,
    ReactionUserManager: 0,
    VoiceStateManager: 0,
    StageInstanceManager: 0,
  }),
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
      const memSync = await yieldForPriorityWork('sync');
      if (memSync.highMemory) {
        console.warn(`[sync] توقف مؤقت آمن لحماية الذاكرة عند ${created}/${total}.`);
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

  if (legacyToken && legacyToken.startsWith('v:')) {
    return { needsRepair: false };
  }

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

// ============================================================================
// نظام اقتراحات بنترست (بحث المجالات والمسلسلات + بوردات بنترست + روم الموافقة)
// ============================================================================

const PIN_CURATED_TOPICS = [
  // مسلسلات وأفلام واقعية (شخصيات رجالية وتصوير سينمائي حقيقي فقط)
  { label: 'Breaking Bad', bannerQ: 'breaking bad walter white photography banner header', avatarQ: 'walter white heisenberg real photo pfp' },
  { label: 'Peaky Blinders', bannerQ: 'peaky blinders thomas shelby real photography banner', avatarQ: 'thomas shelby cillian murphy real photo pfp' },
  { label: 'Vikings', bannerQ: 'vikings ragnar lothbrok real photo cinematic banner', avatarQ: 'ragnar lothbrok travis fimmel real photo pfp' },
  { label: 'The Sopranos', bannerQ: 'the sopranos tony soprano cinematic photography banner', avatarQ: 'tony soprano james gandolfini real photo pfp' },
  { label: 'Better Call Saul', bannerQ: 'better call saul cinematography desert real photo banner', avatarQ: 'saul goodman bob odenkirk real photo pfp' },
  { label: 'Prison Break', bannerQ: 'prison break michael scofield real photo banner', avatarQ: 'michael scofield wentworth miller real photo pfp' },
  { label: 'Game of Thrones', bannerQ: 'jon snow game of thrones cinematic photography banner', avatarQ: 'jon snow kit harington real photo pfp' },
  { label: 'Money Heist', bannerQ: 'money heist professor berlin real photo banner', avatarQ: 'professor berlin la casa de papel real photo pfp' },
  { label: 'Dexter', bannerQ: 'dexter morgan dark miami cinematography banner', avatarQ: 'dexter morgan michael c hall real photo pfp' },
  { label: 'The Walking Dead', bannerQ: 'rick grimes daryl dixon real photo banner', avatarQ: 'rick grimes walking dead real photo pfp' },
  { label: 'Succession', bannerQ: 'succession hbo luxury manhattan dark photography banner', avatarQ: 'kendall roy succession suit real photo pfp' },
  { label: 'The Batman', bannerQ: 'the batman 2022 robert pattinson cinematography banner', avatarQ: 'robert pattinson batman 2022 real photo pfp' },
  { label: 'Interstellar', bannerQ: 'interstellar movie space cinematography photography banner', avatarQ: 'interstellar astronaut cooper real photo pfp' },
  { label: 'Fight Club', bannerQ: 'fight club tyler durden brad pitt photography banner', avatarQ: 'tyler durden brad pitt real photo pfp' },
  { label: 'John Wick', bannerQ: 'john wick keanu reeves neon dark photography banner', avatarQ: 'john wick keanu reeves suit real photo pfp' },
  { label: 'The Godfather', bannerQ: 'the godfather al pacino classic cinematography banner', avatarQ: 'michael corleone al pacino real photo pfp' },
  { label: 'Scarface', bannerQ: 'scarface tony montana al pacino photography banner', avatarQ: 'tony montana scarface real photo pfp' },
  { label: 'Dune', bannerQ: 'dune desert movie cinematography photography banner', avatarQ: 'paul atreides timothee chalamet dune photo pfp' },
  { label: 'Blade Runner 2049', bannerQ: 'blade runner 2049 ryan gosling cinematography banner', avatarQ: 'ryan gosling blade runner 2049 real photo pfp' },
  { label: 'Oppenheimer', bannerQ: 'oppenheimer cillian murphy monochrome photography banner', avatarQ: 'cillian murphy oppenheimer real photo pfp' },
  { label: 'Drive', bannerQ: 'drive movie 2011 ryan gosling night car photography banner', avatarQ: 'ryan gosling drive jacket real photo pfp' },
  // سيارات فاخرة ورياضية وتصوير ليلي
  { label: 'Black Supercars', bannerQ: 'black lamborghini porsche night photography banner', avatarQ: 'black supercar luxury car night photography pfp' },
  { label: 'Mercedes AMG', bannerQ: 'black mercedes g wagon amg night photography banner', avatarQ: 'mercedes amg g class black night photo pfp' },
  { label: 'BMW M Series', bannerQ: 'black bmw m4 m5 night street photography banner', avatarQ: 'black bmw m4 headlights night photo pfp' },
  { label: 'Porsche 911', bannerQ: 'black porsche 911 gt3 night photography banner', avatarQ: 'porsche 911 black aesthetic photography pfp' },
  { label: 'JDM Cars Night', bannerQ: 'nissan gtr r34 supra tokyo night photography banner', avatarQ: 'nissan gtr r34 night street photography pfp' },
  { label: 'Classic Muscle Cars', bannerQ: 'black mustang dodge challenger night photography banner', avatarQ: 'classic black muscle car photography pfp' },
  // رياضة وكرة قدم وملاكمة
  { label: 'Cristiano Ronaldo', bannerQ: 'cristiano ronaldo stadium dark photography banner', avatarQ: 'cristiano ronaldo real madrid dark photo pfp' },
  { label: 'Lionel Messi', bannerQ: 'lionel messi stadium night photography banner', avatarQ: 'lionel messi dark aesthetic real photo pfp' },
  { label: 'Real Madrid', bannerQ: 'santiago bernabeu football stadium night photography banner', avatarQ: 'football player dark stadium photography pfp' },
  { label: 'Boxing & UFC', bannerQ: 'boxing ring dark moody photography banner', avatarQ: 'muhammad ali mike tyson boxing real photo pfp' },
  { label: 'Formula 1', bannerQ: 'formula 1 f1 car night race photography banner', avatarQ: 'formula 1 helmet race car dark photo pfp' },
  // فخامة داكنة وساعات وموضة رجالية وتصوير واقعي
  { label: 'Dark Luxury Watches', bannerQ: 'luxury black rolex watch dark photography banner', avatarQ: 'luxury black mechanical watch close up photo pfp' },
  { label: 'Men Suits Noir', bannerQ: 'man in black tailored suit dark photography banner', avatarQ: 'gentleman black suit watch monochrome photo pfp' },
  { label: 'Black Minimalist', bannerQ: 'black minimalist architecture dark photography banner', avatarQ: 'minimalist black shadow architecture photo pfp' },
  { label: 'Night Rain City', bannerQ: 'moody night rain city streets neon photography banner', avatarQ: 'rainy night neon street reflection photo pfp' },
  { label: 'Monochrome Noir', bannerQ: 'black and white street noir photography banner', avatarQ: 'black and white moody photography man shadow pfp' },
  { label: 'Dark Coffee Night', bannerQ: 'black espresso coffee dark moody photography banner', avatarQ: 'dark coffee cup moody lighting photography pfp' },
  // صحراء وخيل وصقور وطبيعة ليلية
  { label: 'Arabian Desert', bannerQ: 'arabian desert dunes night stars photography banner', avatarQ: 'arabian desert moon night photography pfp' },
  { label: 'Arabian Horses', bannerQ: 'black arabian horse desert cinematic photography banner', avatarQ: 'black stallion arabian horse dark photo pfp' },
  { label: 'Falconry', bannerQ: 'arabian falcon hawk desert photography banner', avatarQ: 'falcon bird dark wildlife photography pfp' },
  { label: 'Dark Mountains', bannerQ: 'misty dark mountain peaks night photography banner', avatarQ: 'dark foggy forest pine trees photography pfp' },
  { label: 'Black Wolf & Lion', bannerQ: 'black panther lion dark wildlife photography banner', avatarQ: 'dark lion black wolf wildlife portrait photo pfp' },
  { label: 'Space & Moon', bannerQ: 'deep space black moon galaxy real photography banner', avatarQ: 'blood moon night sky dark photography pfp' },
  // لقطات GIF متحركة واقعية (سينما، سيارات، رياضة، ليل ومطر)
  { label: 'Peaky Blinders GIF', bannerQ: 'thomas shelby peaky blinders gif banner', avatarQ: 'thomas shelby peaky blinders dark gif pfp' },
  { label: 'Breaking Bad GIF', bannerQ: 'breaking bad walter white gif scene', avatarQ: 'walter white heisenberg gif pfp' },
  { label: 'Dark Cars GIF', bannerQ: 'black supercar night drift gif', avatarQ: 'black luxury car headlights night gif' },
  { label: 'Football GIF', bannerQ: 'cristiano ronaldo messi goal night gif', avatarQ: 'cristiano ronaldo real madrid gif pfp' },
  { label: 'Night Rain GIF', bannerQ: 'moody night rain city lights gif', avatarQ: 'rainy night dark street neon gif' },
];

// فلتر صارم: منع صور البنات، الأنمي والرسوميات، الديانات الأخرى، +18، والمثلية والإيمو والنسوية
const PIN_BLOCKED_TERMS_RE =
  /(?:\b(?:girl|girls|woman|women|female|lady|ladies|queen|princess|baddie|girly|makeup|lipstick|dress|bikini|lingerie|actress|bride|barbie|doll|feminis\w*|anime|manga|cartoon|chibi|waifu|otaku|fanart|fan\s*art|illustration|drawing|sketch|comic|vector|pixiv|deviantart|cosplay|3d\s*render|digital\s*art|pixel\s*art|painting|artstation|watercolor|cross|crucifix|jesus|christian\w*|church|cathedral|bible|nun|priest|buddh\w*|hindu\w*|shiva|krishna|ganesha|tarot|zodiac|horoscope|witch\w*|occult|pentagram|satan\w*|devil|demon|angel|halo|pagan|vampire|nsfw|xxx|porn|erotic|nude|naked|sexy|boudoir|kiss\w*|romance|couple|shirtless|seductive|onlyfans|playboy|lgbt\w*|pride|rainbow\s*flag|gay|lesbian|transgender|trans|queer|nonbinary|bisexual|drag|emo|goth\w*|punk|scene\s*kid|piercing)\b|18\+|بنات|بنت|أنثى|نسوية|انمي|أنمي|مانجا|كرتون|رسم|صليب|كنيسة|تاروت|مثلي|ايمو|إيمو)/i;

const PIN_NEGATIVE_QUERY_SUFFIX =
  '-anime -manga -cartoon -drawing -illustration -girl -woman -female -emo -goth -lgbt -pride -nsfw -cross -church';

function isAllowedPinterestResult(item) {
  const hay = `${item?.title || ''} ${item?.url || ''} ${item?.image || ''}`;
  if (PIN_BLOCKED_TERMS_RE.test(hay)) return false;
  return true;
}

const PIN_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

let pinGenState = { running: false, stopRequested: false };
const pinPublishActiveBatches = new Set();

function getPinterestSettings() {
  const settings = readSettingsDb();
  const saved = settings.pinterest || {};
  const defaults = config.pinterest || {};
  const boards = Array.isArray(saved.boards)
    ? saved.boards
    : Array.isArray(defaults.boards)
      ? defaults.boards
      : [];
  return {
    approvalChannelId: String(
      saved.approvalChannelId || PIN_APPROVAL_CHANNEL_ID || '1587974113501118534'
    ).trim(),
    enabled: typeof saved.enabled === 'boolean' ? saved.enabled : defaults.enabled !== false,
    profilesPerRun: Number(defaults.profilesPerRun || 100),
    batchSize: Number(defaults.batchSize || 10),
    boards,
    lastSlotKey: saved.lastSlotKey || '',
  };
}

function savePinterestSettings(partial) {
  const settings = readSettingsDb();
  settings.pinterest = {
    ...(settings.pinterest || {}),
    ...partial,
  };
  saveSettingsDb(settings);
}

function extractPinHash(url) {
  if (!url || typeof url !== 'string') return '';
  const m = url.match(/\/([0-9a-f]{32})\./i);
  if (m) return m[1].toLowerCase();
  return url.split('?')[0].toLowerCase();
}

function readPinUsedSet() {
  try {
    const arr = JSON.parse(fs.readFileSync(PIN_USED_DB_PATH, 'utf8'));
    return new Set(Array.isArray(arr) ? arr : []);
  } catch {
    return new Set();
  }
}

function markPinHashesUsed(urls) {
  const set = readPinUsedSet();
  for (const u of urls) {
    const h = extractPinHash(u);
    if (h) set.add(h);
  }
  const arr = Array.from(set);
  // نحتفظ بآخر 25,000 هاش لمنع تضخم ملف JSON مع منع التكرار لشهور طويلة
  const trimmed = arr.length > 25000 ? arr.slice(arr.length - 25000) : arr;
  fs.writeFileSync(PIN_USED_DB_PATH, JSON.stringify(trimmed));
}

function readPinBatchesDb() {
  try {
    return JSON.parse(fs.readFileSync(PIN_BATCHES_DB_PATH, 'utf8'));
  } catch {
    return {};
  }
}

function savePinBatchRecord(batchId, record) {
  const db = readPinBatchesDb();
  db[batchId] = record;
  // نحتفظ بآخر 120 دفعة محلياً (النسخة الدائمة أيضاً محفوظة في الروم المخفي)
  const keys = Object.keys(db);
  if (keys.length > 120) {
    keys.sort((a, b) => (db[a]?.createdAt || 0) - (db[b]?.createdAt || 0));
    for (const oldKey of keys.slice(0, keys.length - 120)) {
      delete db[oldKey];
    }
  }
  fs.writeFileSync(PIN_BATCHES_DB_PATH, JSON.stringify(db, null, 2));
}

function normalizePinterestBoardUrl(raw) {
  if (!raw || typeof raw !== 'string') return '';
  let s = raw.trim();
  if (!/^https?:\/\//i.test(s)) s = `https://www.pinterest.com/${s.replace(/^\/+/, '')}`;
  try {
    const u = new URL(s);
    if (!/pinterest\./i.test(u.hostname)) return '';
    const parts = u.pathname.split('/').filter(Boolean);
    if (parts.length < 2) return '';
    return `https://www.pinterest.com/${parts[0]}/${parts[1].replace(/\.rss$/i, '')}/`;
  } catch {
    return '';
  }
}

function buildPinUrlCandidates(rawUrl) {
  const clean = String(rawUrl || '').split('?')[0];
  if (!clean) return [];
  const list = [];
  if (/\/(?:236x|474x|564x)\//i.test(clean)) {
    list.push(clean.replace(/\/(?:236x|474x|564x)\//i, '/originals/'));
    list.push(clean.replace(/\/(?:236x|474x|564x)\//i, '/736x/'));
    list.push(clean);
  } else if (/\/736x\//i.test(clean)) {
    list.push(clean.replace(/\/736x\//i, '/originals/'));
    list.push(clean);
  } else if (/\/originals\//i.test(clean)) {
    list.push(clean);
    list.push(clean.replace(/\/originals\//i, '/736x/'));
  } else {
    list.push(clean);
  }
  return Array.from(new Set(list));
}

function computeAvgColor(img) {
  const { width, height, data } = img;
  const stepX = Math.max(1, Math.floor(width / 16));
  const stepY = Math.max(1, Math.floor(height / 16));
  let r = 0;
  let g = 0;
  let b = 0;
  let n = 0;
  for (let y = 0; y < height; y += stepY) {
    for (let x = 0; x < width; x += stepX) {
      const idx = (y * width + x) * 4;
      r += data[idx];
      g += data[idx + 1];
      b += data[idx + 2];
      n++;
    }
  }
  if (!n) return [128, 128, 128];
  return [r / n, g / n, b / n];
}

function colorDistance(c1, c2) {
  const dr = c1[0] - c2[0];
  const dg = c1[1] - c2[1];
  const db = c1[2] - c2[2];
  return Math.sqrt(dr * dr + dg * dg + db * db);
}

// أولوية قصوى لأزرار المعاينة والتحميل + حارس ذاكرة يمنع تجاوز حد 384MB في EuizHost
let activeInteractiveCount = 0;

function getProcessRssMb() {
  return Math.round(process.memoryUsage().rss / (1024 * 1024));
}

async function yieldForPriorityWork(tag = 'bg') {
  // إتاحة فورية للـ event loop لالتقاط أي ضغطة زر معاينة أو تحميل خلال أقل من 60ms
  await new Promise((r) => setTimeout(r, 60));

  // لو فيه مستخدم ضغط معاينة أو تحميل أو استبعاد الآن -> نوقف الشغل الثقيل مؤقتاً حتى يخلص الرد عليه فوراً
  let waitedMs = 0;
  while (activeInteractiveCount > 0 && waitedMs < 20000) {
    await new Promise((r) => setTimeout(r, 150));
    waitedMs += 150;
  }

  // حارس الذاكرة لباقة 384MB: تهدئة تلقائية لو ارتفعت الذاكرة لإعطاء الـ GC فرصة تنظيفها
  let rssMb = getProcessRssMb();
  if (rssMb >= 235) {
    await new Promise((r) => setTimeout(r, 1200));
    rssMb = getProcessRssMb();
  }
  if (rssMb >= 295) {
    cachedScaledReviewTpl = null;
    await new Promise((r) => setTimeout(r, 2200));
    rssMb = getProcessRssMb();
    if (rssMb >= 305) {
      console.warn(`[mem] ضغط ذاكرة (${rssMb}MB) أثناء ${tag} — إيقاف مؤقت آمن لحماية البوت من حد 384MB.`);
      return { highMemory: true, rssMb };
    }
  }
  return { highMemory: false, rssMb };
}

function downscaleImageToFit(img, maxDim) {
  if (!img || !img.width || !img.height) return img;
  const largest = Math.max(img.width, img.height);
  if (largest <= maxDim) return img;
  const scale = maxDim / largest;
  const outW = Math.max(1, Math.round(img.width * scale));
  const outH = Math.max(1, Math.round(img.height * scale));
  return resizeImageBilinear(img, outW, outH);
}

function buildPinPreviewUrlCandidates(rawUrl) {
  const clean = String(rawUrl || '').split('?')[0];
  if (!clean) return [];
  // للـ GIF نحتاج originals حتى يبقى متحركاً، أما للصور الثابتة فنسخة 736x تستهلك ذاكرة أقل بـ 20 مرة وقت المعاينة
  if (/\.gif$/i.test(clean)) {
    return buildPinUrlCandidates(clean);
  }
  const list = [];
  if (/\/(?:originals|236x|474x|564x)\//i.test(clean)) {
    list.push(clean.replace(/\/(?:originals|236x|474x|564x)\//i, '/736x/'));
    list.push(clean);
  } else {
    list.push(clean);
  }
  return Array.from(new Set(list));
}

async function fetchDecodablePinterestImage(rawUrl, maxDim = 420) {
  const candidates = buildPinPreviewUrlCandidates(rawUrl);
  for (const url of candidates) {
    try {
      const mem = await yieldForPriorityWork('pin-fetch');
      if (mem.highMemory) return null;
      const buf = await fetchBuffer(url, 12000);
      if (!buf || buf.length < 4096 || buf.length > 5_000_000) continue;
      const isPng = isPngBuffer(buf);
      const isJpg = isJpegBuffer(buf);
      const isGif = isGifBuffer(buf);
      if (!isPng && !isJpg && !isGif) continue;
      const rawImg = await decodeImageBuffer(buf, url, url);
      if (!rawImg || !rawImg.width || !rawImg.height) continue;
      const origW = rawImg.width;
      const origH = rawImg.height;
      const avg = computeAvgColor(rawImg);
      // تصغير فوري لنسخة المعاينة لتقليل الذاكرة من ~35MB للصورة إلى أقل من 0.3MB فقط
      const img = downscaleImageToFit(rawImg, maxDim);
      const ext = isGif ? 'gif' : isPng ? 'png' : 'jpg';
      const animated = isGif ? isAnimatedGifBuffer(buf) : false;
      return { url, ext, animated, origW, origH, img, avg };
    } catch {
      // نجرب النسخة التالية
    }
  }
  return null;
}

// جلسة بنترست المباشرة (www.pinterest.com) — أسرع وأثبت على سيرفرات الاستضافة بدون حظر DuckDuckGo
let pinterestSessionCache = { csrf: '', cookie: '', fetchedAt: 0 };
let ddgBlockedUntil = 0;

async function getPinterestDirectSession(forceRefresh = false) {
  const now = Date.now();
  if (
    !forceRefresh &&
    pinterestSessionCache.csrf &&
    now - pinterestSessionCache.fetchedAt < 20 * 60 * 1000
  ) {
    return pinterestSessionCache;
  }
  const home = await fetch('https://www.pinterest.com/', {
    headers: { 'User-Agent': PIN_UA, 'Accept-Language': 'en-US,en;q=0.9' },
    signal: AbortSignal.timeout(10000),
  });
  const setCookies =
    typeof home.headers.getSetCookie === 'function'
      ? home.headers.getSetCookie()
      : [home.headers.get('set-cookie') || ''];
  const cookie = setCookies
    .map((c) => String(c || '').split(';')[0].trim())
    .filter(Boolean)
    .join('; ');
  const csrf = (cookie.match(/csrftoken=([^;]+)/) || [])[1] || '';
  if (csrf) {
    pinterestSessionCache = { csrf, cookie, fetchedAt: now };
  }
  return pinterestSessionCache;
}

async function fetchPinterestSearchDirect(query, retryAuth = true) {
  const session = await getPinterestDirectSession(false);
  if (!session.csrf) return [];

  const data = JSON.stringify({
    options: { query, scope: 'pins', page_size: 30, rsources: [] },
    context: {},
  });
  const apiUrl = `https://www.pinterest.com/resource/BaseSearchResource/get/?source_url=${encodeURIComponent(
    '/search/pins/?q=' + encodeURIComponent(query)
  )}&data=${encodeURIComponent(data)}`;

  const res = await fetch(apiUrl, {
    headers: {
      'User-Agent': PIN_UA,
      Accept: 'application/json, text/javascript, */*, q=0.01',
      'X-Requested-With': 'XMLHttpRequest',
      'X-CSRFToken': session.csrf,
      'X-Pinterest-AppState': 'active',
      'X-Pinterest-PWS-Handler': 'www/search/[scope].js',
      Referer: 'https://www.pinterest.com/',
      Cookie: session.cookie,
    },
    signal: AbortSignal.timeout(10000),
  });

  if (res.status === 403 && retryAuth) {
    await getPinterestDirectSession(true);
    return fetchPinterestSearchDirect(query, false);
  }
  if (!res.ok) {
    console.warn(`[pin] pinterest direct status=${res.status} q="${query}"`);
    return [];
  }

  const json = await res.json().catch(() => null);
  const results = Array.isArray(json?.resource_response?.data?.results)
    ? json.resource_response.data.results
    : [];

  const out = [];
  for (const p of results) {
    const imgObj = p?.images?.orig || p?.images?.['736x'] || null;
    const url = String(imgObj?.url || '').split('?')[0];
    if (!url || !/^https?:\/\/i\.pinimg\.com\//i.test(url)) continue;
    if (!/\.(?:jpg|jpeg|png|gif)$/i.test(url)) continue;
    if (url.includes('facebook_share') || url.includes('/avatars/')) continue;

    const meta = {
      title: `${p?.grid_title || ''} ${p?.title || ''} ${p?.description || ''} ${p?.seo_alt_text || ''}`,
      url: p?.link || '',
      image: url,
    };
    if (!isAllowedPinterestResult(meta)) continue;

    out.push({
      url,
      w: Number(imgObj?.width || 0),
      h: Number(imgObj?.height || 0),
    });
  }
  return out;
}

async function fetchPinterestSearchViaDdg(query, layout = '') {
  if (Date.now() < ddgBlockedUntil) return [];
  const fullQ = `site:pinterest.com ${query} ${PIN_NEGATIVE_QUERY_SUFFIX}`;
  const pageRes = await fetch(
    `https://duckduckgo.com/?q=${encodeURIComponent(fullQ)}&iax=images&ia=images&kp=1`,
    {
      headers: { 'User-Agent': PIN_UA, 'Accept-Language': 'en-US,en;q=0.9' },
      signal: AbortSignal.timeout(10000),
    }
  );
  if (!pageRes.ok) {
    ddgBlockedUntil = Date.now() + 15 * 60 * 1000;
    console.warn(`[pin] duckduckgo blocked (page status=${pageRes.status}) — التبديل لمحرك بنترست المباشر.`);
    return [];
  }
  const html = await pageRes.text();
  const vqdMatch =
    html.match(/vqd=([0-9a-zA-Z_-]+)/) || html.match(/vqd:\s*["']([^"']+)["']/);
  if (!vqdMatch) {
    ddgBlockedUntil = Date.now() + 15 * 60 * 1000;
    return [];
  }

  const f = layout ? `,,,layout:${layout},` : ',,,,';
  const apiUrl = `https://duckduckgo.com/i.js?l=us-en&o=json&q=${encodeURIComponent(
    fullQ
  )}&vqd=${encodeURIComponent(vqdMatch[1])}&f=${encodeURIComponent(f)}&p=1`;

  const apiRes = await fetch(apiUrl, {
    headers: {
      'User-Agent': PIN_UA,
      Referer: 'https://duckduckgo.com/',
      Accept: 'application/json, text/javascript, */*; q=0.01',
    },
    signal: AbortSignal.timeout(10000),
  });
  if (!apiRes.ok) {
    ddgBlockedUntil = Date.now() + 15 * 60 * 1000;
    return [];
  }
  const json = await apiRes.json().catch(() => null);
  const results = Array.isArray(json?.results) ? json.results : [];

  return results
    .filter((item) => {
      const u = String(item?.image || '');
      if (!/^https?:\/\/i\.pinimg\.com\//i.test(u)) return false;
      if (!/\.(?:jpg|jpeg|png|gif)(?:\?|$)/i.test(u)) return false;
      if (u.includes('facebook_share') || u.includes('/avatars/')) return false;
      if (!isAllowedPinterestResult(item)) return false;
      return true;
    })
    .map((item) => ({
      url: String(item.image).split('?')[0],
      w: Number(item.width || 0),
      h: Number(item.height || 0),
    }));
}

async function fetchWallhavenFallback(query) {
  try {
    const cleanQ = query
      .replace(/\b(banner|header|pfp|icon|twitter|gif|real|photo|photography)\b/gi, '')
      .trim()
      .split(/\s+/)
      .slice(0, 3)
      .join(' ');
    if (!cleanQ) return [];
    // categories=100 (صور واقعية عامة بدون أنمي وبدون أشخاص/بنات) | purity=100 (آمن تماماً 100%)
    const url = `https://wallhaven.cc/api/v1/search?q=${encodeURIComponent(
      cleanQ
    )}&categories=100&purity=100&sorting=relevance`;
    const r = await fetch(url, {
      headers: { 'User-Agent': PIN_UA },
      signal: AbortSignal.timeout(10000),
    });
    if (!r.ok) return [];
    const j = await r.json().catch(() => null);
    const list = Array.isArray(j?.data) ? j.data : [];
    return list
      .filter((x) => x?.path && /\.(?:jpg|jpeg|png)$/i.test(x.path))
      .map((x) => ({
        url: x.path,
        w: Number(x.dimension_x || 0),
        h: Number(x.dimension_y || 0),
      }));
  } catch {
    return [];
  }
}

async function fetchPinterestSearchImages(query, layout = '') {
  // 1) المحرك الأساسي: البحث المباشر في بنترست (www.pinterest.com) — يعمل بثبات على الاستضافة
  let directItems = [];
  try {
    const pinQ =
      layout === 'Wide' && !/\b(header|banner|horizontal|wallpaper|gif)\b/i.test(query)
        ? `${query} twitter header`
        : query;
    directItems = await fetchPinterestSearchDirect(pinQ);
  } catch (err) {
    console.warn(`[pin] تعذر البحث المباشر في بنترست (${query}):`, err.message);
  }
  if (directItems.length > 0) return directItems;

  // 2) بديل 1: DuckDuckGo (إن لم يكن محظوراً على IP الاستضافة)
  let ddgItems = [];
  try {
    ddgItems = await fetchPinterestSearchViaDdg(query, layout);
  } catch {
    ddgItems = [];
  }
  if (ddgItems.length > 0) return ddgItems;

  // 3) بديل 2: Wallhaven SFW للتصوير الواقعي
  return fetchWallhavenFallback(query);
}

async function fetchPinterestBoardUrls(boardUrl) {
  const normalized = normalizePinterestBoardUrl(boardUrl);
  if (!normalized) return [];
  const seenHashes = new Set();
  const urls = [];

  const collectFromText = (txt) => {
    const cleaned = String(txt || '').replace(/\\\//g, '/');
    const matches =
      cleaned.match(
        /https?:\/\/i\.pinimg\.com\/(?:originals|736x|564x|474x|236x)\/[a-zA-Z0-9_/-]+\.(?:jpg|jpeg|png|gif)/gi
      ) || [];
    for (const u of matches) {
      if (u.includes('facebook_share') || u.includes('/avatars/')) continue;
      const hash = extractPinHash(u);
      if (!hash || seenHashes.has(hash)) continue;
      seenHashes.add(hash);
      urls.push(u);
    }
  };

  try {
    const rssUrl = normalized.replace(/\/$/, '') + '.rss';
    const r = await fetch(rssUrl, {
      headers: { 'User-Agent': PIN_UA },
      signal: AbortSignal.timeout(10000),
    });
    if (r.ok) collectFromText(await r.text());
  } catch {
    // ignore
  }

  try {
    const r2 = await fetch(normalized, {
      headers: { 'User-Agent': PIN_UA, 'Accept-Language': 'en-US,en;q=0.9' },
      signal: AbortSignal.timeout(10000),
    });
    if (r2.ok) collectFromText(await r2.text());
  } catch {
    // ignore
  }

  return urls;
}

function shuffleInPlace(arr) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

const BITMAP_FONT_5X7 = {
  '#': ['01010', '11111', '01010', '01010', '11111', '01010', '00000'],
  '0': ['01110', '10001', '10011', '10101', '11001', '10001', '01110'],
  '1': ['00100', '01100', '00100', '00100', '00100', '00100', '01110'],
  '2': ['01110', '10001', '00001', '00110', '01000', '10000', '11111'],
  '3': ['11110', '00001', '00001', '01110', '00001', '00001', '11110'],
  '4': ['00010', '00110', '01010', '10010', '11111', '00010', '00010'],
  '5': ['11111', '10000', '11110', '00001', '00001', '10001', '01110'],
  '6': ['01110', '10000', '11110', '10001', '10001', '10001', '01110'],
  '7': ['11111', '00001', '00010', '00100', '01000', '01000', '01000'],
  '8': ['01110', '10001', '10001', '01110', '10001', '10001', '01110'],
  '9': ['01110', '10001', '10001', '01111', '00001', '00010', '01100'],
  G: ['01110', '10001', '10000', '10111', '10001', '10001', '01110'],
  I: ['01110', '00100', '00100', '00100', '00100', '00100', '01110'],
  F: ['11111', '10000', '11110', '10000', '10000', '10000', '10000'],
  ' ': ['00000', '00000', '00000', '00000', '00000', '00000', '00000'],
};

function stampReviewBadgeOnJpeg(jpegBuf, num, isGif = false) {
  try {
    const decoded = jpeg.decode(jpegBuf, { useTArray: true, formatAsRGBA: true });
    const { width, height, data } = decoded;
    const label = isGif ? `#${num} GIF` : `#${num}`;
    const scale = 3;
    const charW = 6 * scale;
    const padX = 12;
    const padY = 9;
    const boxW = label.length * charW - scale + padX * 2;
    const boxH = 7 * scale + padY * 2;
    const startX = 14;
    const startY = 14;

    // رسم خلفية داكنة شبه شفافة مع حد خفيف في الزاوية اليسرى العلوية لصورة المراجعة فقط
    for (let y = startY; y < Math.min(height, startY + boxH); y++) {
      for (let x = startX; x < Math.min(width, startX + boxW); x++) {
        const idx = (y * width + x) * 4;
        const isBorder =
          x === startX ||
          x === startX + boxW - 1 ||
          y === startY ||
          y === startY + boxH - 1;
        if (isBorder) {
          data[idx] = 255;
          data[idx + 1] = 255;
          data[idx + 2] = 255;
        } else {
          data[idx] = Math.round(data[idx] * 0.18 + 15 * 0.82);
          data[idx + 1] = Math.round(data[idx + 1] * 0.18 + 17 * 0.82);
          data[idx + 2] = Math.round(data[idx + 2] * 0.18 + 23 * 0.82);
        }
        data[idx + 3] = 255;
      }
    }

    // رسم الرقم والوسم بالأبيض الواضح
    for (let ci = 0; ci < label.length; ci++) {
      const glyph = BITMAP_FONT_5X7[label[ci]];
      if (!glyph) continue;
      const gx = startX + padX + ci * charW;
      const gy = startY + padY;
      for (let row = 0; row < 7; row++) {
        for (let col = 0; col < 5; col++) {
          if (glyph[row][col] !== '1') continue;
          for (let sy = 0; sy < scale; sy++) {
            for (let sx = 0; sx < scale; sx++) {
              const px = gx + col * scale + sx;
              const py = gy + row * scale + sy;
              if (px >= width || py >= height) continue;
              const idx = (py * width + px) * 4;
              data[idx] = 255;
              data[idx + 1] = 255;
              data[idx + 2] = 255;
              data[idx + 3] = 255;
            }
          }
        }
      }
    }

    return encodeJpegBuffer({ width, height, data }, 84);
  } catch {
    return jpegBuf;
  }
}

let cachedScaledReviewTpl = null;
async function renderCompactReviewJpeg(bannerImg, avatarImg) {
  const outW = 624;
  const scale = outW / config.template.width;
  const outH = Math.round(config.template.height * scale);
  if (!cachedScaledReviewTpl) {
    const tplImg = await getTemplateImage();
    cachedScaledReviewTpl = resizeImageBilinear(tplImg, outW, outH);
  }
  const composited = compositeSingleFrame(
    outW,
    outH,
    cachedScaledReviewTpl,
    bannerImg,
    avatarImg,
    scale
  );
  return encodeJpegBuffer(composited, 80);
}

async function collectPairsFromTopic(topicObj, maxPairs, usedHashes) {
  const pairs = [];
  const memStart = await yieldForPriorityWork('pin-topic');
  if (memStart.highMemory || pinGenState.stopRequested) return pairs;

  let wideItems = [];
  let squareItems = [];

  try {
    wideItems = await fetchPinterestSearchImages(topicObj.bannerQ, 'Wide');
  } catch {
    wideItems = [];
  }
  await yieldForPriorityWork('pin-topic-mid');
  if (pinGenState.stopRequested) return pairs;
  try {
    squareItems = await fetchPinterestSearchImages(topicObj.avatarQ, 'Square');
  } catch {
    squareItems = [];
  }

  // إن أرجع البحث العريض بعض الصور المربعة/الطولية نضمها لمخزون الأفاتار والعكس أيضاً
  const combinedForBanner = [...wideItems, ...squareItems];
  const combinedForAvatar = [...squareItems, ...wideItems];

  const banners = shuffleInPlace(
    combinedForBanner.filter((it) => {
      const h = extractPinHash(it.url);
      if (!h || usedHashes.has(h)) return false;
      if (it.w && it.h) return it.w >= 480 && it.h >= 180 && it.w / it.h >= 1.15;
      return true;
    })
  );

  const avatars = shuffleInPlace(
    combinedForAvatar.filter((it) => {
      const h = extractPinHash(it.url);
      if (!h || usedHashes.has(h)) return false;
      if (it.w && it.h) {
        const ratio = it.w / it.h;
        // بنترست مليء بصور الأفاتار المربعة والطولية (2:3 و 3:4) — تُقصّ دائرياً بدقة داخل القالب
        return it.w >= 260 && it.h >= 260 && ratio >= 0.48 && ratio <= 1.45;
      }
      return true;
    })
  );

  if (banners.length === 0 || avatars.length === 0) {
    console.log(
      `[pin] موضوع "${topicObj.label}": wide=${wideItems.length} square=${squareItems.length} -> banners=${banners.length} avatars=${avatars.length}`
    );
    return pairs;
  }

  // نفحص عدداً محدوداً من الأفاتار المصغّرة (~0.15MB للواحدة) لمطابقة أقرب درجة لونية بدون استهلاك ذاكرة
  const avatarPool = [];
  const avatarTarget = Math.min(avatars.length, maxPairs + 3);
  const seenAvatarPoolHashes = new Set();
  for (const avCand of avatars) {
    if (pinGenState.stopRequested) break;
    if (avatarPool.length >= avatarTarget) break;
    const h = extractPinHash(avCand.url);
    if (!h || usedHashes.has(h) || seenAvatarPoolHashes.has(h)) continue;
    const dec = await fetchDecodablePinterestImage(avCand.url, 220);
    if (!dec) continue;
    const ratio = dec.origW / dec.origH;
    if (dec.origW < 260 || dec.origH < 260 || ratio < 0.45 || ratio > 1.55) continue;
    seenAvatarPoolHashes.add(h);
    avatarPool.push({ ...dec, hash: h });
  }

  if (avatarPool.length === 0) return pairs;

  const seenBannerHashes = new Set();
  for (const bnCand of banners) {
    if (pinGenState.stopRequested) break;
    if (pairs.length >= maxPairs || avatarPool.length === 0) break;
    const bh = extractPinHash(bnCand.url);
    if (!bh || usedHashes.has(bh) || seenBannerHashes.has(bh)) continue;
    seenBannerHashes.add(bh);
    const decBanner = await fetchDecodablePinterestImage(bnCand.url, 460);
    if (!decBanner) continue;
    if (
      decBanner.origW < 460 ||
      decBanner.origH < 170 ||
      decBanner.origW <= decBanner.origH * 1.12
    ) {
      continue;
    }

    // اختيار أقرب أفاتار في التدرج اللوني لنفس الموضوع
    let bestIdx = -1;
    let bestDist = Infinity;
    for (let i = 0; i < avatarPool.length; i++) {
      if (avatarPool[i].hash === bh) continue;
      const d = colorDistance(decBanner.avg, avatarPool[i].avg);
      if (d < bestDist) {
        bestDist = d;
        bestIdx = i;
      }
    }
    if (bestIdx === -1) continue;
    const chosenAvatar = avatarPool.splice(bestIdx, 1)[0];
    if (!chosenAvatar || chosenAvatar.hash === bh) continue;

    const previewJpeg = await renderCompactReviewJpeg(decBanner.img, chosenAvatar.img);
    // تحرير مراجع البكسل فوراً بعد ضغط JPEG
    decBanner.img = null;
    chosenAvatar.img = null;

    usedHashes.add(bh);
    usedHashes.add(chosenAvatar.hash);

    pairs.push({
      topic: topicObj.label,
      bannerUrl: decBanner.url,
      bannerExt: decBanner.ext,
      avatarUrl: chosenAvatar.url,
      avatarExt: chosenAvatar.ext,
      hasGif: Boolean(decBanner.animated || chosenAvatar.animated),
      previewJpeg,
    });

    const memStep = await yieldForPriorityWork('pin-pair');
    if (memStep.highMemory) break;
  }

  // تفريغ مخزون الأفاتار المتبقي فوراً لتنظيف الذاكرة
  avatarPool.length = 0;

  console.log(
    `[pin] موضوع "${topicObj.label}": تم تجهيز ${pairs.length} بروفايلات (RAM=${getProcessRssMb()}MB).`
  );
  return pairs;
}

async function collectPairsFromBoard(boardUrl, maxPairs, usedHashes) {
  const pairs = [];
  const memStart = await yieldForPriorityWork('pin-board');
  if (memStart.highMemory || pinGenState.stopRequested) return pairs;

  const urls = shuffleInPlace(await fetchPinterestBoardUrls(boardUrl));
  if (urls.length < 2) return pairs;

  const boardLabel = boardUrl
    .replace(/^https?:\/\/[^/]+\//i, '')
    .replace(/\/$/, '')
    .slice(0, 32);

  const bannerPool = [];
  const avatarPool = [];

  for (const rawUrl of urls) {
    if (pinGenState.stopRequested) break;
    if (bannerPool.length >= maxPairs + 2 && avatarPool.length >= maxPairs + 2) break;
    const h = extractPinHash(rawUrl);
    if (!h || usedHashes.has(h)) continue;
    const dec = await fetchDecodablePinterestImage(rawUrl, 440);
    if (!dec) continue;
    const ratio = dec.origW / dec.origH;
    if (ratio >= 1.2 && dec.origW >= 460 && dec.origH >= 170) {
      bannerPool.push({ ...dec, hash: h });
    } else if (ratio >= 0.48 && ratio <= 1.45 && dec.origW >= 260 && dec.origH >= 260) {
      dec.img = downscaleImageToFit(dec.img, 220);
      avatarPool.push({ ...dec, hash: h });
    }
  }

  for (const bn of bannerPool) {
    if (pairs.length >= maxPairs || avatarPool.length === 0) break;
    let bestIdx = 0;
    let bestDist = Infinity;
    for (let i = 0; i < avatarPool.length; i++) {
      const d = colorDistance(bn.avg, avatarPool[i].avg);
      if (d < bestDist) {
        bestDist = d;
        bestIdx = i;
      }
    }
    const av = avatarPool.splice(bestIdx, 1)[0];
    if (!av) break;
    const previewJpeg = await renderCompactReviewJpeg(bn.img, av.img);
    bn.img = null;
    av.img = null;
    usedHashes.add(bn.hash);
    usedHashes.add(av.hash);
    pairs.push({
      topic: `بورد: ${boardLabel}`,
      bannerUrl: bn.url,
      bannerExt: bn.ext,
      avatarUrl: av.url,
      avatarExt: av.ext,
      hasGif: Boolean(bn.animated || av.animated),
      previewJpeg,
    });
    const memStep = await yieldForPriorityWork('pin-board-pair');
    if (memStep.highMemory) break;
  }

  bannerPool.length = 0;
  avatarPool.length = 0;

  return pairs;
}

async function savePendingPinBatchToVault(batchId, batchPayload) {
  const vaultCh = await getVaultChannel();
  if (!vaultCh) return '';
  try {
    const jsonBuf = Buffer.from(JSON.stringify(batchPayload), 'utf8');
    const msg = await vaultCh.send({
      content: `دفعة مراجعة برق | \`${batchId}\` (${batchPayload.items.length} بروفايلات)`,
      files: [new AttachmentBuilder(jsonBuf, { name: `pin-batch-${batchId}.json` })],
    });
    return msg.id;
  } catch (err) {
    console.error(`[pin] تعذر حفظ نسخة الدفعة ${batchId} بالروم المخفي:`, err.message);
    return '';
  }
}

async function loadPendingPinBatch(batchId, vaultBatchMsgId = '') {
  const db = readPinBatchesDb();
  if (db[batchId] && Array.isArray(db[batchId].items) && db[batchId].items.length > 0) {
    return db[batchId];
  }
  if (vaultBatchMsgId) {
    const vaultCh = await getVaultChannel();
    if (vaultCh) {
      try {
        const msg = await vaultCh.messages.fetch(vaultBatchMsgId);
        const att = Array.from(msg.attachments.values()).find((a) =>
          (a.name || '').toLowerCase().endsWith('.json')
        );
        if (att?.url) {
          const buf = await fetchBuffer(att.url, 15000);
          const parsed = JSON.parse(buf.toString('utf8'));
          if (parsed && Array.isArray(parsed.items) && parsed.items.length > 0) {
            return parsed;
          }
        }
      } catch (err) {
        console.error(`[pin] فشل استرجاع الدفعة ${batchId} من الروم المخفي:`, err.message);
      }
    }
  }
  return null;
}

function extractMediaUrlsFromComponentsMessage(msg) {
  const mediaUrls = [];
  const stack = (msg?.components || []).map((c) =>
    typeof c.toJSON === 'function' ? c.toJSON() : c
  );
  while (stack.length > 0) {
    const node = stack.shift();
    if (!node || typeof node !== 'object') continue;
    if (Array.isArray(node.items)) {
      for (const it of node.items) {
        const u = it?.media?.url;
        if (typeof u === 'string' && u.startsWith('http')) mediaUrls.push(u);
      }
    }
    if (Array.isArray(node.components)) {
      for (const ch of node.components) stack.push(ch);
    }
  }
  if (mediaUrls.length === 0 && msg?.attachments) {
    for (const a of msg.attachments.values()) {
      if (a?.url) mediaUrls.push(a.url);
    }
  }
  return mediaUrls;
}

function buildReviewBatchComponents({
  batchIndex,
  totalBatches,
  items,
  mediaUrls,
  batchId,
  vaultBatchMsgId = '',
  excludedNums = [],
  statusLabel = null,
  disabled = false,
}) {
  const hexColor = (config.embed.color || '#2B2D31').replace('#', '');
  const accentInt = Number.parseInt(hexColor, 16) || 0x2b2d31;
  const container = new ContainerBuilder().setAccentColor(accentInt);

  const excludedSet = new Set(
    (excludedNums || [])
      .map((n) => Number(n))
      .filter((n) => Number.isInteger(n) && n >= 1 && n <= items.length)
  );
  const excludedSorted = Array.from(excludedSet).sort((a, b) => a - b);
  const keepCount = items.length - excludedSorted.length;

  const uniqueTopics = Array.from(new Set(items.map((it) => it.topic).filter(Boolean))).slice(0, 6);
  const batchTitle =
    batchIndex && totalBatches
      ? `## اقتراحات برق — دفعة ${batchIndex}/${totalBatches} (${items.length} بروفايلات)`
      : `## اقتراحات برق (${items.length} بروفايلات)`;
  const lines = [batchTitle];
  if (uniqueTopics.length > 0) lines.push(`المجالات: ${uniqueTopics.join(' · ')}`);
  if (excludedSorted.length > 0) {
    lines.push(`🚫 المستبعد حالياً: ${excludedSorted.map((n) => `#${n}`).join(' ، ')} (سيُنشر ${keepCount} فقط)`);
  }

  container.addTextDisplayComponents(new TextDisplayBuilder().setContent(lines.join('\n')));

  const gallery = new MediaGalleryBuilder();
  for (let i = 0; i < mediaUrls.length; i++) {
    gallery.addItems(new MediaGalleryItemBuilder().setURL(mediaUrls[i]));
  }
  container.addMediaGalleryComponents(gallery);

  container.addSeparatorComponents(
    new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Large)
  );

  // قائمة استبعاد متعددة الأرقام (#1 .. #10) — يختار الأرقام غير المرغوبة وينشر الباقي بالزر الوحيد
  if (!disabled && items.length > 0) {
    const selectCid = vaultBatchMsgId ? `pin_ex:${batchId}|${vaultBatchMsgId}` : `pin_ex:${batchId}`;
    const selectMenu = new StringSelectMenuBuilder()
      .setCustomId(selectCid)
      .setPlaceholder(
        excludedSorted.length > 0
          ? `🚫 مستبعد (${excludedSorted.map((n) => '#' + n).join(', ')}) — اضغط للتعديل`
          : '🚫 استبعاد أرقام معيّنة (اختياري) قبل الموافقة'
      )
      .setMinValues(0)
      .setMaxValues(items.length)
      .addOptions(
        items.map((it, idx) => {
          const num = idx + 1;
          const desc = `${it.topic || 'بروفايل'}${it.hasGif ? ' · GIF متحرك' : ''}`.slice(0, 95);
          return new StringSelectMenuOptionBuilder()
            .setLabel(`استبعاد رقم #${num}`)
            .setDescription(desc)
            .setValue(String(num))
            .setDefault(excludedSet.has(num));
        })
      );
    container.addActionRowComponents(new ActionRowBuilder().addComponents(selectMenu));
  }

  const excludedCsv = excludedSorted.join(',');
  const approveCid = `pin_ok:${batchId}|${vaultBatchMsgId || ''}|${excludedCsv}`;
  const defaultBtnLabel =
    keepCount === 0
      ? '🚫 تم استبعاد الكل (0 للنشر)'
      : excludedSorted.length > 0
        ? `✅ موافقة ونشر المتبقي (${keepCount} من ${items.length})`
        : `✅ موافقة ونشر الـ ${items.length} في الروم الأصلي`;

  const approveDisabled = disabled || keepCount === 0;
  const approveButton = new ButtonBuilder()
    .setCustomId(approveCid)
    .setLabel(statusLabel || defaultBtnLabel)
    .setStyle(approveDisabled ? ButtonStyle.Secondary : ButtonStyle.Success)
    .setDisabled(approveDisabled);

  container.addActionRowComponents(new ActionRowBuilder().addComponents(approveButton));
  return [container];
}

async function sendReviewBatchToApprovalChannel(approvalCh, batchIndex, totalBatches, pairs) {
  const batchId = crypto.randomBytes(5).toString('hex');
  const cleanItems = pairs.map((p) => ({
    topic: p.topic,
    bannerUrl: p.bannerUrl,
    bannerExt: p.bannerExt,
    avatarUrl: p.avatarUrl,
    avatarExt: p.avatarExt,
    hasGif: Boolean(p.hasGif),
  }));

  const batchRecord = {
    batchId,
    batchIndex,
    totalBatches,
    createdAt: Date.now(),
    published: false,
    excludedNums: [],
    items: cleanItems,
  };

  const vaultBatchMsgId = await savePendingPinBatchToVault(batchId, batchRecord);
  batchRecord.vaultBatchMsgId = vaultBatchMsgId;
  savePinBatchRecord(batchId, batchRecord);

  const filenames = pairs.map((_, idx) => `barq-p${idx + 1}.jpg`);
  const files = [];
  for (let idx = 0; idx < pairs.length; idx++) {
    await yieldForPriorityWork('pin-badge');
    const p = pairs[idx];
    const numberedBuf = stampReviewBadgeOnJpeg(p.previewJpeg, idx + 1, Boolean(p.hasGif));
    p.previewJpeg = null;
    files.push(new AttachmentBuilder(numberedBuf, { name: filenames[idx] }));
  }

  await approvalCh.send({
    flags: MessageFlags.IsComponentsV2,
    components: buildReviewBatchComponents({
      batchIndex,
      totalBatches,
      items: cleanItems,
      mediaUrls: filenames.map((f) => `attachment://${f}`),
      batchId,
      vaultBatchMsgId,
      excludedNums: [],
    }),
    files,
    allowedMentions: { parse: [] },
  });

  // تسجيل الروابط كمستخدمة فور إرسال الدفعة للمراجعة حتى لا تتكرر
  const usedUrls = [];
  for (const it of cleanItems) {
    usedUrls.push(it.bannerUrl, it.avatarUrl);
  }
  markPinHashesUsed(usedUrls);

  console.log(
    `[pin] تم إرسال دفعة ${batchIndex}/${totalBatches} (${cleanItems.length} بروفايلات | id=${batchId}) إلى روم الموافقة ${approvalCh.id}`
  );
  return batchId;
}

async function runPinterestBatchGeneration({
  totalProfiles = 10,
  batchSize = 10,
  customTopic = '',
  sourceLabel = 'manual',
} = {}) {
  if (pinGenState.running) {
    return { alreadyRunning: true, sentBatches: 0, sentProfiles: 0 };
  }

  const pinCfg = getPinterestSettings();
  const approvalCh = await client.channels.fetch(pinCfg.approvalChannelId).catch(() => null);
  if (!approvalCh || !approvalCh.isTextBased?.()) {
    console.error(`[pin] تعذر الوصول إلى روم الموافقة (${pinCfg.approvalChannelId}).`);
    return { ok: false, error: 'approval_channel_unavailable', sentBatches: 0, sentProfiles: 0 };
  }

  pinGenState = { running: true, stopRequested: false };
  const targetTotal = Math.max(1, Math.min(100, Number(totalProfiles) || 10));
  const perBatch = Math.max(1, Math.min(10, Number(batchSize) || 10));
  const totalBatches = Math.ceil(targetTotal / perBatch);
  let sentBatches = 0;
  let sentProfiles = 0;

  try {
    console.log(
      `[pin] بدء تجهيز ${targetTotal} بروفايل (${totalBatches} دفعات × ${perBatch}) [${sourceLabel}]...`
    );

    const usedHashes = readPinUsedSet();
    const userBoards = shuffleInPlace([...(pinCfg.boards || [])]);
    const topicQueue = customTopic
      ? [
          {
            label: customTopic,
            bannerQ: `${customTopic} aesthetic banner header wallpaper`,
            avatarQ: `${customTopic} aesthetic pfp icon avatar`,
          },
          {
            label: customTopic,
            bannerQ: `${customTopic} dark aesthetic wide wallpaper`,
            avatarQ: `${customTopic} character icon pfp`,
          },
        ]
      : shuffleInPlace([...PIN_CURATED_TOPICS]);

    let topicIdx = 0;
    let boardIdx = 0;
    let bufferPairs = [];
    let guardAttempts = 0;
    const maxAttempts = Math.max(40, totalBatches * 14);

    while (
      sentProfiles < targetTotal &&
      !pinGenState.stopRequested &&
      guardAttempts < maxAttempts
    ) {
      const memLoop = await yieldForPriorityWork('pin-gen-loop');
      if (memLoop.highMemory) {
        console.warn(`[pin] إيقاف الجولة مؤقتاً لحماية حد الذاكرة (${memLoop.rssMb}MB).`);
        break;
      }
      guardAttempts += 1;
      const neededNow = Math.min(perBatch - bufferPairs.length, targetTotal - sentProfiles - bufferPairs.length);

      let freshPairs = [];
      // ندمج بين بوردات بنترست المضافة والبحث التلقائي في المجالات والمسلسلات
      const useBoardThisStep =
        !customTopic && userBoards.length > 0 && boardIdx < userBoards.length && guardAttempts % 3 === 1;

      if (useBoardThisStep) {
        const bUrl = userBoards[boardIdx++];
        freshPairs = await collectPairsFromBoard(bUrl, Math.min(4, neededNow), usedHashes);
      } else {
        const topic = topicQueue[topicIdx % topicQueue.length];
        topicIdx += 1;
        const perTopicCap = customTopic ? neededNow : Math.min(3, neededNow);
        freshPairs = await collectPairsFromTopic(topic, perTopicCap, usedHashes);
      }

      if (freshPairs.length > 0) {
        bufferPairs.push(...freshPairs);
      }

      while (bufferPairs.length >= perBatch && sentProfiles < targetTotal) {
        const slice = bufferPairs.splice(0, perBatch);
        sentBatches += 1;
        await sendReviewBatchToApprovalChannel(approvalCh, sentBatches, totalBatches, slice);
        sentProfiles += slice.length;
        // فاصل هادئ بين الدفعات لحماية الذاكرة و Rate Limit مع إعطاء الأولوية لأزرار المعاينة والتحميل
        await new Promise((r) => setTimeout(r, 2000));
        const memAfterBatch = await yieldForPriorityWork('pin-after-batch');
        if (memAfterBatch.highMemory) break;
      }

      // تهدئة خفيفة بين طلبات البحث
      await new Promise((r) => setTimeout(r, 900));
    }

    // لو تبقّى أقل من 10 في آخر دفعة وما زلنا بحاجة لإرسالها
    if (bufferPairs.length > 0 && !pinGenState.stopRequested) {
      sentBatches += 1;
      await sendReviewBatchToApprovalChannel(approvalCh, sentBatches, totalBatches, bufferPairs);
      sentProfiles += bufferPairs.length;
      bufferPairs = [];
    }

    console.log(
      `[pin] انتهت الجولة [${sourceLabel}]: تم إرسال ${sentBatches} دفعات (${sentProfiles} بروفايل) إلى روم الموافقة.`
    );
    return { ok: true, sentBatches, sentProfiles, stopped: pinGenState.stopRequested };
  } catch (err) {
    console.error('[pin] خطأ أثناء تجهيز دفعات بنترست:', err);
    return { ok: false, error: err.message, sentBatches, sentProfiles };
  } finally {
    pinGenState.running = false;
    pinGenState.stopRequested = false;
  }
}

function getCurrentSaudiHalfDaySlot() {
  // توقيت السعودية (UTC+3): فترتين يومياً — صباحاً (00:00-11:59) ومساءً (12:00-23:59)
  const ksaNow = new Date(Date.now() + 3 * 60 * 60 * 1000);
  const y = ksaNow.getUTCFullYear();
  const m = String(ksaNow.getUTCMonth() + 1).padStart(2, '0');
  const d = String(ksaNow.getUTCDate()).padStart(2, '0');
  const half = ksaNow.getUTCHours() >= 12 ? 'PM' : 'AM';
  return `${y}-${m}-${d}-${half}`;
}

let pinSchedulerTimer = null;
function startPinterestScheduler() {
  if (pinSchedulerTimer) clearInterval(pinSchedulerTimer);
  const cfg = getPinterestSettings();
  if (!cfg.lastSlotKey) {
    // في أول تشغيل نسجّل الفترة الحالية حتى يبدأ النشر التلقائي في الموعد التالي (12 ظهراً / 12 منتصف الليل بتوقيت السعودية) ويمكن التجربة فوراً بـ !pin
    savePinterestSettings({ lastSlotKey: getCurrentSaudiHalfDaySlot() });
  }
  console.log(
    `[pin] نظام بنترست جاهز — روم الموافقة: ${cfg.approvalChannelId} | الجدولة التلقائية: ${
      cfg.enabled ? 'مفعّلة (مرتين يومياً × 100 بروفايل مقسّمة 10/10)' : 'متوقفة'
    }`
  );

  pinSchedulerTimer = setInterval(async () => {
    try {
      const liveCfg = getPinterestSettings();
      if (!liveCfg.enabled) return;
      if (pinGenState.running) return;
      const slot = getCurrentSaudiHalfDaySlot();
      if (slot === liveCfg.lastSlotKey) return;

      savePinterestSettings({ lastSlotKey: slot });
      await runPinterestBatchGeneration({
        totalProfiles: liveCfg.profilesPerRun || 100,
        batchSize: liveCfg.batchSize || 10,
        sourceLabel: `auto-${slot}`,
      });
    } catch (err) {
      console.error('[pin] خطأ في الجدولة التلقائية:', err.message);
    }
  }, 5 * 60 * 1000);
}

client.once('clientReady', async () => {
  console.log(`تم تشغيل ${config.botName} بنجاح: ${client.user.tag}`);
  cleanupTempFilesOnStartup();
  const envWatch = (process.env.WATCH_CHANNEL_ID || config.watchChannelId || '').trim();
  if (envWatch) {
    console.log(`[auto] الرصد التلقائي مفعّل للروم: ${envWatch}`);
  }
  const vaultCh = await getVaultChannel();
  if (vaultCh) {
    console.log(`[vault] الروم المخفي جاهز للحفظ والاسترجاع: #${vaultCh.name || vaultCh.id} (${vaultCh.id})`);
  } else if (VAULT_CHANNEL_ID) {
    console.warn(`[vault] تنبيه: تعذر الوصول إلى الروم المخفي (${VAULT_CHANNEL_ID}) — تأكد من صلاحيات البوت فيه.`);
  }
  startTelegramPoller();
  startPinterestScheduler();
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

    // إيقاف تجهيز اقتراحات بنترست الجاري
    if (text === '!pinstop') {
      if (pinGenState.running) {
        pinGenState.stopRequested = true;
        await message.react('🛑').catch(() => {});
      }
      return;
    }

    // إضافة بورد بنترست عام للمصادر (!pinadd https://www.pinterest.com/user/board/)
    if (text.startsWith('!pinadd ')) {
      const arg = rawText.slice(8).trim();
      const boardUrl = normalizePinterestBoardUrl(arg);
      if (!boardUrl) {
        await message.reply('أرسل رابط بورد بنترست صحيح مثل: `!pinadd https://www.pinterest.com/username/board/`').catch(() => {});
        return;
      }
      const pinCfg = getPinterestSettings();
      const boards = Array.from(new Set([...(pinCfg.boards || []), boardUrl]));
      savePinterestSettings({ boards });
      await message.reply(`تمت إضافة البورد بنجاح (إجمالي البوردات: ${boards.length}):\n${boardUrl}`).catch(() => {});
      return;
    }

    // عرض قائمة بوردات بنترست وحالة الجدولة
    if (text === '!pinlist') {
      const pinCfg = getPinterestSettings();
      const listTxt =
        pinCfg.boards.length > 0
          ? pinCfg.boards.map((b, i) => `${i + 1}. ${b}`).join('\n')
          : 'لا توجد بوردات مضافة بعد (البوت يسحب تلقائياً من أكثر من 50 مجالاً ومسلسلاً).';
      await message
        .reply(
          `روم الموافقة: <#${pinCfg.approvalChannelId}>\nالجدولة التلقائية (مرتين يومياً × 100 بروفايل مقسّمة 10/10): **${
            pinCfg.enabled ? 'مفعّلة' : 'متوقفة'
          }**\nالبوردات المضافة:\n${listTxt}`
        )
        .catch(() => {});
      return;
    }

    // حذف بورد بنترست بالرقم (!pindel 1)
    if (text.startsWith('!pindel ')) {
      const idx = Number.parseInt(rawText.slice(8).trim(), 10) - 1;
      const pinCfg = getPinterestSettings();
      if (Number.isNaN(idx) || idx < 0 || idx >= pinCfg.boards.length) {
        await message.reply('رقم البورد غير صحيح. استخدم `!pinlist` لمعرفة الأرقام.').catch(() => {});
        return;
      }
      const removed = pinCfg.boards.splice(idx, 1)[0];
      savePinterestSettings({ boards: pinCfg.boards });
      await message.reply(`تم حذف البورد: ${removed}`).catch(() => {});
      return;
    }

    // تشغيل أو إيقاف الجدولة التلقائية لبنترست (!pinauto on / !pinauto off)
    if (text === '!pinauto on' || text === '!pinauto off') {
      const nextEnabled = text.endsWith('on');
      savePinterestSettings({ enabled: nextEnabled });
      await message
        .reply(
          nextEnabled
            ? 'تم تفعيل الجدولة التلقائية: مرتين يومياً (12 ظهراً و12 منتصف الليل بتوقيت السعودية) × 100 بروفايل مقسّمة 10/10.'
            : 'تم إيقاف الجدولة التلقائية لاقتراحات بنترست.'
        )
        .catch(() => {});
      return;
    }

    // توليد اقتراحات بنترست وإرسالها لروم الموافقة (!pin أو !pin 100 أو !pin breaking bad)
    if (text === '!pin' || text.startsWith('!pin ')) {
      if (pinGenState.running) {
        await message.react('⏳').catch(() => {});
        return;
      }
      const arg = rawText.slice(4).trim();
      let count = 10;
      let customTopic = '';
      if (arg) {
        if (/^\d+$/.test(arg)) {
          count = Math.max(10, Math.min(100, Number.parseInt(arg, 10)));
        } else {
          customTopic = arg;
          count = 10;
        }
      }
      await message.react('⚡').catch(() => {});
      runPinterestBatchGeneration({
        totalProfiles: count,
        batchSize: 10,
        customTopic,
        sourceLabel: customTopic ? `topic:${customTopic}` : `cmd:${count}`,
      }).then((res) => {
        message.react(res?.sentProfiles > 0 ? '✅' : '⚠️').catch(() => {});
      });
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
    // التأكد من أبعاد الصور المستخرجة من الإمبدات أو الروابط قبل تصنيفها (افاتار أم بنر)
    await Promise.all(images.slice(0, 2).map((img) => ensureImageDimensions(img)));

    const pairKey = `${message.channel.id}:${message.author.id}`;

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

    // قائمة استبعاد أرقام معيّنة من الدفعة قبل الموافقة (pin_ex:<batchId>|<vaultBatchMsgId>)
    if (interaction.isStringSelectMenu() && interaction.customId.startsWith('pin_ex:')) {
      activeInteractiveCount += 1;
      try {
        const member =
          interaction.member ||
          (interaction.guild
            ? await interaction.guild.members.fetch(interaction.user.id).catch(() => null)
            : null);
        if (!isAuthorizedBotUser(interaction.guild, member, interaction.user.id)) {
          return interaction.reply({
            content: 'هذه القائمة مخصصة لصاحب السيرفر أو رتبة الإدارة فقط.',
            flags: MessageFlags.Ephemeral,
          });
        }

        const payload = interaction.customId.slice('pin_ex:'.length);
        const [batchId, vaultBatchMsgId = ''] = payload.split('|');

        if (pinPublishActiveBatches.has(batchId)) {
          return interaction.reply({
            content: 'جاري نشر هذه الدفعة بالفعل ولا يمكن تعديلها الآن.',
            flags: MessageFlags.Ephemeral,
          });
        }

        const batch = await loadPendingPinBatch(batchId, vaultBatchMsgId);
        if (!batch || !Array.isArray(batch.items) || batch.items.length === 0) {
          return interaction.reply({
            content: 'تعذر العثور على بيانات هذه الدفعة.',
            flags: MessageFlags.Ephemeral,
          });
        }

        if (batch.published) {
          return interaction.reply({
            content: 'تم نشر هذه الدفعة مسبقاً في الروم الأصلي.',
            flags: MessageFlags.Ephemeral,
          });
        }

        const excludedNums = (interaction.values || [])
          .map((v) => Number.parseInt(v, 10))
          .filter((n) => Number.isInteger(n) && n >= 1 && n <= batch.items.length)
          .sort((a, b) => a - b);

        batch.excludedNums = excludedNums;
        savePinBatchRecord(batchId, batch);

        const mediaUrls = extractMediaUrlsFromComponentsMessage(interaction.message);
        if (mediaUrls.length === 0) {
          return interaction.reply({
            content:
              excludedNums.length > 0
                ? `تم تحديث المستبعد: ${excludedNums.map((n) => '#' + n).join(' ، ')}`
                : 'تم إلغاء جميع الاستبعادات — سيتم نشر الكل عند الموافقة.',
            flags: MessageFlags.Ephemeral,
          });
        }

        await interaction.update({
          flags: MessageFlags.IsComponentsV2,
          components: buildReviewBatchComponents({
            batchIndex: batch.batchIndex,
            totalBatches: batch.totalBatches,
            items: batch.items,
            mediaUrls,
            batchId,
            vaultBatchMsgId: vaultBatchMsgId || batch.vaultBatchMsgId || '',
            excludedNums,
          }),
        });
        return;
      } finally {
        activeInteractiveCount = Math.max(0, activeInteractiveCount - 1);
      }
    }

    // زر الموافقة الوحيد تحت كل 10 بروفايلات في روم المراجعة (1587974113501118534)
    if (interaction.isButton() && interaction.customId.startsWith('pin_ok:')) {
      const member =
        interaction.member ||
        (interaction.guild
          ? await interaction.guild.members.fetch(interaction.user.id).catch(() => null)
          : null);
      if (!isAuthorizedBotUser(interaction.guild, member, interaction.user.id)) {
        return interaction.reply({
          content: 'هذا الزر مخصص لصاحب السيرفر أو رتبة الإدارة فقط.',
          flags: MessageFlags.Ephemeral,
        });
      }

      await interaction.deferReply({ flags: MessageFlags.Ephemeral });

      const payload = interaction.customId.slice('pin_ok:'.length);
      const [batchId, vaultBatchMsgId = '', excludedCsv = ''] = payload.split('|');

      if (pinPublishActiveBatches.has(batchId)) {
        await interaction.editReply({ content: 'جاري نشر هذه الدفعة بالفعل، انتظر لحظة.' });
        return;
      }

      const batch = await loadPendingPinBatch(batchId, vaultBatchMsgId);
      if (!batch || !Array.isArray(batch.items) || batch.items.length === 0) {
        await interaction.editReply({ content: 'تعذر العثور على بيانات هذه الدفعة.' });
        return;
      }

      if (batch.published) {
        await interaction.editReply({ content: 'تم نشر هذه الدفعة مسبقاً في الروم الأصلي.' });
        return;
      }

      const excludedFromBtn = excludedCsv
        ? excludedCsv
            .split(',')
            .map((s) => Number.parseInt(s.trim(), 10))
            .filter((n) => Number.isInteger(n) && n >= 1 && n <= batch.items.length)
        : [];
      const excludedNums =
        excludedFromBtn.length > 0
          ? excludedFromBtn
          : Array.isArray(batch.excludedNums)
            ? batch.excludedNums
            : [];
      const excludedSet = new Set(excludedNums);

      const itemsToPublish = batch.items.filter((_, idx) => !excludedSet.has(idx + 1));
      if (itemsToPublish.length === 0) {
        await interaction.editReply({ content: 'تم استبعاد جميع البروفايلات في هذه الدفعة — لا يوجد شيء للنشر.' });
        return;
      }

      const targetChannelId =
        getWatchChannelId(interaction.guildId) || config.watchChannelId || '1567001669471047750';
      const targetChannel = await client.channels.fetch(targetChannelId).catch(() => null);
      if (!targetChannel || !targetChannel.isTextBased?.()) {
        await interaction.editReply({ content: `تعذر الوصول إلى الروم الأصلي (${targetChannelId}).` });
        return;
      }

      pinPublishActiveBatches.add(batchId);
      await interaction.editReply({
        content: `تمت الموافقة — جاري نشر ${itemsToPublish.length} بروفايلات في <#${targetChannel.id}>${
          excludedSet.size > 0 ? ` (مع استبعاد ${excludedSet.size})` : ''
        }...`,
      });

      const updateReviewStatus = async (label, disabled = true) => {
        try {
          const mediaUrls = extractMediaUrlsFromComponentsMessage(interaction.message);
          if (mediaUrls.length === 0) return;
          await interaction.message.edit({
            flags: MessageFlags.IsComponentsV2,
            components: buildReviewBatchComponents({
              batchIndex: batch.batchIndex,
              totalBatches: batch.totalBatches,
              items: batch.items,
              mediaUrls,
              batchId,
              vaultBatchMsgId: vaultBatchMsgId || batch.vaultBatchMsgId || '',
              excludedNums,
              statusLabel: label,
              disabled,
            }),
          });
        } catch {
          // لو تعذر تعديل رسالة المراجعة نكمل النشر بدون توقف
        }
      };

      await updateReviewStatus(`⏳ جاري نشر ${itemsToPublish.length} بروفايلات...`, true);

      let publishedCount = 0;
      let failedCount = 0;
      try {
        for (let i = 0; i < itemsToPublish.length; i++) {
          // إعطاء أولوية فورية لأي مستخدم يضغط معاينة أو تحميل أثناء نشر الدفعة
          await yieldForPriorityWork('pin-publish');
          const item = itemsToPublish[i];
          try {
            const bannerExt = item.bannerExt || 'jpg';
            const avatarExt = item.avatarExt || 'jpg';
            const mimeFor = (ext) =>
              ext === 'gif' ? 'image/gif' : ext === 'png' ? 'image/png' : 'image/jpeg';
            const job = await buildEmbedJob({
              bannerAtt: {
                name: `banner.${bannerExt}`,
                url: item.bannerUrl,
                proxyURL: item.bannerUrl,
                contentType: mimeFor(bannerExt),
              },
              avatarAtt: {
                name: `avatar.${avatarExt}`,
                url: item.avatarUrl,
                proxyURL: item.avatarUrl,
                contentType: mimeFor(avatarExt),
              },
              executorId: interaction.user.id,
            });
            await targetChannel.send(job.payload);
            publishedCount += 1;
          } catch (itemErr) {
            failedCount += 1;
            console.error(`[pin] تعذر نشر العنصر ${i + 1} من الدفعة ${batchId}:`, itemErr.message);
          }
          await new Promise((r) => setTimeout(r, 1800));
        }

        batch.published = true;
        batch.publishedAt = Date.now();
        batch.excludedNums = excludedNums;
        savePinBatchRecord(batchId, batch);

        const doneLabel = `✅ تم النشر في الروم الأصلي (${publishedCount}/${itemsToPublish.length})`;
        await updateReviewStatus(doneLabel, true);
        await interaction
          .editReply({
            content: `${doneLabel}${excludedSet.size > 0 ? ` · تم استبعاد ${excludedSet.size}` : ''}${
              failedCount > 0 ? ` · فشل ${failedCount}` : ''
            }.`,
          })
          .catch(() => {});
      } finally {
        pinPublishActiveBatches.delete(batchId);
      }
      return;
    }

    if (
      interaction.isButton() &&
      (interaction.customId.startsWith('barq_pv:') || interaction.customId.startsWith('barq_dl:'))
    ) {
      // أولوية قصوى فورية: نوقف أي سحب/نشر خلفي مؤقتاً حتى يرد البوت على المعاينة أو التحميل فوراً
      activeInteractiveCount += 1;
      try {
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });

      const isDownload = interaction.customId.startsWith('barq_dl:');
      const payloadPart = interaction.customId.slice(interaction.customId.indexOf(':') + 1);
      const [postId, metaPart = ''] = payloadPart.split('|');

      const vaultIdsFromButton = metaPart.startsWith('v:')
        ? metaPart
            .slice(2)
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean)
        : [];
      const packToken = metaPart.startsWith('v:') ? '' : metaPart;

      const local = loadLocalFilesForPost(postId);
      let fileItems = local.files
        .map((f, idx) => {
          try {
            const data = fs.readFileSync(f.localFile);
            const ext = getExtension(f.localFile || f.renamedName || 'image.png');
            const discordName =
              f.role === 'banner'
                ? `barq-banner.${ext}`
                : f.role === 'avatar'
                  ? `barq-avatar.${ext}`
                  : `barq-${idx + 1}.${ext}`;
            return {
              role: f.role || 'image',
              zipName: f.renamedName || discordName,
              discordName,
              data,
            };
          } catch {
            return null;
          }
        })
        .filter((f) => f && f.data && f.data.length > 0);

      let localZipBuf = null;
      if (local.zipFile && fs.existsSync(local.zipFile)) {
        try {
          localZipBuf = fs.readFileSync(local.zipFile);
        } catch {
          localZipBuf = null;
        }
      }

      // إذا كان ملف الـ ZIP موجوداً في data/uploads بدون صور مفكوكة، نفكه محلياً لزر المعاينة
      if (fileItems.length === 0 && localZipBuf && localZipBuf.length > 0) {
        const unpacked = extractUtf8ZipBuffer(localZipBuf);
        if (unpacked.length > 0) {
          fileItems = unpacked.map((e, idx) => {
            const ext = getExtension(e.name || 'image.png');
            return {
              role: idx === 0 ? 'banner' : idx === 1 ? 'avatar' : 'image',
              zipName: e.name,
              discordName: `barq-${idx + 1}.${ext}`,
              data: e.data,
            };
          });
        }
      }

      // 1) إذا لم توجد الملفات محلياً (مثلاً بعد نشر جديد في الاستضافة)، نجلبها مباشرة من الروم المخفي
      const vaultMsgIds =
        vaultIdsFromButton.length > 0
          ? vaultIdsFromButton
          : Array.isArray(local.record?.vaultMsgIds)
            ? local.record.vaultMsgIds
            : [];

      if (fileItems.length === 0 && vaultMsgIds.length > 0) {
        const vaultFiles = await loadFilesFromVaultChannel(vaultMsgIds);
        if (vaultFiles.length > 0) {
          fileItems = vaultFiles;
          // حفظ نسخة كاش محلية سريعة لطلبات لاحقة
          try {
            const postFolder = path.join(UPLOADS_DIR, postId);
            fs.mkdirSync(postFolder, { recursive: true });
            const cachedList = [];
            for (let i = 0; i < vaultFiles.length; i++) {
              const vf = vaultFiles[i];
              const fname =
                vf.role === 'banner'
                  ? `banner.${vf.ext}`
                  : vf.role === 'avatar'
                    ? `avatar.${vf.ext}`
                    : `file-${i + 1}.${vf.ext}`;
              const localFile = path.join(postFolder, fname);
              fs.writeFileSync(localFile, vf.data);
              cachedList.push({ role: vf.role, renamedName: vf.zipName, localFile });
            }
            const builtZip = createUtf8ZipBuffer(
              vaultFiles.map((vf) => ({ name: vf.zipName, data: vf.data }))
            );
            const cachedZipPath = path.join(postFolder, 'barq-pack.zip');
            fs.writeFileSync(cachedZipPath, builtZip);
            localZipBuf = builtZip;
            savePostRecord(postId, cachedList, { zipFile: cachedZipPath, vaultMsgIds });
          } catch {
            // لا نوقف الرد لو فشل الكاش المحلي
          }
        }
      }

      // دالة إرسال نظيفة تحترم حد ديسكورد (9.5MB للرسالة الواحدة) وتقسّم تلقائياً لو الملفين كبار
      const sendEphemeralBuffers = async (items) => {
        const MAX_MSG_BYTES = 9_500_000;
        const totalBytes = items.reduce((sum, it) => sum + it.data.length, 0);
        if (items.length <= 1 || totalBytes <= MAX_MSG_BYTES) {
          await interaction.editReply({
            files: items.map((it) => new AttachmentBuilder(it.data, { name: it.discordName })),
          });
          return;
        }
        await interaction.editReply({
          files: [new AttachmentBuilder(items[0].data, { name: items[0].discordName })],
        });
        for (let i = 1; i < items.length; i++) {
          await interaction.followUp({
            files: [new AttachmentBuilder(items[i].data, { name: items[i].discordName })],
            flags: MessageFlags.Ephemeral,
          });
        }
      };

      // 2) الإرسال للمستخدم (معاينة أو تحميل ZIP)
      if (isDownload) {
        const zipBufToSend =
          localZipBuf && localZipBuf.length > 0
            ? localZipBuf
            : fileItems.length > 0
              ? createUtf8ZipBuffer(fileItems.map((it) => ({ name: it.zipName, data: it.data })))
              : null;

        if (zipBufToSend && zipBufToSend.length > 0) {
          if (zipBufToSend.length <= 9_500_000) {
            await interaction.editReply({
              files: [new AttachmentBuilder(zipBufToSend, { name: `barq-${postId}.zip` })],
            });
            return;
          }
          if (fileItems.length > 0) {
            await sendEphemeralBuffers(fileItems);
            return;
          }
        }
      } else if (fileItems.length > 0) {
        await sendEphemeralBuffers(fileItems);
        return;
      }

      // 3) محاولة أخيرة للروابط القديمة جداً (إن كان فيها رابط قديم ما زال يعمل)
      let legacyZipBuf = null;
      const legacyUrl = decodePermanentToken(packToken);
      if (legacyUrl) {
        try {
          legacyZipBuf = await fetchBuffer(legacyUrl, 12000);
        } catch {
          legacyZipBuf = null;
        }
      }

      if (legacyZipBuf && legacyZipBuf.length > 0) {
        const extracted = extractUtf8ZipBuffer(legacyZipBuf);
        if (isDownload && legacyZipBuf.length <= 9_500_000) {
          await interaction.editReply({
            files: [new AttachmentBuilder(legacyZipBuf, { name: `barq-${postId}.zip` })],
          });
          return;
        }
        if (extracted.length > 0) {
          await sendEphemeralBuffers(
            extracted.map((e, idx) => ({
              discordName: `barq-${idx + 1}.${getExtension(e.name || 'image.png')}`,
              data: e.data,
            }))
          );
          return;
        }
      }

      console.warn(
        `[btn] لم يتم العثور على ملفات للمنشور postId=${postId} (vaultIds=${vaultMsgIds.join(',') || 'none'})`
      );
      await interaction.editReply({
        content: 'الملفات غير موجودة لهذا المنشور (قد يكون منشوراً قديماً قبل ربط الروم المخفي).',
      });
      } finally {
        activeInteractiveCount = Math.max(0, activeInteractiveCount - 1);
      }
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
