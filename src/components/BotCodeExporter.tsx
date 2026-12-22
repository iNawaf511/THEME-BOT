import React, { useMemo, useState } from 'react';
import { Check, Copy, Download, FileCode2, FolderArchive } from 'lucide-react';
import type { BotSettings, TemplateConfig } from '../types/bot';
import { exportBotProjectZip, generateBotFiles } from '../utils/botCodeGenerator';

interface BotCodeExporterProps {
  settings: BotSettings;
  template: TemplateConfig;
}

export const BotCodeExporter: React.FC<BotCodeExporterProps> = ({
  settings,
  template,
}) => {
  const files = useMemo(
    () => generateBotFiles(settings, template),
    [settings, template]
  );

  const [activePath, setActivePath] = useState<string>('index.js');
  const [copiedPath, setCopiedPath] = useState<string | null>(null);
  const [isExporting, setIsExporting] = useState(false);

  const activeFile = files.find((f) => f.path === activePath) ?? files[0];

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(activeFile.content);
      setCopiedPath(activeFile.path);
      setTimeout(() => setCopiedPath(null), 2000);
    } catch {
      const textarea = document.createElement('textarea');
      textarea.value = activeFile.content;
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand('copy');
      document.body.removeChild(textarea);
      setCopiedPath(activeFile.path);
      setTimeout(() => setCopiedPath(null), 2000);
    }
  };

  const handleExportZip = async () => {
    setIsExporting(true);
    try {
      await exportBotProjectZip(settings, template);
    } finally {
      setIsExporting(false);
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
      {/* Code Viewer (Right in RTL: 8 columns) */}
      <section className="lg:col-span-8 bg-[#11161F] border border-slate-800/80 rounded-xl overflow-hidden flex flex-col">
        <div className="px-4 py-3 bg-[#0E131B] border-b border-slate-800/80 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-1 overflow-x-auto">
            {files.map((file) => {
              const isSelected = file.path === activeFile.path;
              return (
                <button
                  key={file.path}
                  type="button"
                  dir="ltr"
                  onClick={() => setActivePath(file.path)}
                  className={`px-3 py-1.5 text-xs font-mono rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    isSelected
                      ? 'bg-[#5865F2] text-white font-medium'
                      : 'text-slate-400 hover:text-slate-100 hover:bg-slate-800/60'
                  }`}
                >
                  {file.label}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={handleCopy}
            className="px-3 py-1.5 text-xs font-medium text-slate-200 bg-[#161C27] border border-slate-800 hover:bg-slate-800 rounded-md transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            {copiedPath === activeFile.path ? (
              <>
                <Check className="w-3.5 h-3.5 text-emerald-400" />
                <span className="text-emerald-400">تم النسخ</span>
              </>
            ) : (
              <>
                <Copy className="w-3.5 h-3.5" />
                <span>نسخ الملف</span>
              </>
            )}
          </button>
        </div>

        <div
          dir="ltr"
          className="p-4 sm:p-5 bg-[#090C11] overflow-x-auto max-h-[640px] overflow-y-auto"
        >
          <pre className="text-xs sm:text-[13px] leading-6 font-mono text-slate-200 whitespace-pre">
            <code>{activeFile.content}</code>
          </pre>
        </div>
      </section>

      {/* Export Summary & Deployment Guide (Left in RTL: 4 columns) */}
      <aside className="lg:col-span-4 flex flex-col gap-6">
        <div className="bg-[#11161F] border border-slate-800/80 rounded-xl p-5 space-y-4">
          <div className="flex items-start gap-3">
            <div className="p-2.5 rounded-lg bg-[#5865F2]/15 text-[#5865F2] shrink-0">
              <FolderArchive className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-slate-100">
                تحميل مشروع البوت كاملاً
              </h2>
              <p className="text-xs text-slate-400 mt-1 leading-relaxed">
                يشمل الحزمة كود البوت مع دعم GIF المتحركة داخل الإمبد وصورة القالب المفرّغ{' '}
                <span className="font-mono text-slate-300" dir="ltr">
                  assets/template.png
                </span>{' '}
                مضبوطة بدقة البكسل.
              </p>
            </div>
          </div>

          <div className="pt-3 border-t border-slate-800/70 space-y-2 text-xs text-slate-400">
            <div className="flex items-center justify-between gap-2">
              <span>الأمر الوحيد:</span>
              <span className="font-mono text-slate-200" dir="ltr">
                /{settings.commandName.trim() || 'برق'}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span>خيارات الأمر:</span>
              <span className="text-slate-200">الصورة · البنر</span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span>دعم GIF متحرك:</span>
              <span className="text-emerald-400 font-medium">مفعّل داخل الإمبد</span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span>القالب المضمّن:</span>
              <span className="text-slate-200 font-medium truncate max-w-[175px]">
                {template.name}
              </span>
            </div>
          </div>

          <button
            type="button"
            onClick={handleExportZip}
            disabled={isExporting}
            className="w-full py-2.5 px-4 text-xs font-semibold text-white bg-[#5865F2] hover:bg-[#4752C4] disabled:opacity-50 rounded-lg transition-colors flex items-center justify-center gap-2 whitespace-nowrap cursor-pointer"
          >
            <Download className="w-4 h-4" />
            <span>
              {isExporting ? 'جاري تجهيز ملف ZIP...' : 'تحميل ملفات البوت كاملة (ZIP)'}
            </span>
          </button>
        </div>

        <div className="bg-[#11161F] border border-slate-800/80 rounded-xl p-5 space-y-4">
          <div className="flex items-center gap-2">
            <FileCode2 className="w-4 h-4 text-slate-400" />
            <h3 className="text-sm font-semibold text-slate-100">
              خطوات تشغيل البوت
            </h3>
          </div>

          <ol className="space-y-3.5 text-xs text-slate-300 leading-relaxed border-t border-slate-800/70 pt-3.5">
            <li>
              <div className="font-semibold text-slate-100">
                01. تجهيز التوكن من Discord Developer Portal
              </div>
              <p className="text-slate-400 mt-0.5">
                أنشئ البوت وانسخ DISCORD_TOKEN و CLIENT_ID (لا تحتاج أي Intents إضافية لأن البوت يعمل بأمر Slash مباشر).
              </p>
            </li>
            <li>
              <div className="font-semibold text-slate-100">
                02. تعبئة ملف .env
              </div>
              <p className="text-slate-400 mt-0.5">
                فك الضغط وأعد تسمية{' '}
                <span className="font-mono text-slate-200" dir="ltr">
                  .env.example
                </span>{' '}
                إلى{' '}
                <span className="font-mono text-slate-200" dir="ltr">
                  .env
                </span>{' '}
                وضع التوكن ومعرف التطبيق.
              </p>
            </li>
            <li>
              <div className="font-semibold text-slate-100">
                03. التثبيت وتسجيل الأمر والتشغيل
              </div>
              <div
                dir="ltr"
                className="mt-1.5 px-3 py-2 rounded-md bg-[#090C11] border border-slate-800 font-mono text-[11px] text-slate-200 space-y-1"
              >
                <div>npm install</div>
                <div>npm run deploy</div>
                <div>npm start</div>
              </div>
            </li>
          </ol>
        </div>
      </aside>
    </div>
  );
};
