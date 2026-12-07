// Official Telegram Bot API Media & Text Sender (100% Safe, Instant Personal DM Notifications)

async function callTelegramApi(botToken, method, body, isFormData = false) {
  const token = (botToken || '').trim();
  if (!token) {
    throw new Error('Telegram Bot Token is not configured on the server.');
  }

  let lastNetworkErr = null;
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
        method: 'POST',
        signal: AbortSignal.timeout(25000),
        ...(isFormData ? { body } : {
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body)
        })
      });

      const data = await res.json().catch(() => ({ ok: false, description: 'Invalid Telegram API response' }));
      if (!data.ok) {
        throw new Error(data.description || `Telegram API error (${method})`);
      }
      return data.result;
    } catch (err) {
      lastNetworkErr = err;
      const isTransient = err.name === 'TimeoutError' || /fetch failed|ECONNRESET|ETIMEDOUT|UND_ERR/i.test(err.message || '');
      if (attempt === 1 && isTransient) {
        await new Promise((r) => setTimeout(r, 1200));
        continue;
      }
      throw err;
    }
  }
  throw lastNetworkErr || new Error('Telegram API failed');
}

async function getBotInfo(botToken) {
  const token = (botToken || '').trim();
  if (!token) return null;
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/getMe`);
    const data = await res.json();
    if (data && data.ok && data.result) {
      return {
        id: data.result.id,
        firstName: data.result.first_name,
        username: data.result.username
      };
    }
  } catch {}
  return null;
}

async function updateBotDisplayName(botToken, name) {
  const cleanName = String(name || '').trim().slice(0, 64);
  if (!cleanName) return false;
  return callTelegramApi(botToken, 'setMyName', { name: cleanName });
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

async function sendTelegramPersonalMessage({
  botToken,
  chatId,
  text,
  mediaBase64,
  mediaMime,
  mediaName,
  senderName
}) {
  const targetChatId = String(chatId || '').trim();
  if (!targetChatId) {
    throw new Error('Telegram Chat ID is required.');
  }

  const cleanText = String(text || '').trim();
  const cleanSender = String(senderName || '').trim();
  const formattedCaption = cleanSender
    ? (cleanText ? `<b>${escapeHtml(cleanSender)}</b>\n${escapeHtml(cleanText)}` : `<b>${escapeHtml(cleanSender)}</b>`)
    : escapeHtml(cleanText);

  if (mediaBase64 && typeof mediaBase64 === 'string') {
    const base64Clean = mediaBase64.includes(',') ? mediaBase64.split(',')[1] : mediaBase64;
    const buffer = Buffer.from(base64Clean, 'base64');
    const mime = (mediaMime || 'image/jpeg').toLowerCase();
    const ext = mime.split('/')[1]?.split(';')[0] || 'jpg';
    const fileName = mediaName || `media.${ext}`;

    const form = new FormData();
    form.append('chat_id', targetChatId);
    if (formattedCaption) {
      form.append('caption', formattedCaption.slice(0, 1024));
      form.append('parse_mode', 'HTML');
    }

    const blob = new Blob([buffer], { type: mime });

    if (mime.startsWith('video/')) {
      form.append('video', blob, fileName);
      return callTelegramApi(botToken, 'sendVideo', form, true);
    }
    if (mime.startsWith('image/')) {
      form.append('photo', blob, fileName);
      return callTelegramApi(botToken, 'sendPhoto', form, true);
    }

    form.append('document', blob, fileName);
    return callTelegramApi(botToken, 'sendDocument', form, true);
  }

  if (!formattedCaption) {
    throw new Error('Nothing to send (no image or text).');
  }

  return callTelegramApi(botToken, 'sendMessage', {
    chat_id: targetChatId,
    text: formattedCaption.slice(0, 4096),
    parse_mode: 'HTML'
  });
}

module.exports = {
  getBotInfo,
  updateBotDisplayName,
  sendTelegramPersonalMessage
};
