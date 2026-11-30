// Claude Code hook (Stop, PermissionRequest, Elicitation). Only active in away mode (/away) and never in bridge-run sessions.
// - Stop: sends Claude's reply; a Telegram reply is fed back into the live session (decision: block).
// - PermissionRequest: AskUserQuestion -> buttons per question; ExitPlanMode -> approve/feedback;
//   other tools -> allow/deny. Timeout -> no output, the terminal dialog takes over.
// - Elicitation (MCP form): one message per field (buttons for enum/boolean, reply text otherwise).
import fs from 'node:fs';
import path from 'node:path';
// - Hybrid mode (/hybrid), run with --async as an asyncRewake Stop hook: the terminal stays free; a Telegram reply
//   wakes Claude (exit 2 + stderr). Typing a prompt in the terminal (UserPromptSubmit) cancels the wait.
import { TOKEN, CHAT_ID, DIR, isAway, isHybrid, markTyped, lastTyped, send, tg, cut, sessionTitle, keyboard, pendingPath, inboxPath } from './common.mjs';

const STOP_WAIT_MIN = Number(process.env.TG_STOP_WAIT_MIN || 30);
const ASK_WAIT_MIN = Number(process.env.TG_PERM_WAIT_MIN || 10);
const HYBRID_WAIT_MIN = Number(process.env.TG_HYBRID_WAIT_MIN || 120);
const ASYNC = process.argv.includes('--async');

const raw = fs.readFileSync(0, 'utf8');
let input; try { input = JSON.parse(raw); } catch { process.exit(0); }
if (process.env.TG_BRIDGE_CHILD || !TOKEN || !CHAT_ID) process.exit(0);
if (input.hook_event_name === 'UserPromptSubmit') { if (isHybrid()) markTyped(input.session_id); process.exit(0); }
if (ASYNC ? (input.hook_event_name !== 'Stop' || !isHybrid()) : !isAway()) process.exit(0);

const proj = input.cwd ? path.basename(input.cwd) : '?';
const title = input.transcript_path ? sessionTitle(input.transcript_path) : null;
const header = `[${proj}]${title ? ` ${cut(title, 100)}` : ''}`;
const out = obj => process.stdout.write(JSON.stringify(obj));
const done = (id, text) => Promise.all([
  tg('editMessageReplyMarkup', { chat_id: CHAT_ID, message_id: id, reply_markup: { inline_keyboard: [] } }).catch(() => {}),
  send(text, { reply_to_message_id: id }).catch(() => {}),
]);

// Sends a message (optionally with buttons) and waits for the bridge to drop an answer into the inbox.
// Returns { text } | { pick } | { picks } | { cancel } | null (timeout / user came back).
async function ask(text, minutes, { options = null, multi = false, cancel = null } = {}) {
  const id = await send(text);
  const meta = { session: input.session_id, kind: input.hook_event_name, proj, title, created: Date.now() };
  if (options) Object.assign(meta, { options, multi, sel: [], cancel });
  fs.writeFileSync(pendingPath(id), JSON.stringify(meta));
  if (options || cancel) {
    await tg('editMessageReplyMarkup', { chat_id: CHAT_ID, message_id: id, reply_markup: keyboard(id, options || [], { multi, cancel }) }).catch(() => {});
  }
  const deadline = Date.now() + minutes * 60000;
  try {
    while (Date.now() < deadline) {
      if (fs.existsSync(inboxPath(id))) {
        const ans = JSON.parse(fs.readFileSync(inboxPath(id), 'utf8'));
        fs.rmSync(inboxPath(id), { force: true });
        return { id, ...ans };
      }
      if (!isAway()) break;
      await new Promise(r => setTimeout(r, 1000));
    }
    await tg('editMessageReplyMarkup', { chat_id: CHAT_ID, message_id: id, reply_markup: { inline_keyboard: [] } }).catch(() => {});
    return null;
  } finally {
    fs.rmSync(pendingPath(id), { force: true });
  }
}

function describeTool(name, ti = {}) {
  const d = ti.command || ti.file_path || ti.url || ti.pattern || ti.description || JSON.stringify(ti);
  return `${name}: ${cut(d, 800)}`;
}

