// Setup helper used by the installers. Token comes from env TG_SETUP_TOKEN (never argv, so it stays out of `ps`).
//   node tg-setup.mjs getme               -> prints the bot username, exit 1 if the token is invalid
//   node tg-setup.mjs detect-chat <secs>  -> waits for a private message to the bot, prints "<chat_id>\t<name>"
//   node tg-setup.mjs test <chat_id>      -> sends a test message, exit 1 on failure (prints the reason)
const token = (process.env.TG_SETUP_TOKEN || '').trim();
const [cmd, arg] = process.argv.slice(2);

async function call(method, body = {}, timeoutMs = 15000) {
  const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });
  return res.json();
}

try {
  if (!/^\d+:[A-Za-z0-9_-]{30,}$/.test(token)) { console.error('Token sai định dạng (dạng đúng: 123456789:AA...)'); process.exit(1); }

  if (cmd === 'getme') {
    const r = await call('getMe');
    if (!r.ok) { console.error(r.description || 'Token không hợp lệ'); process.exit(1); }
    console.log(r.result.username);
  } else if (cmd === 'detect-chat') {
    const deadline = Date.now() + Number(arg || 120) * 1000;
    let offset = 0;
    const first = await call('getUpdates', { offset: -1, timeout: 0 }); // skip old messages
    if (first.ok && first.result.length) offset = first.result[first.result.length - 1].update_id + 1;
    else if (!first.ok) { console.error(first.description); process.exit(1); }
    while (Date.now() < deadline) {
      const wait = Math.max(1, Math.min(25, Math.floor((deadline - Date.now()) / 1000)));
      const r = await call('getUpdates', { offset, timeout: wait, allowed_updates: ['message'] }, (wait + 10) * 1000);
      if (!r.ok) { console.error(r.description); process.exit(1); }
      for (const u of r.result) {
        offset = u.update_id + 1;
        const c = u.message?.chat;
        if (c?.type === 'private') {
          await call('getUpdates', { offset, timeout: 0 }); // acknowledge
          console.log(`${c.id}\t${[c.first_name, c.last_name].filter(Boolean).join(' ') || c.username || ''}`);
          process.exit(0);
        }
      }
    }
    console.error('Hết thời gian chờ, chưa nhận được tin nhắn nào gửi cho bot.');
    process.exit(1);
  } else if (cmd === 'test') {
    const r = await call('sendMessage', { chat_id: arg, text: '✅ Đã kết nối Claude Code Telegram bridge.' });
    if (!r.ok) { console.error(r.description); process.exit(1); }
  } else {
    console.error('usage: getme | detect-chat <secs> | test <chat_id>');
    process.exit(2);
  }
} catch (e) {
  console.error(`Không gọi được Telegram: ${e.message}`);
  process.exit(1);
}
