import JSZip from 'jszip';
import botIndexRaw from '../../index.js?raw';
import botDeployRaw from '../../deploy-commands.js?raw';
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

function stripTsNoCheck(code: string): string {
  return code.replace(/^\/\/\s*@ts-nocheck\r?\n/, '');
}

export function generateBotFiles(
  settings: BotSettings,
  template: TemplateConfig
): GeneratedBotFile[] {
  const slashName = sanitizeSlashName(settings.commandName);

  const configObject = {
    botName: settings.botName,
    slashCommand: slashName,
    watchChannelId: '1567001669471047750',
    allowedRoleId: '1097800649854431302',
    deleteSourceMessage: true,
    telegramBridge: {
      channelUsername: '',
      discordChannelId: '1567005961527500840',
      pollIntervalSeconds: 180,
      enabled: true,
    },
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
      name: 'barq-discord-avatar-bot',
      version: '3.0.0',
      description:
        'بوت ديسكورد خفيف بأمر واحد (الصورة / البنر) مع تعبئة قالب برق تلقائياً ودعم GIF المتحركة بدون مكتبات أصلية ثقيلة',
      type: 'module',
      main: 'index.js',
      scripts: {
        deploy: 'node deploy-commands.js',
        start: 'node index.js',
      },
      dependencies: {
        'discord.js': '^14.28.1',
        dotenv: '^17.2.3',
        gifenc: '^1.0.3',
        'jpeg-js': '^0.4.4',
        omggif: '^1.0.10',
        pngjs: '^7.0.0',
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

  const indexJs = stripTsNoCheck(botIndexRaw);
  const deployCommandsJs = stripTsNoCheck(botDeployRaw);

  const readmeMd = `# ${settings.botName} — بوت ديسكورد للبنرات والافاتارات (يدعم GIF)

بوت ديسكورد خفيف وسريع جداً (بدون مكتبات C++/Rust ثقيلة) بأمر واحد فقط (\`/${slashName}\`) يحتوي على خيارين:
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
