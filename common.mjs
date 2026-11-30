// Shared helpers for the bridge and the Claude Code hooks.
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const IS_WIN = process.platform === 'win32';

// Runtime data (state, pending questions, inbox, away flag). Never committed.
export const DIR = process.env.TG_BRIDGE_HOME || path.join(os.homedir(), '.claude', 'tg-bridge');
export const PENDING = path.join(DIR, 'pending'); // <telegram message_id>.json written by hooks waiting for an answer
export const INBOX = path.join(DIR, 'inbox');     // <telegram message_id>.json written by the bridge with the answer
export const AWAY_FLAG = path.join(DIR, 'away.flag');     // away: hooks block and answer dialogs from Telegram
export const HYBRID_FLAG = path.join(DIR, 'hybrid.flag'); // hybrid: terminal stays free; Telegram replies wake Claude
export const TYPED = path.join(DIR, 'typed');             // <session_id>: last time the user typed a prompt in the terminal
for (const d of [PENDING, INBOX, TYPED]) fs.mkdirSync(d, { recursive: true });

// Reads an env var; on Windows also falls back to the user-level value (set with `setx`)
// so processes started before `setx` still see it.
export function userEnv(name) {
  if (process.env[name]) return process.env[name].trim();
  if (!IS_WIN) return '';
  try {
    const out = execSync(`reg query HKCU\\Environment /v ${name}`, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    const m = out.match(new RegExp(`${name}\\s+REG_\\w+\\s+(.+)`));
    return m ? m[1].trim() : '';
  } catch { return ''; }
}

export const TOKEN = userEnv('TG_BOT_TOKEN');
export const CHAT_ID = userEnv('TG_CHAT_ID');
export const MAX_MSG = 3900;

export async function tg(method, body, timeoutMs = 15000) {
  const res = await fetch(`https://api.telegram.org/bot${TOKEN}/${method}`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const j = await res.json();
  if (!j.ok) throw new Error(`${method}: ${j.description}`);
  return j.result;
}

// Sends text (split if long); returns the message_id of the LAST chunk (the one to reply to).
export async function send(text, extra = {}) {
  text = String(text || '(empty)');
  let last = null;
  for (let i = 0; i < text.length; i += MAX_MSG) {
    const r = await tg('sendMessage', { chat_id: CHAT_ID, text: text.slice(i, i + MAX_MSG), ...extra });
    last = r.message_id;
  }
  return last;
}

export const isAway = () => fs.existsSync(AWAY_FLAG);
export const isHybrid = () => fs.existsSync(HYBRID_FLAG);
export function setMode(mode) { // 'away' | 'hybrid' | 'off'
  fs.rmSync(AWAY_FLAG, { force: true });
  fs.rmSync(HYBRID_FLAG, { force: true });
  if (mode === 'away') fs.writeFileSync(AWAY_FLAG, String(Date.now()));
  if (mode === 'hybrid') fs.writeFileSync(HYBRID_FLAG, String(Date.now()));
}
export const currentMode = () => (isAway() ? 'away' : isHybrid() ? 'hybrid' : 'off');
const typedPath = session => path.join(TYPED, String(session).replace(/[^\w-]/g, '_'));
export function markTyped(session) { if (session) fs.writeFileSync(typedPath(session), String(Date.now())); }
export function lastTyped(session) { try { return Number(fs.readFileSync(typedPath(session), 'utf8')) || 0; } catch { return 0; } }

export function cut(s, n) {
  s = String(s || '').trim();
  return s.length > n ? s.slice(0, n) + ' ...' : s;
}

// Inline keyboard. callback_data: p|<msgId>|<i> pick, t|<msgId>|<i> toggle (multi), d|<msgId> done, x|<msgId> cancel.
export function keyboard(msgId, labels, { multi = false, sel = [], cancel = null } = {}) {
  const rows = labels.map((l, i) => [{
    text: (multi ? (sel.includes(i) ? '✅ ' : '⬜ ') : '') + cut(l, 60),
    callback_data: `${multi ? 't' : 'p'}|${msgId}|${i}`,
  }]);
  if (multi) rows.push([{ text: '✔️ Xong', callback_data: `d|${msgId}` }]);
  if (cancel) rows.push([{ text: cancel, callback_data: `x|${msgId}` }]);
  return { inline_keyboard: rows };
}

export const pendingPath = id => path.join(PENDING, `${id}.json`);
export const inboxPath = id => path.join(INBOX, `${id}.json`);

// Reads the last `bytes` of the session transcript as JSONL lines, newest first.
export function transcriptTail(transcriptPath, bytes = 3 * 1024 * 1024) {
  try {
    const fd = fs.openSync(transcriptPath, 'r');
    const size = fs.fstatSync(fd).size;
    const len = Math.min(size, bytes);
    const buf = Buffer.alloc(len);
    fs.readSync(fd, buf, 0, len, size - len);
    fs.closeSync(fd);
    const lines = buf.toString('utf8').split('\n');
    if (len < size) lines.shift(); // drop partial first line
    return lines.reverse();
  } catch { return []; }
}

// Session display name: /rename title if any, else the AI title.
export function sessionTitle(transcriptPath) {
  let ai = null;
  for (const l of transcriptTail(transcriptPath, 2 * 1024 * 1024)) {
    if (l.includes('"type":"custom-title"')) { try { return JSON.parse(l).customTitle; } catch {} }
    if (!ai && l.includes('"type":"ai-title"')) { try { ai = JSON.parse(l).aiTitle; } catch {} }
  }
  return ai;
}

// Locates the Claude Code executable: CLAUDE_BIN, else the native binary behind the npm shim, else `claude` on PATH.
export function resolveClaude() {
  if (process.env.CLAUDE_BIN) return process.env.CLAUDE_BIN;
  if (!IS_WIN) return 'claude';
  try {
    const hits = execSync('where claude', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).split(/\r?\n/).filter(Boolean);
    const exe = hits.find(h => h.toLowerCase().endsWith('.exe'));
    if (exe) return exe;
    for (const h of hits) {
      const native = path.join(path.dirname(h), 'node_modules', '@anthropic-ai', 'claude-code', 'bin', 'claude.exe');
      if (fs.existsSync(native)) return native;
    }
  } catch {}
  return 'claude.exe';
}

export function killTree(child) {
  if (IS_WIN) { try { execSync(`taskkill /pid ${child.pid} /T /F`, { stdio: 'ignore' }); } catch {} }
  else child.kill('SIGTERM');
}
