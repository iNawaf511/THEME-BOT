// @ts-nocheck
import 'dotenv/config';
import fs from 'node:fs';
import { REST, Routes, SlashCommandBuilder } from 'discord.js';

const config = JSON.parse(fs.readFileSync('./config.json', 'utf8'));

const command = new SlashCommandBuilder()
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
  );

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

async function deploy() {
  try {
    console.log(`جاري تسجيل الأمر /${config.slashCommand} ...`);
    if (process.env.GUILD_ID) {
      await rest.put(
        Routes.applicationGuildCommands(process.env.CLIENT_ID, process.env.GUILD_ID),
        { body: [command.toJSON()] }
      );
      console.log('تم تسجيل الأمر بنجاح داخل السيرفر.');
    } else {
      await rest.put(Routes.applicationCommands(process.env.CLIENT_ID), {
        body: [command.toJSON()],
      });
      console.log('تم تسجيل الأمر عالمياً بنجاح.');
    }
  } catch (error) {
    console.error('فشل تسجيل الأمر:', error);
    process.exit(1);
  }
}

deploy();