async function onStop() {
  const a = await ask(`${header}\n\nClaude: ${cut(input.last_assistant_message || '(không có nội dung)', 3300)}\n\n↩️ Reply tin này để tiếp tục phiên (chờ ${STOP_WAIT_MIN} phút).`, STOP_WAIT_MIN);
  if (a?.text) {
    await done(a.id, '▶️ Đã chuyển vào phiên.');
    out({ decision: 'block', reason: `Tin nhắn mới từ người dùng (gửi qua Telegram): ${a.text}` });
  }
}

// Hybrid: runs in the background (asyncRewake). Exit code 2 with the reply on stderr wakes Claude in the same session.
async function onStopHybrid() {
  const started = Date.now();
  const latestFile = path.join(DIR, `latest-${String(input.session_id).replace(/[^\w-]/g, '_')}`);
  const id = await send(`${header}\n\nClaude: ${cut(input.last_assistant_message || '(không có nội dung)', 3300)}\n\n↩️ Reply để tiếp tục phiên. Terminal vẫn dùng được, gõ ở terminal thì tin này tự huỷ.`);
  fs.writeFileSync(latestFile, String(id)); // a newer turn of the same session supersedes this one
  fs.writeFileSync(pendingPath(id), JSON.stringify({ session: input.session_id, kind: 'Stop-hybrid', proj, title, created: started }));
  const deadline = started + HYBRID_WAIT_MIN * 60000;
  try {
    while (Date.now() < deadline) {
      if (fs.existsSync(inboxPath(id))) {
        const { text } = JSON.parse(fs.readFileSync(inboxPath(id), 'utf8'));
        fs.rmSync(inboxPath(id), { force: true });
        if (!text) continue;
        await send('▶️ Đã đánh thức phiên.', { reply_to_message_id: id }).catch(() => {});
        process.stderr.write(`Tin nhắn mới từ người dùng gửi qua Telegram, xử lý như một prompt của người dùng: ${text}`);
        process.exitCode = 2;
        return;
      }
      if (!isHybrid() || lastTyped(input.session_id) > started) return;
      try { if (fs.readFileSync(latestFile, 'utf8') !== String(id)) return; } catch {}
      await new Promise(r => setTimeout(r, 1500));
    }
  } finally {
    fs.rmSync(pendingPath(id), { force: true });
  }
}

async function onAskUserQuestion(ti) {
  const answers = {};
  const qs = ti.questions || [];
  for (let n = 0; n < qs.length; n++) {
    const q = qs[n];
    const labels = (q.options || []).map(o => o.label);
    const body = [
      `${header}`, '',
      `❓ ${qs.length > 1 ? `(${n + 1}/${qs.length}) ` : ''}${q.header ? `[${q.header}] ` : ''}${q.question}`,
      ...(q.options || []).map((o, i) => `${i + 1}. ${o.label}${o.description ? ` — ${cut(o.description, 200)}` : ''}`),
      '', q.multiSelect ? 'Bấm để chọn nhiều, rồi bấm "Xong". ' : 'Bấm một lựa chọn. ',
      '↩️ Hoặc reply bằng chữ để trả lời khác.',
    ].join('\n');
    const a = await ask(body, ASK_WAIT_MIN, { options: labels, multi: !!q.multiSelect, cancel: '✖️ Huỷ câu hỏi' });
    if (!a) return; // timeout: terminal dialog takes over
    if (a.cancel) {
      await done(a.id, '✖️ Đã huỷ.');
      return out({ hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: { behavior: 'deny', message: 'Người dùng huỷ câu hỏi qua Telegram.' } } });
    }
    let value;
    if (a.text) value = a.text;
    else if (a.picks) value = a.picks.map(i => labels[i]).join(', ');
    else value = labels[a.pick];
    answers[q.question] = value;
    await done(a.id, `☑️ ${value}`);
  }
  out({ hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: { behavior: 'allow', updatedInput: { ...ti, answers } } } });
}

