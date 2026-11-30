// Claude Code Notification hook -> Telegram (one-way). Adds session name, last prompt, last Claude reply
// and, for permission prompts, the pending tool call. Silent in away mode (tg-hook.mjs handles that).
import fs from 'node:fs';
import path from 'node:path';
import { TOKEN, CHAT_ID, isAway, isHybrid, send, cut, transcriptTail } from './common.mjs';

let input; try { input = JSON.parse(fs.readFileSync(0, 'utf8')); } catch { process.exit(0); }
if (!TOKEN || !CHAT_ID || process.env.TG_BRIDGE_CHILD || isAway()) process.exit(0);
// Hybrid: the async Stop hook already sent Claude's reply; keep only prompts that need you at the terminal.
if (isHybrid() && input.notification_type === 'idle_prompt') process.exit(0);

let custom = null, ai = null, prompt = null, reply = null, tool = null;
if (input.transcript_path) {
  for (const l of transcriptTail(input.transcript_path)) {
    if (!l.startsWith('{')) continue;
    if (!custom && l.includes('"type":"custom-title"')) { try { custom = JSON.parse(l).customTitle; } catch {} continue; }
    if (!ai && l.includes('"type":"ai-title"')) { try { ai = JSON.parse(l).aiTitle; } catch {} continue; }
    if (!prompt && l.includes('"type":"last-prompt"')) { try { prompt = JSON.parse(l).lastPrompt; } catch {} continue; }
    if (!reply && l.includes('"role":"assistant"') && !l.includes('"isSidechain":true') && !l.startsWith('{"type":"api-request')) {
      try {
        const o = JSON.parse(l);
        if (o.type !== 'assistant') continue;
        for (const c of [].concat(o.message?.content || [])) {
          if (!reply && c.type === 'text' && c.text?.trim()) reply = c.text;
          if (!tool && !reply && c.type === 'tool_use') {
            const ti = c.input || {};
            tool = `${c.name}: ${ti.command || ti.file_path || ti.description || ''}`;
          }
        }
      } catch {}
    }
    if ((custom || ai) && prompt && reply) break;
  }
}

const title = custom || ai;
const proj = input.cwd ? path.basename(input.cwd) : '?';
const parts = [`[Claude] ${proj} (${input.notification_type})`];
if (title) parts.push(`Phiên: ${cut(title, 120)}`);
parts.push(input.message || '');
if (input.notification_type === 'permission_prompt' && tool) parts.push('', `Chờ duyệt: ${cut(tool, 400)}`);
if (prompt) parts.push('', `Bạn hỏi: ${cut(prompt, 400)}`);
if (reply) parts.push('', `Claude: ${cut(reply, 2500)}`);

try { await send(cut(parts.join('\n'), 3900)); } catch (e) { if (process.env.TG_NOTIFY_DEBUG) console.error(e); }
process.exit(0);
