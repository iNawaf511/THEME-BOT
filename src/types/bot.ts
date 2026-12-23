export type SlotShape = 'rect' | 'circle';
export type LayerOrder = 'above' | 'below';
export type AssetRole = 'banner' | 'avatar';
export type ActiveTab = 'template' | 'preview' | 'code';

export interface SlotRect {
  x: number;
  y: number;
  width: number;
  height: number;
  radius: number;
  shape: SlotShape;
  borderWidth: number;
  borderColor: string;
}

export interface TemplateConfig {
  id: string;
  name: string;
  isCustom: boolean;
  width: number;
  height: number;
  dataUrl: string;
  layerOrder: LayerOrder;
  bannerSlot: SlotRect;
  avatarSlot: SlotRect;
}

export interface UploadedAsset {
  id: string;
  role: AssetRole;
  originalName: string;
  renamedName: string;
  dataUrl: string;
  width: number;
  height: number;
  sizeBytes: number;
  extension: string;
  isAnimated: boolean;
}

export interface BotSettings {
  botName: string;
  commandName: string;
  executorUsername: string;
  embedTitle: string;
  embedFooter: string;
  embedColor: string;
  downloadEmoji: string;
  buttonLabel: string;
  bannerFilePrefix: string;
  avatarFilePrefix: string;
}

export interface SimulatedMessage {
  id: string;
  timestamp: string;
  commandText: string;
  executorUsername: string;
  templateSnapshot: TemplateConfig;
  compositeDataUrl: string;
  bannerSrc: string | null;
  avatarSrc: string | null;
  hasAnimatedGif: boolean;
  attachments: UploadedAsset[];
  embedColor: string;
  embedTitle: string;
  embedFooter: string;
  downloadEmoji: string;
  buttonLabel: string;
  ephemeralVisible: boolean;
  downloadsTriggered: number;
}
