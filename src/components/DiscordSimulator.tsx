import React, { useRef, useState } from 'react';
import {
  Check,
  Download,
  EyeOff,
  Hash,
  ImagePlus,
  Send,
  Trash2,
  X,
  Zap,
} from 'lucide-react';
import type {
  AssetRole,
  BotSettings,
  SimulatedMessage,
  UploadedAsset,
} from '../types/bot';
import { formatBytes } from '../utils/canvasCompositor';
import { downloadMessageAssets, downloadSingleAsset } from '../utils/downloadHelpers';
import { LiveCompositeView } from './LiveCompositeView';

interface DiscordSimulatorProps {
  settings: BotSettings;
  assets: UploadedAsset[];
  messages: SimulatedMessage[];
  isSending: boolean;
  onUpdateSettings: (partial: Partial<BotSettings>) => void;
  onUploadAssets: (files: FileList | File[], forcedRole?: AssetRole) => void;
  onRemoveAsset: (id: string) => void;
  onSendSimulatedCommand: () => void;
  onToggleEphemeral: (messageId: string, open?: boolean) => void;
  onRecordDownload: (messageId: string) => void;
  onClearMessages: () => void;
}

const DISCORD_COLOR_SWATCHES = [
  '#2B2D31',
  '#1E1F22',
  '#000000',
  '#5865F2',
  '#4E5058',
  '#383A40',
];

