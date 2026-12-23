import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Download } from 'lucide-react';
import { BotCodeExporter } from './components/BotCodeExporter';
import { DiscordSimulator } from './components/DiscordSimulator';
import { TemplateCalibrator } from './components/TemplateCalibrator';
import type {
  ActiveTab,
  AssetRole,
  BotSettings,
  LayerOrder,
  SimulatedMessage,
  SlotRect,
  TemplateConfig,
  UploadedAsset,
} from './types/bot';
import { exportBotProjectZip } from './utils/botCodeGenerator';
import {
  applyAutoRenaming,
  fileToUploadedAsset,
  loadImageElement,
  renderCompositeTemplate,
  urlToUploadedAsset,
} from './utils/canvasCompositor';
import { getPresetTemplates } from './utils/templatePresets';

const SAMPLE_BANNER_URL = '/src/assets/images/sample_barq_banner_1797924534343.jpg';
const SAMPLE_AVATAR_URL = '/src/assets/images/sample_barq_avatar_1797924537365.jpg';
const SETTINGS_STORAGE_KEY = 'barq-bot-studio-settings-v4';

const DEFAULT_SETTINGS: BotSettings = {
  botName: 'برق',
  commandName: 'avt',
  executorUsername: 'nawaf',
  embedTitle: '',
  embedFooter: '',
  embedColor: '#2B2D31',
  downloadEmoji: '💾',
  buttonLabel: 'معاينة',
  bannerFilePrefix: 'بنر برق',
  avatarFilePrefix: 'افاتار برق',
};

function loadSavedSettings(): BotSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return DEFAULT_SETTINGS;
    return { ...DEFAULT_SETTINGS, ...JSON.parse(raw) };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

function formatArabicTime(date: Date): string {
  return date.toLocaleTimeString('ar-SA', {
    hour: '2-digit',
    minute: '2-digit',
  });
}

