import React, { useEffect, useRef, useState } from 'react';
import {
  Download,
  Eye,
  EyeOff,
  ImagePlus,
  Layers,
  Move,
  RotateCcw,
  Send,
  Trash2,
  Upload,
} from 'lucide-react';
import type {
  AssetRole,
  LayerOrder,
  SlotRect,
  TemplateConfig,
  UploadedAsset,
} from '../types/bot';
import {
  formatBytes,
  renderAnimatedCompositeGif,
} from '../utils/canvasCompositor';
import {
  downloadCompositeImage,
  triggerBlobDownload,
} from '../utils/downloadHelpers';
import { LiveCompositeView } from './LiveCompositeView';

interface TemplateCalibratorProps {
  template: TemplateConfig;
  presets: TemplateConfig[];
  compositeDataUrl: string | null;
  isRendering: boolean;
  assets: UploadedAsset[];
  onSelectPreset: (preset: TemplateConfig) => void;
  onUploadCustomTemplate: (file: File) => void;
  onUpdateSlot: (slotKey: 'bannerSlot' | 'avatarSlot', updated: SlotRect) => void;
  onUpdateLayerOrder: (order: LayerOrder) => void;
  onResetCurrentTemplate: () => void;
  onUploadAssets: (files: FileList | File[], forcedRole?: AssetRole) => void;
  onRemoveAsset: (id: string) => void;
  onGoToDiscordPreview: () => void;
}

type SelectedSlot = 'bannerSlot' | 'avatarSlot';

interface DragState {
  slotKey: SelectedSlot;
  mode: 'move' | 'resize';
  startClientX: number;
  startClientY: number;
  initialSlot: SlotRect;
}

