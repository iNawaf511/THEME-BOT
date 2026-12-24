// @ts-nocheck
import 'dotenv/config';
import fs from 'node:fs';
import {
  ChannelType,
  PermissionFlagsBits,
  REST,
  Routes,
  SlashCommandBuilder,
} from 'discord.js';

const config = JSON.parse(fs.readFileSync('./config.json', 'utf8'));

const avtCommand = new SlashCommandBuilder()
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

const setRoomCommand = new SlashCommandBuilder()
  .setName('setroom')
  .setDescription('تحديد أو إيقاف الروم التلقائي الذي يحوّل أي صور تُرسل فيه إلى إمبد برق')
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageChannels)
  .addChannelOption((opt) =>
    opt
      .setName('الروم')
      .setDescription('الروم المخصص للرصد التلقائي (يستخدم الروم الحالي إذا تُرك فارغاً)')
      .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
      .setRequired(false)
  )
  .addBooleanOption((opt) =>
    opt
      .setName('تفعيل')
      .setDescription('تفعيل أو إيقاف الرصد التلقائي للروم')
      .setRequired(false)
  );

const syncCommand = new SlashCommandBuilder()
  .setName('sync')
  .setDescription('تصفية كل رسائل الصور القديمة في الروم ودمج كل افاتار مع بنره في إمبد برق بدون حذف القديم')
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageChannels)
  .addIntegerOption((opt) =>
    opt
      .setName('الحد')
      .setDescription('أقصى عدد إمبدات للتحويل في هذه الدفعة (اختياري — اتركه فارغاً للكل)')
      .setMinValue(1)
      .setMaxValue(500)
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
const body = [avtCommand.toJSON(), setRoomCommand.toJSON(), syncCommand.toJSON()];

async function deploy() {
  try {
    console.log(`جاري تسجيل الأوامر /${config.slashCommand} و /setroom و /sync ...`);
    if (process.env.GUILD_ID) {
      await rest.put(
        Routes.applicationGuildCommands(process.env.CLIENT_ID, process.env.GUILD_ID),
        { body }
      );
      console.log('تم تسجيل الأوامر بنجاح داخل السيرفر.');
    } else {
      await rest.put(Routes.applicationCommands(process.env.CLIENT_ID), { body });
      console.log('تم تسجيل الأوامر عالمياً بنجاح.');
    }
  } catch (error) {
    console.error('فشل تسجيل الأوامر:', error);
    process.exit(1);
  }
}

deploy();
