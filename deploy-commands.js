// @ts-nocheck
import 'dotenv/config';
import { REST, Routes } from 'discord.js';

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

async function clearCommands() {
  try {
    console.log('جاري حذف جميع أوامر السلاش من البوت...');
    if (process.env.CLIENT_ID) {
      await rest.put(Routes.applicationCommands(process.env.CLIENT_ID), { body: [] });
      if (process.env.GUILD_ID) {
        await rest.put(
          Routes.applicationGuildCommands(process.env.CLIENT_ID, process.env.GUILD_ID),
          { body: [] }
        );
      }
      console.log('تم حذف جميع أوامر السلاش بنجاح.');
    } else {
      console.log('يتم حذف الأوامر تلقائياً عند تشغيل node index.js.');
    }
  } catch (error) {
    console.error('فشل حذف الأوامر:', error);
    process.exit(1);
  }
}

clearCommands();
