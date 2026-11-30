// Telegram <-> Claude Code bridge (personal tool, runs on this machine only). The ONLY poller of the bot.
// - Reply to a message sent by tg-hook (away mode) -> delivered into that live terminal session.
// - Plain message while a live session is waiting -> delivered to the most recent waiting session.
// - Otherwise -> runs headless `claude -p --resume <bridge session>`.
// Only messages from TG_CHAT_ID in a private chat are accepted.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { DIR, PENDING, TOKEN, CHAT_ID, tg, send, keyboard, pendingPath, inboxPath, resolveClaude, killTree, setMode, currentMode, userEnv } from './common.mjs';

const STATE_FILE = path.join(DIR, 'state.json');
// Base folder for headless runs and for relative `/cd <dir>`.
const ROOT = userEnv('TG_BRIDGE_ROOT') || os.homedir();
const CLAUDE_BIN = resolveClaude();
const MODES = ['default', 'acceptEdits', 'plan', 'auto', 'dontAsk'];
const DEFAULT_MODE = userEnv('TG_BRIDGE_MODE') || 'default';

if (!TOKEN || !CHAT_ID) { console.error('Missing TG_BOT_TOKEN or TG_CHAT_ID'); process.exit(1); }

let state = { offset: 0, cwd: ROOT, sessionId: null, mode: DEFAULT_MODE };
try { state = { ...state, ...JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')) }; } catch {}
const save = () => fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2));
const safeSend = (t, extra) => send(t, extra).catch(e => console.error('send failed:', e.message));

let job = null; // headless run { child, startedAt }

function pendingList() {
  return fs.readdirSync(PENDING).filter(f => f.endsWith('.json')).map(f => {
    try { return { msgId: f.replace('.json', ''), ...JSON.parse(fs.readFileSync(path.join(PENDING, f), 'utf8')) }; }
    catch { return null; }
  }).filter(Boolean).sort((a, b) => b.created - a.created);
}

function deliver(msgId, payload) {
  fs.writeFileSync(inboxPath(msgId), JSON.stringify({ ...payload, at: Date.now() }));
}

// Button presses on messages sent by tg-hook.
async function handleCallback(cq) {
  const ack = text => tg('answerCallbackQuery', { callback_query_id: cq.id, text }).catch(() => {});
  if (String(cq.from?.id) !== String(CHAT_ID) || String(cq.message?.chat?.id) !== String(CHAT_ID)) return ack('Không có quyền.');
  const [kind, msgId, idx] = String(cq.data || '').split('|');
  const pf = pendingPath(msgId);
  if (!fs.existsSync(pf)) {
    tg('editMessageReplyMarkup', { chat_id: CHAT_ID, message_id: Number(msgId), reply_markup: { inline_keyboard: [] } }).catch(() => {});
    return ack('Câu hỏi này không còn chờ.');
  }
  const meta = JSON.parse(fs.readFileSync(pf, 'utf8'));
  const i = Number(idx);
  if (kind === 'p') { deliver(msgId, { pick: i }); return ack(`Đã chọn: ${meta.options?.[i] ?? i}`); }
  if (kind === 'x') { deliver(msgId, { cancel: true }); return ack('Đã huỷ.'); }
  if (kind === 't') {
    const sel = new Set(meta.sel || []);
    sel.has(i) ? sel.delete(i) : sel.add(i);
    meta.sel = [...sel].sort((a, b) => a - b);
    fs.writeFileSync(pf, JSON.stringify(meta));
    await tg('editMessageReplyMarkup', { chat_id: CHAT_ID, message_id: Number(msgId),
      reply_markup: keyboard(msgId, meta.options || [], { multi: true, sel: meta.sel, cancel: meta.cancel }) }).catch(() => {});
    return ack();
  }
  if (kind === 'd') {
    if (!meta.sel?.length) return ack('Chưa chọn mục nào.');
    deliver(msgId, { picks: meta.sel }); return ack('Đã gửi.');
  }
  return ack();
}

