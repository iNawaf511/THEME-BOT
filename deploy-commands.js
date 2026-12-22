// @ts-nocheck
import 'dotenv/config';
import fs from 'node:fs';
import { REST, Routes, SlashCommandBuilder } from 'discord.js';

const config = JSON.parse(fs.readFileSync('./config.json', 'utf8'));

const command = new SlashCommandBuilder()
  .setName(config.slashCommand)
  .setDescription('تعبئة قالب برق بالصورة أو البنر وإرساله كإمبد بزر تحميل واحد (يدعم GIF)')
  .addAttachmentOption((opt) =>
    opt
      .setName('الصورة')
      .setDescription('الصورة الرمزية (تُسمى تلقائياً بروفايل برق — تدعم GIF)')
      .setRequired(false)
  )
  .addAttachmentOption((opt) =>
    opt
      .setName('البنر')
      .setDescription('صورة البنر العرضية (تُسمى تلقائياً بنر برق — تدعم GIF)')
      .setRequired(false)
  );

const rest = new REST({ version: '10' }).setToken(process.env.DISCORD_TOKEN);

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
