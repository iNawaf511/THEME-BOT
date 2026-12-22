import type { TemplateConfig } from '../types/bot';

export const BRQ_OVERLAY_URL = '/assets/brq-template-overlay.png';

/**
 * The user's exact BRQ template (1248x831) extracted as a pixel-exact
 * transparent cutout PNG preserving ⚡ BRQ, all 5 badges, the black avatar ring,
 * and the red DND status circle untouched on top.
 */
export function getBrqOfficialTemplate(): TemplateConfig {
  return {
    id: 'brq-official-template',
    name: 'قالب برق الرسمي (BRQ)',
    isCustom: false,
    width: 1248,
    height: 831,
    dataUrl: BRQ_OVERLAY_URL,
    layerOrder: 'below',
    bannerSlot: {
      x: 0,
      y: 0,
      width: 1248,
      height: 472,
      radius: 0,
      shape: 'rect',
      borderWidth: 0,
      borderColor: '#000000',
    },
    avatarSlot: {
      x: 63,
      y: 283,
      width: 318,
      height: 318,
      radius: 159,
      shape: 'circle',
      borderWidth: 0,
      borderColor: '#000000',
    },
  };
}

function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function buildClassicDiscordTemplate(): TemplateConfig {
  const width = 900;
  const height = 500;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#111214';
  drawRoundedRectPath(ctx, 0, 0, width, height, 28);
  ctx.fill();

  ctx.fillStyle = '#1E1F22';
  drawRoundedRectPath(ctx, 18, 18, 864, 260, 20);
  ctx.fill();

  ctx.fillStyle = '#18191C';
  drawRoundedRectPath(ctx, 18, 294, 864, 188, 20);
  ctx.fill();

  ctx.fillStyle = '#111214';
  ctx.beginPath();
  ctx.arc(136, 286, 98, 0, Math.PI * 2);
  ctx.fill();

  return {
    id: 'preset-discord-classic',
    name: 'قالب ديسكورد بديل',
    isCustom: false,
    width,
    height,
    dataUrl: canvas.toDataURL('image/png'),
    layerOrder: 'above',
    bannerSlot: {
      x: 18,
      y: 18,
      width: 864,
      height: 260,
      radius: 20,
      shape: 'rect',
      borderWidth: 0,
      borderColor: '#111214',
    },
    avatarSlot: {
      x: 52,
      y: 202,
      width: 168,
      height: 168,
      radius: 84,
      shape: 'circle',
      borderWidth: 10,
      borderColor: '#111214',
    },
  };
}

let cachedPresets: TemplateConfig[] | null = null;

export function getPresetTemplates(): TemplateConfig[] {
  if (!cachedPresets) {
    cachedPresets = [getBrqOfficialTemplate(), buildClassicDiscordTemplate()];
  }
  return cachedPresets;
}