function statusText() {
  const pend = pendingList();
  return [
    `Chế độ: ${{ away: 'AWAY (terminal chờ, trả lời mọi thứ trên Telegram)', hybrid: 'HYBRID (terminal vẫn dùng được, reply để đánh thức phiên)', off: 'tắt' }[currentMode()]}`,
    `Phiên terminal đang chờ: ${pend.length ? pend.map(p => `${p.proj}${p.title ? ` – ${p.title}` : ''} (${p.kind})`).join('; ') : 'không có'}`,
    '',
    `Headless – thư mục: ${state.cwd}`,
    `Headless – phiên: ${state.sessionId || '(mới)'} | mode: ${state.mode}`,
    `Headless – đang chạy: ${job ? `có, ${Math.round((Date.now() - job.startedAt) / 1000)}s` : 'không'}`,
  ].join('\n');
}

const HELP = [
  'Phiên terminal đang mở:',
  '/away  vắng hẳn: trả lời xong, câu hỏi, duyệt quyền, kế hoạch đều trả lời ở đây (terminal chờ)',
  '/hybrid  vừa ở máy vừa theo dõi: terminal dùng bình thường, reply ở đây để đánh thức phiên',
  '/back  tắt cả hai',
  'Reply một tin của phiên = gửi tiếp vào đúng phiên đó. Duyệt quyền: reply "ok" hoặc "no <lý do>".',
  'Tin thường (không reply) khi có phiên đang chờ = gửi vào phiên chờ gần nhất.',
  '',
  'Headless (không có phiên nào đang chờ):',
  'Tin thường = prompt chạy bằng claude -p.',
  '/status  /new  /cd <thư mục>  /resume <session-id>',
  `/mode <${MODES.join('|')}>  /stop`,
].join('\n');

function runClaude(prompt) {
  const args = ['-p', '--output-format', 'json', '--permission-mode', state.mode];
  if (state.sessionId) args.push('--resume', state.sessionId);
  const child = spawn(CLAUDE_BIN, args, {
    cwd: state.cwd, windowsHide: true, detached: process.platform !== 'win32',
    env: { ...process.env, TG_BRIDGE_CHILD: '1' },
  });
  job = { child, startedAt: Date.now() };
  let out = '', err = '';
  child.stdout.on('data', d => { out += d; });
  child.stderr.on('data', d => { err += d; });
  child.stdin.end(prompt, 'utf8');
  child.on('close', async code => {
    const secs = Math.round((Date.now() - job.startedAt) / 1000);
    job = null;
    let r; try { r = JSON.parse(out); } catch {}
    if (r) {
      if (r.session_id) { state.sessionId = r.session_id; save(); }
      const head = `${r.is_error ? '⚠️ Lỗi' : '✅ Xong'} (${secs}s${r.total_cost_usd != null ? `, $${r.total_cost_usd.toFixed(2)}` : ''})`;
      await safeSend(`${head}\n\n${r.result ?? r.subtype ?? ''}`);
    } else {
      await safeSend(`⚠️ claude thoát mã ${code} sau ${secs}s\n${(err || out).slice(-1500)}`);
    }
  });
  child.on('error', async e => { job = null; await safeSend(`⚠️ Không chạy được claude: ${e.message}`); });
}