export const TemplateCalibrator: React.FC<TemplateCalibratorProps> = ({
  template,
  presets,
  compositeDataUrl,
  isRendering,
  assets,
  onSelectPreset,
  onUploadCustomTemplate,
  onUpdateSlot,
  onUpdateLayerOrder,
  onResetCurrentTemplate,
  onUploadAssets,
  onRemoveAsset,
  onGoToDiscordPreview,
}) => {
  const [selectedSlot, setSelectedSlot] = useState<SelectedSlot>('bannerSlot');
  // Start clean without overlay boxes on the pre-calibrated official BRQ template
  const [showGuides, setShowGuides] = useState(false);
  const [dragState, setDragState] = useState<DragState | null>(null);
  const [isDraggingTemplateFile, setIsDraggingTemplateFile] = useState(false);
  const [isEncodingGif, setIsEncodingGif] = useState(false);

  const stageRef = useRef<HTMLDivElement | null>(null);
  const templateInputRef = useRef<HTMLInputElement | null>(null);
  const bannerInputRef = useRef<HTMLInputElement | null>(null);
  const avatarInputRef = useRef<HTMLInputElement | null>(null);

  const activeSlot = template[selectedSlot];
  const bannerAsset = assets.find((a) => a.role === 'banner') ?? null;
  const avatarAsset = assets.find((a) => a.role === 'avatar') ?? null;
  const hasAnimatedGif = Boolean(bannerAsset?.isAnimated || avatarAsset?.isAnimated);

  useEffect(() => {
    if (!dragState) return;

    const handlePointerMove = (e: PointerEvent) => {
      const stageEl = stageRef.current;
      if (!stageEl) return;
      const rect = stageEl.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) return;

      const scaleX = template.width / rect.width;
      const scaleY = template.height / rect.height;
      const dx = Math.round((e.clientX - dragState.startClientX) * scaleX);
      const dy = Math.round((e.clientY - dragState.startClientY) * scaleY);

      const base = dragState.initialSlot;

      if (dragState.mode === 'move') {
        const nextX = Math.max(
          -Math.round(base.width * 0.5),
          Math.min(template.width - 20, base.x + dx)
        );
        const nextY = Math.max(
          -Math.round(base.height * 0.5),
          Math.min(template.height - 20, base.y + dy)
        );
        onUpdateSlot(dragState.slotKey, { ...base, x: nextX, y: nextY });
      } else {
        const minSize = 40;
        let nextW = Math.max(minSize, Math.min(template.width, base.width + dx));
        let nextH = Math.max(minSize, Math.min(template.height, base.height + dy));

        if (base.shape === 'circle') {
          const delta = Math.abs(dx) >= Math.abs(dy) ? dx : dy;
          const squareSize = Math.max(
            minSize,
            Math.min(Math.min(template.width, template.height), base.width + delta)
          );
          nextW = squareSize;
          nextH = squareSize;
        }

        onUpdateSlot(dragState.slotKey, {
          ...base,
          width: nextW,
          height: nextH,
          radius: base.shape === 'circle' ? Math.round(nextW / 2) : base.radius,
        });
      }
    };

    const handlePointerUp = () => setDragState(null);

    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
    };
  }, [dragState, onUpdateSlot, template.height, template.width]);

  const startDrag = (
    e: React.PointerEvent,
    slotKey: SelectedSlot,
    mode: 'move' | 'resize'
  ) => {
    e.preventDefault();
    e.stopPropagation();
    setSelectedSlot(slotKey);
    setDragState({
      slotKey,
      mode,
      startClientX: e.clientX,
      startClientY: e.clientY,
      initialSlot: { ...template[slotKey] },
    });
  };

  const handleNumberChange = (field: keyof SlotRect, rawValue: string) => {
    const parsed = parseInt(rawValue, 10);
    if (Number.isNaN(parsed)) return;
    const updated: SlotRect = { ...activeSlot, [field]: parsed };
    if (activeSlot.shape === 'circle' && (field === 'width' || field === 'height')) {
      const val = Math.max(24, parsed);
      updated.width = val;
      updated.height = val;
      updated.radius = Math.round(val / 2);
    }
    onUpdateSlot(selectedSlot, updated);
  };

  const handleSaveComposite = async () => {
    if (hasAnimatedGif) {
      setIsEncodingGif(true);
      try {
        const gifBlob = await renderAnimatedCompositeGif(
          template,
          bannerAsset,
          avatarAsset
        );
        triggerBlobDownload(gifBlob, 'قالب برق.gif');
      } finally {
        setIsEncodingGif(false);
      }
    } else if (compositeDataUrl) {
      downloadCompositeImage(compositeDataUrl, 'قالب برق.png');
    }
  };

  const handleTemplateDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDraggingTemplateFile(false);
    const file = e.dataTransfer.files?.[0];
    if (file && file.type.startsWith('image/')) {
      onUploadCustomTemplate(file);
      setShowGuides(true);
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
      {/* Primary Visual Stage (Right in RTL: 8 columns) */}
      <section className="lg:col-span-7 xl:col-span-8 flex flex-col gap-4">
        {/* Stage Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-800/80">
          <div className="flex items-center gap-1 p-1 bg-[#11161F] border border-slate-800/80 rounded-lg">
            <button
              type="button"
              onClick={() => setShowGuides(false)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
                !showGuides
                  ? 'bg-[#5865F2] text-white'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              <Eye className="w-3.5 h-3.5" />
              <span>معاينة صافية</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setSelectedSlot('bannerSlot');
                setShowGuides(true);
              }}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                showGuides && selectedSlot === 'bannerSlot'
                  ? 'bg-[#5865F2] text-white'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              تعديل مكان البنر
            </button>
            <button
              type="button"
              onClick={() => {
                setSelectedSlot('avatarSlot');
                setShowGuides(true);
              }}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                showGuides && selectedSlot === 'avatarSlot'
                  ? 'bg-[#5865F2] text-white'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              تعديل مكان الصورة
            </button>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleSaveComposite}
              disabled={(!compositeDataUrl && !hasAnimatedGif) || isEncodingGif}
              className="px-3.5 py-2 text-xs font-medium text-slate-200 bg-[#161C27] border border-slate-800 rounded-lg hover:bg-slate-800 transition-colors flex items-center gap-1.5 disabled:opacity-40 whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              <span>
                {isEncodingGif
                  ? 'جاري تجهيز GIF...'
                  : hasAnimatedGif
                  ? 'حفظ كـ GIF متحرك'
                  : 'حفظ المعاينة'}
              </span>
            </button>
            <button
              type="button"
              onClick={onGoToDiscordPreview}
              className="px-3.5 py-2 text-xs font-medium text-white bg-[#5865F2] hover:bg-[#4752C4] rounded-lg transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <Send className="w-3.5 h-3.5" />
              <span>تجربة في ديسكورد</span>
            </button>
          </div>
        </div>

        {/* Live Composite Viewport (Supports Real-Time Animated GIF Playback!) */}
        <div className="bg-[#11161F] border border-slate-800/80 rounded-xl p-4 sm:p-6">
          <div className="flex items-center justify-between gap-4 mb-4 text-xs text-slate-400">
            <div className="flex items-center gap-2 min-w-0">
              <span className="text-slate-200 font-medium truncate">{template.name}</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums shrink-0" dir="ltr">
                {template.width} × {template.height} px
              </span>
              {hasAnimatedGif && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="text-emerald-400 font-medium shrink-0">
                    GIF متحرك مباشر
                  </span>
                </>
              )}
            </div>
            {showGuides && (
              <button
                type="button"
                onClick={() => setShowGuides(false)}
                className="text-slate-400 hover:text-white flex items-center gap-1 shrink-0"
              >
                <EyeOff className="w-3.5 h-3.5" />
                <span>إخفاء الحدود</span>
              </button>
            )}
          </div>

          <div className="flex items-center justify-center bg-[#090C11] border border-slate-800/70 rounded-lg p-3 sm:p-5 overflow-hidden">
            <div
              ref={stageRef}
              dir="ltr"
              className="relative select-none w-full max-w-[760px] touch-none rounded-md overflow-hidden"
              style={{ aspectRatio: `${template.width} / ${template.height}` }}
            >
              {compositeDataUrl || hasAnimatedGif ? (
                <LiveCompositeView
                  template={template}
                  bannerSrc={bannerAsset?.dataUrl ?? null}
                  avatarSrc={avatarAsset?.dataUrl ?? null}
                  compositeDataUrl={compositeDataUrl}
                  hasAnimatedGif={hasAnimatedGif}
                />
              ) : (
                <div className="w-full h-full bg-slate-900/60 flex items-center justify-center text-sm text-slate-400">
                  {isRendering ? 'جاري تجهيز القالب...' : 'لا توجد معاينة حالياً'}
                </div>
              )}

              {/* Interactive Draggable Guides Layer */}
              {showGuides && (
                <>
                  {(['bannerSlot', 'avatarSlot'] as SelectedSlot[]).map((slotKey) => {
                    const slot = template[slotKey];
                    const isSelected = selectedSlot === slotKey;
                    const isBanner = slotKey === 'bannerSlot';

                    const leftPct = (slot.x / template.width) * 100;
                    const topPct = (slot.y / template.height) * 100;
                    const widthPct = (slot.width / template.width) * 100;
                    const heightPct = (slot.height / template.height) * 100;

                    return (
                      <div
                        key={slotKey}
                        onPointerDown={(e) => startDrag(e, slotKey, 'move')}
                        className={`absolute cursor-move transition-colors ${
                          isSelected
                            ? isBanner
                              ? 'border-2 border-[#5865F2] bg-[#5865F2]/12 z-20'
                              : 'border-2 border-amber-400 bg-amber-400/12 z-30'
                            : 'border border-dashed border-white/55 hover:border-white/90 bg-white/[0.03] z-10'
                        }`}
                        style={{
                          left: `${leftPct}%`,
                          top: `${topPct}%`,
                          width: `${widthPct}%`,
                          height: `${heightPct}%`,
                          borderRadius:
                            slot.shape === 'circle'
                              ? '9999px'
                              : `${Math.min(24, (slot.radius / template.width) * 100)}%`,
                        }}
                      >
                        <span
                          dir="rtl"
                          className={`absolute top-1 left-1 px-2 py-0.5 text-[11px] font-medium rounded whitespace-nowrap pointer-events-none ${
                            isBanner
                              ? 'bg-[#5865F2] text-white'
                              : 'bg-amber-500 text-slate-950'
                          }`}
                        >
                          {isBanner ? 'البنر' : 'الصورة'}
                        </span>

                        {isSelected && (
                          <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
                            <div className="p-1.5 rounded-md bg-slate-950/75 text-white/90">
                              <Move className="w-3.5 h-3.5" />
                            </div>
                          </div>
                        )}

                        <button
                          type="button"
                          aria-label={isBanner ? 'تغيير حجم البنر' : 'تغيير حجم الصورة'}
                          onPointerDown={(e) => startDrag(e, slotKey, 'resize')}
                          className={`absolute -bottom-2 -right-2 w-4 h-4 rounded-sm border-2 border-slate-950 cursor-nwse-resize ${
                            isBanner ? 'bg-[#5865F2]' : 'bg-amber-400'
                          }`}
                        />
                      </div>
                    );
                  })}
                </>
              )}
            </div>
          </div>

          {/* Layering & Reset Strip */}
          <div className="mt-4 pt-4 border-t border-slate-800/70 flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <span className="text-xs text-slate-400 flex items-center gap-1.5 whitespace-nowrap">
                <Layers className="w-3.5 h-3.5 text-slate-400" />
                <span>ترتيب الطبقات:</span>
              </span>
              <div className="flex items-center gap-1 p-0.5 bg-[#0B0E14] border border-slate-800 rounded-md">
                <button
                  type="button"
                  onClick={() => onUpdateLayerOrder('below')}
                  className={`px-2.5 py-1 text-xs rounded transition-colors whitespace-nowrap shrink-0 ${
                    template.layerOrder === 'below'
                      ? 'bg-slate-800 text-white font-medium'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  قالب برق مفرّغ (الأفضل)
                </button>
                <button
                  type="button"
                  onClick={() => onUpdateLayerOrder('above')}
                  className={`px-2.5 py-1 text-xs rounded transition-colors whitespace-nowrap shrink-0 ${
                    template.layerOrder === 'above'
                      ? 'bg-slate-800 text-white font-medium'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  الصور فوق القالب
                </button>
              </div>
            </div>

            <button
              type="button"
              onClick={onResetCurrentTemplate}
              className="text-xs text-slate-400 hover:text-slate-200 transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>إعادة ضبط الإحداثيات</span>
            </button>
          </div>
        </div>

        {/* Precision Slot Inspector (Shown when guides active) */}
        {showGuides && (
          <div className="bg-[#11161F] border border-slate-800/80 rounded-xl p-5">
            <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
              <div>
                <h3 className="text-sm font-semibold text-slate-100">
                  {selectedSlot === 'bannerSlot'
                    ? 'إحداثيات مكان البنر'
                    : 'إحداثيات مكان الصورة الرمزية'}
                </h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  مضبوطة تلقائياً على قالب برق الرسمي ويمكن تعديلها بدقة البكسل.
                </p>
              </div>

              <div className="flex items-center gap-1 p-0.5 bg-[#0B0E14] border border-slate-800 rounded-md">
                <button
                  type="button"
                  onClick={() =>
                    onUpdateSlot(selectedSlot, {
                      ...activeSlot,
                      shape: 'rect',
                      radius: activeSlot.shape === 'circle' ? 0 : activeSlot.radius,
                    })
                  }
                  className={`px-2.5 py-1 text-xs rounded transition-colors whitespace-nowrap shrink-0 ${
                    activeSlot.shape === 'rect'
                      ? 'bg-slate-800 text-white font-medium'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  مستطيل
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const size = Math.min(activeSlot.width, activeSlot.height);
                    onUpdateSlot(selectedSlot, {
                      ...activeSlot,
                      shape: 'circle',
                      width: size,
                      height: size,
                      radius: Math.round(size / 2),
                    });
                  }}
                  className={`px-2.5 py-1 text-xs rounded transition-colors whitespace-nowrap shrink-0 ${
                    activeSlot.shape === 'circle'
                      ? 'bg-slate-800 text-white font-medium'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  دائري
                </button>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
              <label className="flex flex-col gap-1">
                <span className="text-xs text-slate-400">المحور X</span>
                <input
                  type="number"
                  value={activeSlot.x}
                  onChange={(e) => handleNumberChange('x', e.target.value)}
                  dir="ltr"
                  className="w-full px-2.5 py-1.5 text-sm font-mono tabular-nums bg-[#0B0E14] border border-slate-800 rounded-md text-slate-100 focus:outline-none focus:border-[#5865F2]"
                />
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-xs text-slate-400">المحور Y</span>
                <input
                  type="number"
                  value={activeSlot.y}
                  onChange={(e) => handleNumberChange('y', e.target.value)}
                  dir="ltr"
                  className="w-full px-2.5 py-1.5 text-sm font-mono tabular-nums bg-[#0B0E14] border border-slate-800 rounded-md text-slate-100 focus:outline-none focus:border-[#5865F2]"
                />
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-xs text-slate-400">العرض</span>
                <input
                  type="number"
                  min={24}
                  value={activeSlot.width}
                  onChange={(e) => handleNumberChange('width', e.target.value)}
                  dir="ltr"
                  className="w-full px-2.5 py-1.5 text-sm font-mono tabular-nums bg-[#0B0E14] border border-slate-800 rounded-md text-slate-100 focus:outline-none focus:border-[#5865F2]"
                />
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-xs text-slate-400">الارتفاع</span>
                <input
                  type="number"
                  min={24}
                  value={activeSlot.height}
                  onChange={(e) => handleNumberChange('height', e.target.value)}
                  dir="ltr"
                  className="w-full px-2.5 py-1.5 text-sm font-mono tabular-nums bg-[#0B0E14] border border-slate-800 rounded-md text-slate-100 focus:outline-none focus:border-[#5865F2]"
                />
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-xs text-slate-400">انحناء</span>
                <input
                  type="number"
                  min={0}
                  max={200}
                  disabled={activeSlot.shape === 'circle'}
                  value={activeSlot.radius}
                  onChange={(e) => handleNumberChange('radius', e.target.value)}
                  dir="ltr"
                  className="w-full px-2.5 py-1.5 text-sm font-mono tabular-nums bg-[#0B0E14] border border-slate-800 rounded-md text-slate-100 focus:outline-none focus:border-[#5865F2] disabled:opacity-40"
                />
              </label>
            </div>
          </div>
        )}
      </section>

      {/* Control Sidebar (Left in RTL: 4 columns) */}
      <aside className="lg:col-span-5 xl:col-span-4 flex flex-col gap-6">
        {/* Block 1: The Two Command Options (الصورة و البنر) — Supports GIF! */}
        <div className="bg-[#11161F] border border-slate-800/80 rounded-xl p-5 space-y-4">
          <div>
            <h2 className="text-sm font-semibold text-slate-100">
              01. خيارا الأمر: الصورة والبنر
            </h2>
            <p className="text-xs text-slate-400 mt-1 leading-relaxed">
              ارفع البنر أو الصورة أو كليهما (PNG / JPG / WebP / GIF متحرك). تُسمى الصورة العرضية تلقائياً «بنر برق» والرمزية «بروفايل برق».
            </p>
          </div>

          <input
            ref={bannerInputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif"
            className="hidden"
            onChange={(e) => {
              if (e.target.files?.length) onUploadAssets(e.target.files, 'banner');
              e.target.value = '';
            }}
          />
          <input
            ref={avatarInputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif"
            className="hidden"
            onChange={(e) => {
              if (e.target.files?.length) onUploadAssets(e.target.files, 'avatar');
              e.target.value = '';
            }}
          />

          {/* Banner Slot Card */}
          <div className="pt-3 border-t border-slate-800/70 space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-slate-200">خيار: البنر</span>
              <span className="text-slate-400">
                {bannerAsset ? bannerAsset.renamedName : 'بنر برق'}
              </span>
            </div>

            {bannerAsset ? (
              <div className="flex items-center gap-3 p-2 rounded-lg bg-[#0B0E14] border border-slate-800">
                <img
                  src={bannerAsset.dataUrl}
                  alt={bannerAsset.renamedName}
                  referrerPolicy="no-referrer"
                  className="w-16 h-10 rounded object-cover shrink-0 bg-slate-900"
                />
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-medium text-slate-100 truncate">
                    {bannerAsset.renamedName}
                  </div>
                  <div className="text-[11px] text-slate-400 flex items-center gap-1.5">
                    <span className="font-mono tabular-nums" dir="ltr">
                      {bannerAsset.width}×{bannerAsset.height}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums" dir="ltr">
                      {formatBytes(bannerAsset.sizeBytes)}
                    </span>
                    {bannerAsset.isAnimated && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="text-emerald-400">GIF</span>
                      </>
                    )}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => bannerInputRef.current?.click()}
                  className="px-2.5 py-1.5 text-xs text-slate-300 hover:text-white bg-slate-800/70 rounded-md whitespace-nowrap"
                >
                  تغيير
                </button>
                <button
                  type="button"
                  onClick={() => onRemoveAsset(bannerAsset.id)}
                  aria-label="إزالة البنر"
                  className="p-1.5 text-slate-500 hover:text-rose-400 rounded-md"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => bannerInputRef.current?.click()}
                className="w-full py-3 px-3 border border-dashed border-slate-700 hover:border-[#5865F2] bg-[#0B0E14]/60 rounded-lg text-xs text-slate-300 flex items-center justify-center gap-2 transition-colors"
              >
                <ImagePlus className="w-4 h-4 text-[#5865F2]" />
                <span>رفع البنر (صورة أو GIF متحرك)</span>
              </button>
            )}
          </div>

          {/* Avatar Slot Card */}
          <div className="pt-3 border-t border-slate-800/70 space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-slate-200">خيار: الصورة</span>
              <span className="text-slate-400">
                {avatarAsset ? avatarAsset.renamedName : 'بروفايل برق'}
              </span>
            </div>

            {avatarAsset ? (
              <div className="flex items-center gap-3 p-2 rounded-lg bg-[#0B0E14] border border-slate-800">
                <img
                  src={avatarAsset.dataUrl}
                  alt={avatarAsset.renamedName}
                  referrerPolicy="no-referrer"
                  className="w-10 h-10 rounded-full object-cover shrink-0 bg-slate-900"
                />
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-medium text-slate-100 truncate">
                    {avatarAsset.renamedName}
                  </div>
                  <div className="text-[11px] text-slate-400 flex items-center gap-1.5">
                    <span className="font-mono tabular-nums" dir="ltr">
                      {avatarAsset.width}×{avatarAsset.height}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums" dir="ltr">
                      {formatBytes(avatarAsset.sizeBytes)}
                    </span>
                    {avatarAsset.isAnimated && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="text-emerald-400">GIF</span>
                      </>
                    )}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => avatarInputRef.current?.click()}
                  className="px-2.5 py-1.5 text-xs text-slate-300 hover:text-white bg-slate-800/70 rounded-md whitespace-nowrap"
                >
                  تغيير
                </button>
                <button
                  type="button"
                  onClick={() => onRemoveAsset(avatarAsset.id)}
                  aria-label="إزالة الصورة"
                  className="p-1.5 text-slate-500 hover:text-rose-400 rounded-md"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => avatarInputRef.current?.click()}
                className="w-full py-3 px-3 border border-dashed border-slate-700 hover:border-amber-400 bg-[#0B0E14]/60 rounded-lg text-xs text-slate-300 flex items-center justify-center gap-2 transition-colors"
              >
                <ImagePlus className="w-4 h-4 text-amber-400" />
                <span>رفع الصورة الرمزية (صورة أو GIF متحرك)</span>
              </button>
            )}
          </div>
        </div>

        {/* Block 2: Template Selection & Custom Upload */}
        <div className="bg-[#11161F] border border-slate-800/80 rounded-xl p-5">
          <div className="mb-3">
            <h2 className="text-sm font-semibold text-slate-100">
              02. القالب المعتمد
            </h2>
            <p className="text-xs text-slate-400 mt-1 leading-relaxed">
              قالب برق الرسمي (BRQ) مفرّغ وجاهز بدقة البكسل ليحفظ الشارات وعلامة الحالة دون أي تعديل، ويمكنك استبداله بقالب آخر في أي وقت.
            </p>
          </div>

          <div className="flex flex-col gap-1.5 mb-3">
            {presets.map((preset) => {
              const isActive = !template.isCustom && template.id === preset.id;
              return (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => {
                    onSelectPreset(preset);
                    setShowGuides(false);
                  }}
                  className={`w-full text-right px-3 py-2 text-xs rounded-lg border transition-colors flex items-center justify-between gap-2 ${
                    isActive
                      ? 'border-[#5865F2] bg-[#5865F2]/10 text-white font-medium'
                      : 'border-slate-800 bg-[#0B0E14]/50 text-slate-300 hover:border-slate-700'
                  }`}
                >
                  <span className="truncate">{preset.name}</span>
                  <span className="font-mono tabular-nums text-slate-400 shrink-0" dir="ltr">
                    {preset.width}×{preset.height}
                  </span>
                </button>
              );
            })}
          </div>

          <input
            ref={templateInputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) {
                onUploadCustomTemplate(file);
                setShowGuides(true);
              }
              e.target.value = '';
            }}
          />

          <button
            type="button"
            onClick={() => templateInputRef.current?.click()}
            onDragOver={(e) => {
              e.preventDefault();
              setIsDraggingTemplateFile(true);
            }}
            onDragLeave={() => setIsDraggingTemplateFile(false)}
            onDrop={handleTemplateDrop}
            className={`w-full py-3.5 px-3 border border-dashed rounded-lg transition-colors flex items-center justify-center gap-2 text-xs ${
              isDraggingTemplateFile
                ? 'border-[#5865F2] bg-[#5865F2]/10 text-white'
                : 'border-slate-800 hover:border-slate-600 bg-[#0B0E14]/50 text-slate-300'
            }`}
          >
            <Upload className="w-3.5 h-3.5" />
            <span>رفع قالب مخصص آخر</span>
          </button>
        </div>
      </aside>
    </div>
  );
};
