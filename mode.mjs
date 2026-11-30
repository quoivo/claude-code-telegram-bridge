// Switch the bridge mode from a terminal or a Claude Code slash command.
//   node mode.mjs hybrid | away | off | status
// Also tells Telegram, so the phone knows the mode changed.
import { setMode, currentMode, send, TOKEN, CHAT_ID } from './common.mjs';

const LABEL = {
  away: 'AWAY: mọi thứ trả lời trên Telegram, terminal chờ',
  hybrid: 'HYBRID: terminal dùng bình thường, reply trên Telegram để đánh thức phiên',
  off: 'TẮT: Telegram chỉ nhận thông báo',
};
const arg = (process.argv[2] || 'status').toLowerCase();
const mode = { back: 'off', on: 'away' }[arg] || arg;

if (mode !== 'status') {
  if (!LABEL[mode]) { console.error('Dùng: node mode.mjs hybrid | away | off | status'); process.exit(2); }
  setMode(mode);
  if (TOKEN && CHAT_ID) await send(`🖥️ Đổi chế độ từ terminal: ${LABEL[mode]}`).catch(() => {});
}
const now = currentMode();
console.log(`Telegram bridge: ${LABEL[now]}${TOKEN && CHAT_ID ? '' : ' (chưa cấu hình TG_BOT_TOKEN / TG_CHAT_ID)'}`);
