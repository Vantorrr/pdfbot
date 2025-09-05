import 'dotenv/config';
import { Telegraf, Markup } from 'telegraf';
import fs from 'fs';
import path from 'path';
import { createObjectCsvWriter } from 'csv-writer';
import http from 'http';

const token = process.env.TELEGRAM_BOT_TOKEN;
const channelUsername = process.env.CHANNEL_USERNAME;
const pdfPath = process.env.PDF_FILE || 'gift.pdf';
const csvPath = process.env.CSV_FILE || 'contacts.csv';
const adminIds = (process.env.ADMIN_IDS || '').split(',').map(s => s.trim()).filter(Boolean).map(n => Number(n)).filter(n => !Number.isNaN(n));

if (!token) {
  console.error('TELEGRAM_BOT_TOKEN is missing');
  process.exit(1);
}

const bot = new Telegraf(token);

const csvWriter = createObjectCsvWriter({
  path: csvPath,
  header: [
    { id: 'id', title: 'id' },
    { id: 'name', title: 'name' },
    { id: 'username', title: 'username' },
    { id: 'phone', title: 'phone' },
    { id: 'email', title: 'email' },
    { id: 'date', title: 'date' }
  ],
  append: true
});

async function sendGift(ctx) {
  if (fs.existsSync(pdfPath)) {
    const fileName = path.basename(pdfPath);
    await ctx.replyWithDocument({ source: pdfPath, filename: fileName });
  } else {
    await ctx.reply('Файл подарка не найден. Пожалуйста, сообщите администратору.');
    console.error(`Gift PDF not found at: ${pdfPath}`);
  }
}

async function isMember(ctx) {
  try {
    const chatMember = await ctx.telegram.getChatMember(channelUsername, ctx.from.id);
    const status = chatMember.status;
    return ['creator', 'administrator', 'member'].includes(status);
  } catch {
    return false;
  }
}

function isAdmin(ctx) {
  return adminIds.includes(ctx.from.id);
}

async function recordSubscriber(ctx) {
  try {
    if (!fs.existsSync(csvPath)) {
      fs.writeFileSync(csvPath, 'id,name,username,phone,email,date\n');
    }
    const data = fs.readFileSync(csvPath, 'utf8');
    const lines = data.split('\n').filter(l => l.trim().length > 0 && !l.startsWith('id,'));
    const already = lines.some(l => l.split(',')[0] === String(ctx.from.id));
    if (already) return;
    await csvWriter.writeRecords([{
      id: ctx.from.id,
      name: [ctx.from.first_name, ctx.from.last_name].filter(Boolean).join(' '),
      username: ctx.from.username || '',
      phone: '',
      email: '',
      date: new Date().toISOString()
    }]);
  } catch (e) {
    console.error('recordSubscriber error', e);
  }
}

function calculateStats() {
  if (!fs.existsSync(csvPath)) {
    return { total: 0, today: 0 };
  }
  const data = fs.readFileSync(csvPath, 'utf8');
  const rows = data.split('\n').filter(l => l.trim().length > 0 && !l.startsWith('id,'));
  const total = rows.length;
  const todayStr = new Date().toISOString().slice(0, 10);
  const today = rows.filter(l => {
    const parts = l.split(',');
    const date = (parts[5] || '').slice(0, 10);
    return date === todayStr;
  }).length;
  return { total, today };
}

bot.start(async (ctx) => {
  const subscribed = await isMember(ctx);
  try { await ctx.reply(' ', Markup.removeKeyboard()); } catch {}
  if (!subscribed) {
    await ctx.replyWithHTML(
      `Приветствую!\nЭтот бот отправит инструкцию «Как научиться лучше понимать себя и других людей» подписчикам моего канала t.me/julyapanyutina`,
      Markup.inlineKeyboard([
        [Markup.button.url('Подписаться', `https://t.me/${channelUsername.replace('@','')}`)],
        [Markup.button.callback('Проверить подписку', 'check_sub')]
      ])
    );
  } else {
    await ctx.reply('Спасибо за подписку! Отправляю подарок...');
    await sendGift(ctx);
    await recordSubscriber(ctx);
    await ctx.reply('Готово! Если не пришёл файл — нажми Проверить в меню.');
  }
});

bot.action('check_sub', async (ctx) => {
  const subscribed = await isMember(ctx);
  if (!subscribed) {
    return ctx.answerCbQuery('Подписка не найдена. Проверь, что подписался.', { show_alert: true });
  }
  await ctx.editMessageText('Подписка подтверждена! Отправляю подарок...');
  try { await ctx.reply(' ', Markup.removeKeyboard()); } catch {}
  await sendGift(ctx);
  await recordSubscriber(ctx);
  await ctx.reply('Готово! Данные зафиксированы.');
});

// Admin: /stats
bot.command('stats', async (ctx) => {
  if (!isAdmin(ctx)) return;
  const { total, today } = calculateStats();
  await ctx.reply(`Всего: ${total}\nСегодня: ${today}`);
});

// Admin: /export
bot.command('export', async (ctx) => {
  if (!isAdmin(ctx)) return;
  if (!fs.existsSync(csvPath)) {
    fs.writeFileSync(csvPath, 'id,name,username,phone,email,date\n');
  }
  await ctx.replyWithDocument({ source: csvPath, filename: 'contacts.csv' });
});

// Admin: /admin (панель)
bot.command('admin', async (ctx) => {
  if (!isAdmin(ctx)) return;
  const { total, today } = calculateStats();
  await ctx.reply(`Админ-панель\nВсего: ${total}\nСегодня: ${today}`);
  if (!fs.existsSync(csvPath)) {
    fs.writeFileSync(csvPath, 'id,name,username,phone,email,date\n');
  }
  await ctx.replyWithDocument({ source: csvPath, filename: 'contacts.csv' });
});

// Simple HTTP server for health checks
const port = process.env.PORT || 3000;
http
  .createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    res.end('ok');
  })
  .listen(port, () => console.log(`HTTP health on :${port}`));

bot.launch();
console.log('Bot started');

process.once('SIGINT', () => bot.stop('SIGINT'));
process.once('SIGTERM', () => bot.stop('SIGTERM'));