export default function App() {
  const presets = useMemo(() => getPresetTemplates(), []);
  const [activeTab, setActiveTab] = useState<ActiveTab>('template');
  const [settings, setSettings] = useState<BotSettings>(loadSavedSettings);
  const [template, setTemplate] = useState<TemplateConfig>(() => ({ ...presets[0] }));
  const [assets, setAssets] = useState<UploadedAsset[]>([]);
  const [compositeDataUrl, setCompositeDataUrl] = useState<string | null>(null);
  const [isRendering, setIsRendering] = useState(false);
  const [isExportingTop, setIsExportingTop] = useState(false);
  const [messages, setMessages] = useState<SimulatedMessage[]>([]);
  const [isSendingMsg, setIsSendingMsg] = useState(false);

  const customOriginalSlotsRef = useRef<{ bannerSlot: SlotRect; avatarSlot: SlotRect } | null>(null);
  const seededInitialMessageRef = useRef(false);

  useEffect(() => {
    try {
      localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
    } catch {
      // ignore storage quota errors
    }
  }, [settings]);

  // Load initial sample banner + avatar on mount so the user's exact BRQ template is immediately alive
  useEffect(() => {
    let cancelled = false;

    async function loadSamples() {
      try {
        const [banner, avatar] = await Promise.all([
          urlToUploadedAsset(SAMPLE_BANNER_URL, 'banner.jpg', 'banner'),
          urlToUploadedAsset(SAMPLE_AVATAR_URL, 'avatar.jpg', 'avatar'),
        ]);
        if (cancelled) return;
        setAssets(applyAutoRenaming([banner, avatar], settings));
      } catch {
        // Resilient fallback
      }
    }

    loadSamples();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const renamedAssets = useMemo(
    () => applyAutoRenaming(assets, settings),
    [assets, settings]
  );

  // Render live static PNG preview (and seed initial Discord message)
  useEffect(() => {
    let cancelled = false;
    setIsRendering(true);

    const bannerAsset = renamedAssets.find((a) => a.role === 'banner') ?? null;
    const avatarAsset = renamedAssets.find((a) => a.role === 'avatar') ?? null;
    const bannerSrc = bannerAsset?.dataUrl ?? null;
    const avatarSrc = avatarAsset?.dataUrl ?? null;
    const hasAnimatedGif = Boolean(bannerAsset?.isAnimated || avatarAsset?.isAnimated);

    renderCompositeTemplate(template, bannerSrc, avatarSrc)
      .then((dataUrl) => {
        if (cancelled) return;
        setCompositeDataUrl(dataUrl);
        setIsRendering(false);

        if (!seededInitialMessageRef.current && renamedAssets.length > 0) {
          seededInitialMessageRef.current = true;
          setMessages([
            {
              id: `msg-init-${Date.now()}`,
              timestamp: `اليوم الساعة ${formatArabicTime(new Date())}`,
              commandText: `/${settings.commandName.trim() || 'avt'}`,
              executorUsername: settings.executorUsername || 'nawaf',
              templateSnapshot: { ...template },
              compositeDataUrl: dataUrl,
              bannerSrc,
              avatarSrc,
              hasAnimatedGif,
              attachments: renamedAssets.map((a) => ({ ...a })),
              embedColor: settings.embedColor,
              embedTitle: settings.embedTitle,
              embedFooter: settings.embedFooter,
              downloadEmoji: settings.downloadEmoji || '💾',
              buttonLabel: settings.buttonLabel || 'معاينة',
              ephemeralVisible: false,
              downloadsTriggered: 0,
            },
          ]);
        }
      })
      .catch(() => {
        if (!cancelled) setIsRendering(false);
      });

    return () => {
      cancelled = true;
    };
  }, [
    template,
    renamedAssets,
    settings.downloadEmoji,
    settings.buttonLabel,
    settings.commandName,
    settings.embedColor,
    settings.embedFooter,
    settings.embedTitle,
    settings.executorUsername,
  ]);

  const handleSelectPreset = useCallback((preset: TemplateConfig) => {
    setTemplate({ ...preset });
  }, []);

  const handleUploadCustomTemplate = useCallback(async (file: File) => {
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });

    const img = await loadImageElement(dataUrl);
    const w = img.naturalWidth;
    const h = img.naturalHeight;

    const bannerSlot: SlotRect = {
      x: 0,
      y: 0,
      width: w,
      height: Math.round(h * 0.56),
      radius: 0,
      shape: 'rect',
      borderWidth: 0,
      borderColor: '#000000',
    };

    const avatarSize = Math.round(Math.min(w, h) * 0.38);
    const avatarSlot: SlotRect = {
      x: Math.round(w * 0.05),
      y: Math.round(h * 0.34),
      width: avatarSize,
      height: avatarSize,
      radius: Math.round(avatarSize / 2),
      shape: 'circle',
      borderWidth: 0,
      borderColor: '#000000',
    };

    customOriginalSlotsRef.current = { bannerSlot, avatarSlot };

    setTemplate({
      id: `custom-${Date.now()}`,
      name: file.name,
      isCustom: true,
      width: w,
      height: h,
      dataUrl,
      layerOrder: 'above',
      bannerSlot,
      avatarSlot,
    });
  }, []);

  const handleUpdateSlot = useCallback(
    (slotKey: 'bannerSlot' | 'avatarSlot', updated: SlotRect) => {
      setTemplate((prev) => ({
        ...prev,
        [slotKey]: updated,
      }));
    },
    []
  );

  const handleUpdateLayerOrder = useCallback((order: LayerOrder) => {
    setTemplate((prev) => ({ ...prev, layerOrder: order }));
  }, []);

  const handleResetCurrentTemplate = useCallback(() => {
    if (template.isCustom && customOriginalSlotsRef.current) {
      const orig = customOriginalSlotsRef.current;
      setTemplate((prev) => ({
        ...prev,
        bannerSlot: { ...orig.bannerSlot },
        avatarSlot: { ...orig.avatarSlot },
      }));
      return;
    }

    const foundPreset = presets.find((p) => p.id === template.id) ?? presets[0];
    setTemplate({ ...foundPreset });
  }, [presets, template.id, template.isCustom]);

  const handleUploadAssets = useCallback(
    async (files: FileList | File[], forcedRole?: AssetRole) => {
      const fileArr = Array.from(files).filter((f) => f.type.startsWith('image/'));
      if (fileArr.length === 0) return;

      const parsed = await Promise.all(
        fileArr.map((f) => fileToUploadedAsset(f, forcedRole))
      );

      setAssets((prev) => {
        let next = [...prev];
        for (const item of parsed) {
          const idx = next.findIndex((a) => a.role === item.role);
          if (idx !== -1) {
            next[idx] = item;
          } else {
            next = item.role === 'banner' ? [item, ...next] : [...next, item];
          }
        }
        return next;
      });
    },
    []
  );

  const handleRemoveAsset = useCallback((id: string) => {
    setAssets((prev) => prev.filter((a) => a.id !== id));
  }, []);

  const handleUpdateSettings = useCallback((partial: Partial<BotSettings>) => {
    setSettings((prev) => ({ ...prev, ...partial }));
  }, []);

  const handleSendSimulatedCommand = useCallback(async () => {
    if (renamedAssets.length === 0) return;
    setIsSendingMsg(true);
    try {
      const bannerAsset = renamedAssets.find((a) => a.role === 'banner') ?? null;
      const avatarAsset = renamedAssets.find((a) => a.role === 'avatar') ?? null;
      const bannerSrc = bannerAsset?.dataUrl ?? null;
      const avatarSrc = avatarAsset?.dataUrl ?? null;
      const hasAnimatedGif = Boolean(bannerAsset?.isAnimated || avatarAsset?.isAnimated);
      const rendered = await renderCompositeTemplate(template, bannerSrc, avatarSrc);

      const newMsg: SimulatedMessage = {
        id: `msg-${Date.now()}`,
        timestamp: `اليوم الساعة ${formatArabicTime(new Date())}`,
        commandText: `/${settings.commandName.trim() || 'avt'}`,
        executorUsername: settings.executorUsername || 'nawaf',
        templateSnapshot: { ...template },
        compositeDataUrl: rendered,
        bannerSrc,
        avatarSrc,
        hasAnimatedGif,
        attachments: renamedAssets.map((a) => ({ ...a })),
        embedColor: settings.embedColor,
        embedTitle: settings.embedTitle,
        embedFooter: settings.embedFooter,
        downloadEmoji: settings.downloadEmoji || '💾',
        buttonLabel: settings.buttonLabel || 'معاينة',
        ephemeralVisible: false,
        downloadsTriggered: 0,
      };

      setMessages((prev) => [...prev, newMsg]);
    } finally {
      setIsSendingMsg(false);
    }
  }, [renamedAssets, settings, template]);

  const handleToggleEphemeral = useCallback((messageId: string, open?: boolean) => {
    setMessages((prev) =>
      prev.map((m) =>
        m.id === messageId
          ? { ...m, ephemeralVisible: open !== undefined ? open : !m.ephemeralVisible }
          : m
      )
    );
  }, []);

  const handleRecordDownload = useCallback((messageId: string) => {
    setMessages((prev) =>
      prev.map((m) =>
        m.id === messageId
          ? { ...m, downloadsTriggered: m.downloadsTriggered + 1 }
          : m
      )
    );
  }, []);

  const handleTopExportZip = async () => {
    setIsExportingTop(true);
    try {
      await exportBotProjectZip(settings, template);
    } finally {
      setIsExportingTop(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#0B0E14] text-slate-100 flex flex-col">
      {/* Strict 3-Zone Top Bar */}
      <header className="sticky top-0 z-40 bg-[#0B0E14]/95 backdrop-blur-sm border-b border-slate-800/80">
        <div className="max-w-[1380px] mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-8">
          <button
            type="button"
            onClick={() => setActiveTab('template')}
            className="text-base sm:text-lg font-bold tracking-tight text-white whitespace-nowrap shrink-0 cursor-pointer"
          >
            استوديو بوت برق
          </button>

          <nav
            aria-label="أقسام الاستوديو"
            className="flex items-center gap-5 sm:gap-7 text-xs sm:text-sm font-medium"
          >
            <button
              type="button"
              onClick={() => setActiveTab('template')}
              className={`py-1 transition-colors border-b-2 whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === 'template'
                  ? 'text-white border-[#5865F2]'
                  : 'text-slate-400 border-transparent hover:text-slate-200'
              }`}
            >
              قالب برق
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('preview')}
              className={`py-1 transition-colors border-b-2 whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === 'preview'
                  ? 'text-white border-[#5865F2]'
                  : 'text-slate-400 border-transparent hover:text-slate-200'
              }`}
            >
              معاينة ديسكورد
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('code')}
              className={`py-1 transition-colors border-b-2 whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === 'code'
                  ? 'text-white border-[#5865F2]'
                  : 'text-slate-400 border-transparent hover:text-slate-200'
              }`}
            >
              كود البوت
            </button>
          </nav>

          <div className="shrink-0">
            <button
              type="button"
              onClick={handleTopExportZip}
              disabled={isExportingTop}
              className="px-4 py-2 text-xs font-semibold text-white bg-[#5865F2] hover:bg-[#4752C4] disabled:opacity-50 rounded-lg transition-colors flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">
                {isExportingTop ? 'جاري التصدير...' : 'تصدير مشروع البوت'}
              </span>
              <span className="sm:hidden">تصدير</span>
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-[1380px] w-full mx-auto px-4 sm:px-6 py-6 sm:py-8">
        <div className="mb-6 flex flex-col sm:flex-row sm:items-end justify-between gap-3">
          <div>
            <h1 className="text-xl sm:text-2xl font-bold text-white [text-wrap:balance]">
              {activeTab === 'template' && 'قالب برق الرسمي — تعبئة البنر والصورة مع دعم GIF'}
              {activeTab === 'preview' && 'معاينة الإمبد والأمر المباشر في ديسكورد'}
              {activeTab === 'code' && 'كود بوت ديسكورد الجاهز للتشغيل'}
            </h1>
            <p className="text-xs sm:text-sm text-slate-400 mt-1">
              {activeTab === 'template' &&
                'قالبك مفرّغ بدقة البكسل دون المساس بشارة ⚡ BRQ أو الشارات أو علامة الحالة؛ ارفع صورة أو GIF للبنر أو الافاتار لمعاينتها فوراً.'}
              {activeTab === 'preview' &&
                'أمر واحد فقط (/avt) بخيارين: الصورة والبنر — يرسله مباشرة بنفس الروم كإمبد متحرك (للـ GIF) أسفله زر تحميل مباشر (💾) وزر معاينة.'}
              {activeTab === 'code' &&
                'ملفات Node.js جاهزة للتشغيل تدعم صور GIF المتحركة داخل الإمبد ومرفق بها القالب المفرّغ assets/template.png.'}
            </p>
          </div>

          <div className="flex items-center gap-2 text-xs text-slate-400 shrink-0">
            <span className="font-mono" dir="ltr">
              /{settings.commandName.trim() || 'avt'}
            </span>
            <span aria-hidden="true">·</span>
            <span>{settings.bannerFilePrefix}</span>
            <span aria-hidden="true">/</span>
            <span>{settings.avatarFilePrefix}</span>
          </div>
        </div>

        {activeTab === 'template' && (
          <TemplateCalibrator
            template={template}
            presets={presets}
            compositeDataUrl={compositeDataUrl}
            isRendering={isRendering}
            assets={renamedAssets}
            onSelectPreset={handleSelectPreset}
            onUploadCustomTemplate={handleUploadCustomTemplate}
            onUpdateSlot={handleUpdateSlot}
            onUpdateLayerOrder={handleUpdateLayerOrder}
            onResetCurrentTemplate={handleResetCurrentTemplate}
            onUploadAssets={handleUploadAssets}
            onRemoveAsset={handleRemoveAsset}
            onGoToDiscordPreview={() => {
              setActiveTab('preview');
              handleSendSimulatedCommand();
            }}
          />
        )}

        {activeTab === 'preview' && (
          <DiscordSimulator
            settings={settings}
            assets={renamedAssets}
            messages={messages}
            isSending={isSendingMsg}
            onUpdateSettings={handleUpdateSettings}
            onUploadAssets={handleUploadAssets}
            onRemoveAsset={handleRemoveAsset}
            onSendSimulatedCommand={handleSendSimulatedCommand}
            onToggleEphemeral={handleToggleEphemeral}
            onRecordDownload={handleRecordDownload}
            onClearMessages={() => setMessages([])}
          />
        )}

        {activeTab === 'code' && (
          <BotCodeExporter settings={settings} template={template} />
        )}
      </main>
    </div>
  );
}