export const DiscordSimulator: React.FC<DiscordSimulatorProps> = ({
  settings,
  assets,
  messages,
  isSending,
  onUpdateSettings,
  onUploadAssets,
  onRemoveAsset,
  onSendSimulatedCommand,
  onToggleEphemeral,
  onRecordDownload,
  onClearMessages,
}) => {
  const bannerInputRef = useRef<HTMLInputElement | null>(null);
  const avatarInputRef = useRef<HTMLInputElement | null>(null);
  const [downloadNotice, setDownloadNotice] = useState<Record<string, string>>({});
  const [lightboxMsg, setLightboxMsg] = useState<SimulatedMessage | null>(null);

  const bannerAsset = assets.find((a) => a.role === 'banner') ?? null;
  const avatarAsset = assets.find((a) => a.role === 'avatar') ?? null;

  const handleDirectDownloadClick = async (msg: SimulatedMessage) => {
    const result = await downloadMessageAssets(
      msg.attachments,
      `صور-${settings.botName || 'برق'}.zip`
    );
    onRecordDownload(msg.id);

    const noticeText =
      result.count === 1
        ? `تم تحميل: ${msg.attachments[0].renamedName}`
        : `تم تحميل ${result.count} ملفات بأسماء برق التلقائية`;

    setDownloadNotice((prev) => ({ ...prev, [msg.id]: noticeText }));
    setTimeout(() => {
      setDownloadNotice((prev) => {
        const next = { ...prev };
        delete next[msg.id];
        return next;
      });
    }, 3500);
  };

  const handlePreviewButtonClick = (msg: SimulatedMessage) => {
    onToggleEphemeral(msg.id, !msg.ephemeralVisible);
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
      {/* Authentic Discord Channel Preview (Right in RTL: 8 columns) */}
      <section className="lg:col-span-8 bg-[#313338] border border-slate-800 rounded-xl overflow-hidden flex flex-col min-h-[640px]">
        {/* Channel Header */}
        <div className="px-4 py-3 bg-[#2B2D31] border-b border-[#1E1F22] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <Hash className="w-4 h-4 text-[#80848E] shrink-0" />
            <span className="text-sm font-semibold text-white truncate">
              خلفيات-وبنرات
            </span>
            <span className="text-xs text-[#949BA4] hidden sm:inline truncate">
              — أمر واحد بخيارين (الصورة / البنر) مع دعم GIF المتحركة
            </span>
          </div>

          {messages.length > 1 && (
            <button
              type="button"
              onClick={onClearMessages}
              className="text-xs text-[#949BA4] hover:text-white transition-colors whitespace-nowrap shrink-0"
            >
              مسح السجل
            </button>
          )}
        </div>

        {/* Channel Messages Feed */}
        <div className="flex-1 p-4 sm:p-5 space-y-6 overflow-y-auto max-h-[620px]">
          {messages.length === 0 ? (
            <div className="h-full min-h-[360px] flex flex-col items-center justify-center text-center px-4">
              <div className="w-12 h-12 rounded-xl bg-[#2B2D31] flex items-center justify-center mb-3 text-[#949BA4]">
                <Zap className="w-6 h-6" />
              </div>
              <p className="text-sm font-medium text-slate-200">
                اختر الصورة أو البنر بالأسفل ثم اضغط إرسال
              </p>
              <p className="text-xs text-[#949BA4] mt-1 max-w-sm">
                يرسل البوت القالب مباشرة في نفس الروم بدون كلام إضافي، ويقبل صور GIF لتتحرك داخل الإمبد.
              </p>
            </div>
          ) : (
            messages.map((msg) => (
              <div key={msg.id} className="space-y-2.5">
                {/* Bot Message Row (Clean standalone channel drop, zero command chatter) */}
                <div className="flex items-start gap-3">
                  <div className="w-10 h-10 rounded-full bg-black border border-slate-700 flex items-center justify-center text-amber-400 shrink-0">
                    <Zap className="w-5 h-5" />
                  </div>

                  <div className="min-w-0 flex-1 space-y-2">
                    <div className="flex items-center gap-2 text-xs">
                      <span className="text-sm font-semibold text-white">
                        {settings.botName || 'برق'}
                      </span>
                      <span className="px-1.5 py-0.5 text-[10px] font-semibold bg-[#5865F2] text-white rounded">
                        APP
                      </span>
                      <span className="text-[#949BA4] tabular-nums">{msg.timestamp}</span>
                      {msg.hasAnimatedGif && (
                        <span className="text-emerald-400 font-mono text-[11px]">GIF</span>
                      )}
                    </div>

                    {/* Pure Clean Discord Embed (Exact Discord Gray #2B2D31) */}
                    <div className="max-w-[520px] bg-[#2B2D31] rounded-lg overflow-hidden border border-[#1E1F22]">
                      <div
                        className="h-[3px] w-full"
                        style={{ backgroundColor: msg.embedColor || '#2B2D31' }}
                      />
                      <div className="p-2.5 space-y-2">
                        {msg.embedTitle && (
                          <div className="text-sm font-semibold text-white px-1">
                            {msg.embedTitle}
                          </div>
                        )}

                        <button
                          type="button"
                          onClick={() => setLightboxMsg(msg)}
                          className="block w-full text-right rounded-md overflow-hidden bg-black focus:outline-none focus-visible:ring-2 focus-visible:ring-[#5865F2]"
                        >
                          <LiveCompositeView
                            template={msg.templateSnapshot}
                            bannerSrc={msg.bannerSrc}
                            avatarSrc={msg.avatarSrc}
                            compositeDataUrl={msg.compositeDataUrl}
                            hasAnimatedGif={msg.hasAnimatedGif}
                            alt="معاينة القالب داخل الإمبد"
                          />
                        </button>

                        {/* Discord Subtext Executor Mention (-# @nawaf) on bottom margin of embed */}
                        <div className="pt-0.5 px-1 flex items-center justify-between gap-2">
                          <span
                            dir="ltr"
                            className="inline-block text-[11px] leading-4 text-[#949BA4]"
                          >
                            <span className="px-1 py-0.5 rounded-[3px] bg-[#5865F2]/20 text-[#C9CDFB] font-medium hover:bg-[#5865F2]/35 transition-colors">
                              @{(msg.executorUsername || 'nawaf').replace(/^@/, '')}
                            </span>
                          </span>
                          {msg.embedFooter && (
                            <span className="text-[11px] text-[#949BA4]">
                              {msg.embedFooter}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    {/* Dual Buttons Underneath Embed: Icon-only 💾 direct download + معاينة preview */}
                    <div className="flex flex-wrap items-center gap-2 pt-0.5">
                      <button
                        type="button"
                        onClick={() => handleDirectDownloadClick(msg)}
                        aria-label="تحميل الصور مباشرة"
                        title="تحميل مباشر على الجهاز"
                        className="px-3 py-1.5 text-base leading-none text-white bg-[#4E5058] hover:bg-[#6D6F78] active:bg-[#5C5E66] rounded-[4px] transition-colors flex items-center justify-center shrink-0 cursor-pointer"
                      >
                        <span aria-hidden="true">{msg.downloadEmoji || settings.downloadEmoji || '💾'}</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => handlePreviewButtonClick(msg)}
                        className="px-4 py-2 text-xs font-medium text-white bg-[#4E5058] hover:bg-[#6D6F78] active:bg-[#5C5E66] rounded-[4px] transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <span>{msg.buttonLabel || settings.buttonLabel || 'معاينة'}</span>
                      </button>

                      {downloadNotice[msg.id] && (
                        <span className="text-xs text-emerald-400 flex items-center gap-1">
                          <Check className="w-3.5 h-3.5" />
                          <span>{downloadNotice[msg.id]}</span>
                        </span>
                      )}
                    </div>

                    {/* Ephemeral Private Reply Showing Renamed Original Files (Preserving GIFs) */}
                    {msg.ephemeralVisible && (
                      <div className="mt-2.5 max-w-[520px] bg-[#2B2D31]/90 border border-[#3F4147] rounded-lg p-3.5 space-y-3">
                        <div className="flex items-center justify-between gap-2 text-[11px] text-[#949BA4]">
                          <div className="flex items-center gap-1.5">
                            <EyeOff className="w-3.5 h-3.5" />
                            <span>مرئي لك فقط ({msg.attachments.length})</span>
                          </div>
                          <button
                            type="button"
                            onClick={() => onToggleEphemeral(msg.id, false)}
                            className="text-[#00A8FC] hover:underline whitespace-nowrap"
                          >
                            إخفاء
                          </button>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                          {msg.attachments.map((att) => (
                            <div
                              key={att.id}
                              className="bg-[#1E1F22] rounded-md p-2 flex items-center gap-2.5 border border-[#2B2D31]"
                            >
                              <img
                                src={att.dataUrl}
                                alt={att.renamedName}
                                referrerPolicy="no-referrer"
                                className="w-12 h-12 rounded object-cover shrink-0 bg-black"
                              />
                              <div className="min-w-0 flex-1">
                                <div className="text-xs font-medium text-white truncate">
                                  {att.renamedName}
                                </div>
                                <div
                                  className="text-[11px] text-[#949BA4] font-mono tabular-nums"
                                  dir="ltr"
                                >
                                  {att.isAnimated ? 'GIF · ' : ''}
                                  {formatBytes(att.sizeBytes)}
                                </div>
                              </div>
                              <button
                                type="button"
                                onClick={() => downloadSingleAsset(att)}
                                aria-label={`تحميل ${att.renamedName}`}
                                className="p-2 rounded bg-[#2B2D31] hover:bg-[#4E5058] text-slate-200 transition-colors shrink-0"
                              >
                                <Download className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            ))
          )}
        </div>

        {/* Authentic Single Slash Command Bar with ONLY 2 Options: الصورة & البنر */}
        <div className="p-3.5 bg-[#2B2D31] border-t border-[#1E1F22]">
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

          <div className="flex flex-wrap items-center gap-2 bg-[#383A40] rounded-lg px-3 py-2.5">
            <span
              dir="ltr"
              className="font-mono text-xs font-semibold px-2 py-1 rounded bg-[#1E1F22] text-white shrink-0"
            >
              /{settings.commandName.trim() || 'avt'}
            </span>

            {/* Option 1: الصورة */}
            <div className="flex items-center bg-[#1E1F22] rounded-md border border-[#4E5058]/60 overflow-hidden">
              <button
                type="button"
                onClick={() => avatarInputRef.current?.click()}
                className="px-2.5 py-1 text-xs flex items-center gap-1.5 text-slate-200 hover:bg-[#2B2D31] transition-colors whitespace-nowrap"
              >
                <span className="text-[#949BA4]">الصورة:</span>
                {avatarAsset ? (
                  <span className="text-white font-medium max-w-[115px] truncate">
                    {avatarAsset.renamedName}
                  </span>
                ) : (
                  <span className="text-[#00A8FC] flex items-center gap-1">
                    <ImagePlus className="w-3 h-3" />
                    <span>اختر</span>
                  </span>
                )}
              </button>
              {avatarAsset && (
                <button
                  type="button"
                  onClick={() => onRemoveAsset(avatarAsset.id)}
                  aria-label="إزالة خيار الصورة"
                  className="px-1.5 py-1 text-[#949BA4] hover:text-rose-400 border-r border-[#2B2D31]"
                >
                  <Trash2 className="w-3 h-3" />
                </button>
              )}
            </div>

            {/* Option 2: البنر */}
            <div className="flex items-center bg-[#1E1F22] rounded-md border border-[#4E5058]/60 overflow-hidden">
              <button
                type="button"
                onClick={() => bannerInputRef.current?.click()}
                className="px-2.5 py-1 text-xs flex items-center gap-1.5 text-slate-200 hover:bg-[#2B2D31] transition-colors whitespace-nowrap"
              >
                <span className="text-[#949BA4]">البنر:</span>
                {bannerAsset ? (
                  <span className="text-white font-medium max-w-[115px] truncate">
                    {bannerAsset.renamedName}
                  </span>
                ) : (
                  <span className="text-[#00A8FC] flex items-center gap-1">
                    <ImagePlus className="w-3 h-3" />
                    <span>اختر</span>
                  </span>
                )}
              </button>
              {bannerAsset && (
                <button
                  type="button"
                  onClick={() => onRemoveAsset(bannerAsset.id)}
                  aria-label="إزالة خيار البنر"
                  className="px-1.5 py-1 text-[#949BA4] hover:text-rose-400 border-r border-[#2B2D31]"
                >
                  <Trash2 className="w-3 h-3" />
                </button>
              )}
            </div>

            <div className="flex-1" />

            <button
              type="button"
              onClick={onSendSimulatedCommand}
              disabled={assets.length === 0 || isSending}
              className="px-4 py-1.5 text-xs font-semibold text-white bg-[#5865F2] hover:bg-[#4752C4] disabled:opacity-40 rounded-md transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Send className="w-3.5 h-3.5" />
              <span>{isSending ? 'جاري الإرسال...' : 'إرسال'}</span>
            </button>
          </div>
        </div>
      </section>

      {/* Live Bot & Embed Settings Sidebar (Left in RTL: 4 columns) */}
      <aside className="lg:col-span-4 bg-[#11161F] border border-slate-800/80 rounded-xl p-5 space-y-5">
        <div>
          <h2 className="text-sm font-semibold text-slate-100">
            إعدادات الأمر والإمبد
          </h2>
          <p className="text-xs text-slate-400 mt-1">
            أمر واحد مباشر بخيارين (الصورة والبنر) — الإعدادات تتزامن تلقائياً مع كود البوت.
          </p>
        </div>

        <div className="space-y-3.5 pt-3 border-t border-slate-800/70">
          <div className="grid grid-cols-2 gap-3">
            <label className="flex flex-col gap-1">
              <span className="text-xs text-slate-400">اسم البوت</span>
              <input
                type="text"
                value={settings.botName}
                onChange={(e) => onUpdateSettings({ botName: e.target.value })}
                className="px-3 py-2 text-xs bg-[#0B0E14] border border-slate-800 rounded-lg text-slate-100 focus:outline-none focus:border-[#5865F2]"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-xs text-slate-400">اسم الأمر (/)</span>
              <input
                type="text"
                value={settings.commandName}
                onChange={(e) => onUpdateSettings({ commandName: e.target.value })}
                className="px-3 py-2 text-xs bg-[#0B0E14] border border-slate-800 rounded-lg text-slate-100 focus:outline-none focus:border-[#5865F2]"
              />
            </label>
          </div>

          <label className="flex flex-col gap-1">
            <span className="text-xs text-slate-400">
              منشن منفذ الأمر بالمعاينة (يُضاف تلقائياً بصيغة <span className="font-mono" dir="ltr">-# @user</span>)
            </span>
            <input
              type="text"
              dir="ltr"
              value={settings.executorUsername}
              onChange={(e) =>
                onUpdateSettings({ executorUsername: e.target.value.replace(/^@/, '') })
              }
              className="px-3 py-2 text-xs font-mono bg-[#0B0E14] border border-slate-800 rounded-lg text-slate-100 focus:outline-none focus:border-[#5865F2]"
            />
          </label>

          <div className="grid grid-cols-2 gap-3">
            <label className="flex flex-col gap-1">
              <span className="text-xs text-slate-400">رمز زر التحميل (بدون نص)</span>
              <input
                type="text"
                value={settings.downloadEmoji}
                onChange={(e) => onUpdateSettings({ downloadEmoji: e.target.value })}
                className="px-3 py-2 text-xs bg-[#0B0E14] border border-slate-800 rounded-lg text-slate-100 focus:outline-none focus:border-[#5865F2]"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-xs text-slate-400">نص زر المعاينة</span>
              <input
                type="text"
                value={settings.buttonLabel}
                onChange={(e) => onUpdateSettings({ buttonLabel: e.target.value })}
                className="px-3 py-2 text-xs bg-[#0B0E14] border border-slate-800 rounded-lg text-slate-100 focus:outline-none focus:border-[#5865F2]"
              />
            </label>
          </div>

          <label className="flex flex-col gap-1">
            <span className="text-xs text-slate-400">عنوان الإمبد (اختياري)</span>
            <input
              type="text"
              placeholder="فارغ لعرض القالب فقط بدون نصوص"
              value={settings.embedTitle}
              onChange={(e) => onUpdateSettings({ embedTitle: e.target.value })}
              className="px-3 py-2 text-xs bg-[#0B0E14] border border-slate-800 rounded-lg text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-[#5865F2]"
            />
          </label>

          <label className="flex flex-col gap-1">
            <span className="text-xs text-slate-400">تذييل الإمبد (اختياري)</span>
            <input
              type="text"
              placeholder="فارغ لعرض القالب فقط"
              value={settings.embedFooter}
              onChange={(e) => onUpdateSettings({ embedFooter: e.target.value })}
              className="px-3 py-2 text-xs bg-[#0B0E14] border border-slate-800 rounded-lg text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-[#5865F2]"
            />
          </label>

          {/* Embed Accent Color */}
          <div className="flex flex-col gap-2">
            <span className="text-xs text-slate-400">لون شريط الإمبد</span>
            <div className="flex items-center gap-2">
              {DISCORD_COLOR_SWATCHES.map((hex) => (
                <button
                  key={hex}
                  type="button"
                  onClick={() => onUpdateSettings({ embedColor: hex })}
                  aria-label={`اختيار اللون ${hex}`}
                  className={`w-7 h-7 rounded-md border transition-transform ${
                    settings.embedColor.toLowerCase() === hex.toLowerCase()
                      ? 'border-white scale-105'
                      : 'border-slate-700 hover:scale-105'
                  }`}
                  style={{ backgroundColor: hex }}
                />
              ))}
              <input
                type="color"
                aria-label="اختيار لون مخصص"
                value={settings.embedColor}
                onChange={(e) => onUpdateSettings({ embedColor: e.target.value })}
                className="w-8 h-7 rounded bg-transparent border border-slate-700 cursor-pointer"
              />
            </div>
          </div>
        </div>

        {/* Auto-Renaming Settings */}
        <div className="space-y-3 pt-4 border-t border-slate-800/70">
          <h3 className="text-xs font-semibold text-slate-200">
            التسمية التلقائية عند التحميل
          </h3>

          <label className="flex flex-col gap-1">
            <span className="text-xs text-slate-400">اسم البنر (العرضي)</span>
            <input
              type="text"
              value={settings.bannerFilePrefix}
              onChange={(e) => onUpdateSettings({ bannerFilePrefix: e.target.value })}
              className="px-3 py-2 text-xs bg-[#0B0E14] border border-slate-800 rounded-lg text-slate-100 focus:outline-none focus:border-[#5865F2]"
            />
          </label>

          <label className="flex flex-col gap-1">
            <span className="text-xs text-slate-400">اسم الصورة (الافاتار)</span>
            <input
              type="text"
              value={settings.avatarFilePrefix}
              onChange={(e) => onUpdateSettings({ avatarFilePrefix: e.target.value })}
              className="px-3 py-2 text-xs bg-[#0B0E14] border border-slate-800 rounded-lg text-slate-100 focus:outline-none focus:border-[#5865F2]"
            />
          </label>
        </div>
      </aside>

      {/* Lightbox Modal (Supports Live GIF Animation!) */}
      {lightboxMsg && (
        <div
          onClick={() => setLightboxMsg(null)}
          className="fixed inset-0 z-50 bg-black/85 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="relative max-w-4xl w-full bg-[#11161F] border border-slate-800 rounded-xl p-3"
          >
            <button
              type="button"
              onClick={() => setLightboxMsg(null)}
              aria-label="إغلاق المعاينة"
              className="absolute top-3 left-3 z-20 p-1.5 rounded-lg bg-slate-900/90 text-slate-300 hover:text-white border border-slate-700"
            >
              <X className="w-4 h-4" />
            </button>
            <div className="rounded-lg overflow-hidden">
              <LiveCompositeView
                template={lightboxMsg.templateSnapshot}
                bannerSrc={lightboxMsg.bannerSrc}
                avatarSrc={lightboxMsg.avatarSrc}
                compositeDataUrl={lightboxMsg.compositeDataUrl}
                hasAnimatedGif={lightboxMsg.hasAnimatedGif}
                alt="معاينة كاملة للقالب"
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