async function handle(msg) {
  if (String(msg.chat?.id) !== String(CHAT_ID) || msg.chat?.type !== 'private') return; // ignore everyone else
  const text = (msg.text || '').trim();
  if (!text) return;

  // 1. Reply to a message from a waiting terminal session.
  const replyTo = msg.reply_to_message?.message_id;
  if (replyTo) {
    if (fs.existsSync(pendingPath(replyTo))) { deliver(replyTo, { text }); return; }
    if (!text.startsWith('/')) return safeSend('Phiên đó không còn chờ (đã hết giờ, bạn đã /back, hoặc đã trả lời ở terminal). Tin này không được gửi đi.');
  }

  const [cmd, ...rest] = text.split(/\s+/);
  const arg = rest.join(' ');
  switch (cmd.toLowerCase()) {
    case '/start': case '/help': return safeSend(HELP);
    case '/status': return safeSend(statusText());
    case '/away': setMode('away'); return safeSend('🚶 AWAY: phiên trả lời xong, câu hỏi, duyệt quyền, kế hoạch đều gửi lên đây và terminal chờ bạn trả lời.');
    case '/hybrid': setMode('hybrid'); return safeSend('🔀 HYBRID: terminal vẫn dùng bình thường. Phiên trả lời xong sẽ gửi lên đây, reply để đánh thức phiên. Duyệt quyền và câu hỏi trả lời ở terminal (ở đây chỉ báo).');
    case '/back': setMode('off'); return safeSend('🏠 Đã tắt. Các phiên đang chờ được trả về terminal.');
    case '/new': state.sessionId = null; save(); return safeSend('Headless: đã chuyển sang phiên mới.');
    case '/stop':
      if (!job) return safeSend('Không có lệnh headless nào đang chạy.');
      killTree(job.child);
      return safeSend('Đã dừng.');
    case '/mode':
      if (!MODES.includes(arg)) return safeSend(`Mode hợp lệ: ${MODES.join(', ')}`);
      state.mode = arg; save(); return safeSend(`Headless permission mode: ${arg}`);
    case '/resume':
      if (!/^[0-9a-f-]{36}$/i.test(arg)) return safeSend('Cần session id dạng UUID.');
      state.sessionId = arg; save(); return safeSend(`Headless sẽ tiếp tục phiên ${arg}`);
    case '/cd': {
      if (!arg) return safeSend(`Thư mục headless: ${state.cwd}`);
      const p = path.isAbsolute(arg) ? arg : path.join(ROOT, arg);
      if (!fs.existsSync(p) || !fs.statSync(p).isDirectory()) return safeSend(`Không thấy thư mục: ${p}`);
      state.cwd = p; state.sessionId = null; save();
      return safeSend(`Thư mục headless: ${p}\n(phiên mới)`);
    }
  }

  // 2. Plain message while a terminal session is waiting -> most recent waiting session.
  const waiting = pendingList();
  if (waiting.length) {
    const p = waiting[0];
    deliver(p.msgId, { text });
    return;
  }

  // 3. Headless.
  if (job) return safeSend('Đang chạy lệnh headless trước. Đợi xong hoặc gửi /stop.');
  await safeSend(`⏳ Headless: đang chạy trong ${path.basename(state.cwd)} (${state.mode})...`);
  runClaude(text);
}

async function main() {
  console.log(`tg-bridge started. claude=${CLAUDE_BIN} cwd=${state.cwd} mode=${state.mode} data=${DIR}`);
  if (!state.offset) { // first run: drop backlog so old messages are not executed as prompts
    try {
      const old = await tg('getUpdates', { offset: -1, timeout: 0 });
      if (old.length) { state.offset = old[old.length - 1].update_id + 1; save(); }
    } catch (e) { console.error('skip backlog:', e.message); }
  }
  await tg('setMyCommands', { commands: [ // shows the "/" menu in the Telegram app
    { command: 'hybrid', description: 'Vừa ở máy vừa theo dõi: reply để đánh thức phiên' },
    { command: 'away', description: 'Vắng hẳn: trả lời mọi thứ ở đây, terminal chờ' },
    { command: 'back', description: 'Tắt away/hybrid' },
    { command: 'status', description: 'Chế độ, phiên đang chờ, headless' },
    { command: 'help', description: 'Danh sách lệnh' },
    { command: 'new', description: 'Headless: phiên mới' },
    { command: 'cd', description: 'Headless: đổi thư mục' },
    { command: 'mode', description: 'Headless: permission mode' },
    { command: 'stop', description: 'Headless: dừng lệnh đang chạy' },
  ] }).catch(e => console.error('setMyCommands:', e.message));
  await safeSend(`🟢 Bridge đã chạy.\n${statusText()}\n\nGửi /help để xem lệnh.`);
  for (;;) {
    try {
      const updates = await tg('getUpdates', { offset: state.offset, timeout: 50, allowed_updates: ['message', 'callback_query'] }, 60000);
      for (const u of updates) {
        state.offset = u.update_id + 1; save();
        if (u.message) await handle(u.message).catch(e => console.error('handle:', e));
        if (u.callback_query) await handleCallback(u.callback_query).catch(e => console.error('callback:', e));
      }
    } catch (e) {
      console.error('poll:', e.message);
      await new Promise(r => setTimeout(r, 5000));
    }
  }
}
main();