async function onExitPlanMode(ti) {
  const plan = ti.plan || JSON.stringify(ti);
  const a = await ask(`${header}\n\n📋 Kế hoạch chờ duyệt:\n\n${cut(plan, 3200)}\n\n↩️ Reply bằng chữ để góp ý, Claude sẽ sửa kế hoạch.`, ASK_WAIT_MIN,
    { options: ['✅ Duyệt, bắt đầu làm', '⛔ Chưa, giữ ở plan mode'] });
  if (!a) return;
  if (a.pick === 0) {
    await done(a.id, '✅ Đã duyệt kế hoạch.');
    return out({ hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: { behavior: 'allow', updatedInput: ti } } });
  }
  const msg = a.text ? `Người dùng chưa duyệt kế hoạch, góp ý qua Telegram: ${a.text}` : 'Người dùng chưa duyệt kế hoạch (qua Telegram). Giữ plan mode và hỏi thêm.';
  await done(a.id, '⛔ Đã gửi lại cho Claude.');
  out({ hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: { behavior: 'deny', message: msg } } });
}

async function onToolPermission() {
  const a = await ask(`${header}\n\n🔐 Chờ duyệt: ${describeTool(input.tool_name, input.tool_input)}\n\n↩️ Reply bằng chữ = từ chối kèm lý do/hướng dẫn.`, ASK_WAIT_MIN,
    { options: ['✅ Cho phép', '⛔ Từ chối'] });
  if (!a) return;
  const t = (a.text || '').trim();
  const ok = a.pick === 0 || /^(ok|y|yes|có|co|duyệt|duyet|allow)$/i.test(t);
  const decision = ok ? { behavior: 'allow' }
    : { behavior: 'deny', message: `Người dùng từ chối qua Telegram${t ? `: ${t}` : '.'}` };
  await done(a.id, ok ? '✅ Đã cho phép.' : '⛔ Đã từ chối.');
  out({ hookSpecificOutput: { hookEventName: 'PermissionRequest', decision } });
}

async function onElicitation() {
  if (input.mode === 'url') { // must be completed on the machine; just notify
    await send(`${header}\n\n🔗 MCP ${input.mcp_server_name} cần mở link trên máy:\n${input.message || ''}\n${input.url || ''}`).catch(() => {});
    return;
  }
  const props = input.requested_schema?.properties || {};
  const required = input.requested_schema?.required || [];
  const content = {};
  for (const [key, s] of Object.entries(props)) {
    const name = s.title || key;
    const intro = `${header}\n\n📝 MCP ${input.mcp_server_name}: ${cut(input.message || '', 600)}\n\nTrường: ${name}${required.includes(key) ? ' (bắt buộc)' : ''}${s.description ? `\n${cut(s.description, 300)}` : ''}`;
    let options = null, values = null;
    if (Array.isArray(s.enum)) { values = s.enum; options = s.enumNames || s.enum.map(String); }
    else if (Array.isArray(s.oneOf)) { values = s.oneOf.map(o => o.const); options = s.oneOf.map(o => o.title || String(o.const)); }
    else if (s.type === 'boolean') { values = [true, false]; options = ['Có', 'Không']; }
    const a = await ask(`${intro}\n\n${options ? 'Bấm một lựa chọn.' : '↩️ Reply bằng chữ để nhập giá trị.'}`, ASK_WAIT_MIN,
      { options, cancel: '✖️ Từ chối form' });
    if (!a) return;
    if (a.cancel) { await done(a.id, '✖️ Đã từ chối form.'); return out({ hookSpecificOutput: { hookEventName: 'Elicitation', action: 'decline' } }); }
    let v = a.pick != null && values ? values[a.pick] : a.text;
    if (a.text && (s.type === 'number' || s.type === 'integer')) v = Number(a.text);
    if (a.text && s.type === 'boolean') v = /^(có|co|yes|y|true|1)$/i.test(a.text.trim());
    content[key] = v;
    await done(a.id, `☑️ ${name} = ${String(v)}`);
  }
  out({ hookSpecificOutput: { hookEventName: 'Elicitation', action: 'accept', content } });
}

try {
  const ev = input.hook_event_name;
  if (ev === 'Stop') await (ASYNC ? onStopHybrid() : onStop());
  else if (ev === 'PermissionRequest') {
    if (input.tool_name === 'AskUserQuestion') await onAskUserQuestion(input.tool_input || {});
    else if (input.tool_name === 'ExitPlanMode') await onExitPlanMode(input.tool_input || {});
    else await onToolPermission();
  } else if (ev === 'Elicitation') await onElicitation();
} catch (e) {
  if (process.env.TG_NOTIFY_DEBUG) console.error(e);
}
process.exit(process.exitCode || 0);
