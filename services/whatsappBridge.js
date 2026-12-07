// Persistent, Safe WhatsApp Web Bridge via @whiskeysockets/baileys
// Stores encrypted auth credentials & key state in MongoDB so you do NOT need repeated QR logins on Render restarts.

const crypto = require('crypto');
const pino = require('pino');
const QRCode = require('qrcode');

let baileysPromise = null;
function getBaileys() {
  if (!baileysPromise) {
    baileysPromise = import('@whiskeysockets/baileys');
  }
  return baileysPromise;
}

// Derive a consistent 32-byte AES-256-GCM key for encrypting WhatsApp session state at rest in MongoDB
function getEncryptionKey() {
  const secret = process.env.WA_SESSION_SECRET || process.env.VAPID_PRIVATE_KEY || 'shadow-whatsapp-bridge-enc-v1';
  return crypto.createHash('sha256').update(String(secret)).digest();
}

function encryptJson(plainStr) {
  const key = getEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([cipher.update(plainStr, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `enc1:${iv.toString('base64')}:${tag.toString('base64')}:${enc.toString('base64')}`;
}

function decryptJson(payload) {
  if (!payload || typeof payload !== 'string') return null;
  if (!payload.startsWith('enc1:')) return payload; // Plain fallback
  try {
    const [, ivB64, tagB64, dataB64] = payload.split(':');
    const key = getEncryptionKey();
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivB64, 'base64'));
    decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
    const dec = Buffer.concat([decipher.update(Buffer.from(dataB64, 'base64')), decipher.final()]);
    return dec.toString('utf8');
  } catch (e) {
    return null;
  }
}

/**
 * Custom Baileys auth state backed by MongoDB (survives ephemeral disks & container restarts)
 */
async function useMongoAuthState(WhatsAppAuthModel, sessionId = 'primary') {
  const { BufferJSON, initAuthCreds, proto } = await getBaileys();

  const readData = async (keyName) => {
    try {
      const doc = await WhatsAppAuthModel.findById(`${sessionId}:${keyName}`).lean();
      if (!doc || !doc.data) return null;
      const decrypted = decryptJson(doc.data);
      if (!decrypted) return null;
      return JSON.parse(decrypted, BufferJSON.reviver);
    } catch (e) {
      return null;
    }
  };

  const writeData = async (keyName, value) => {
    try {
      const serialized = JSON.stringify(value, BufferJSON.replacer);
      const encrypted = encryptJson(serialized);
      await WhatsAppAuthModel.updateOne(
        { _id: `${sessionId}:${keyName}` },
        { $set: { data: encrypted, sessionId, updatedAt: new Date() } },
        { upsert: true }
      );
    } catch (e) {
      console.warn(`[WhatsApp Auth Write Notice] (${keyName}):`, e.message);
    }
  };

  const removeData = async (keyName) => {
    try {
      await WhatsAppAuthModel.deleteOne({ _id: `${sessionId}:${keyName}` });
    } catch (e) {}
  };

  const creds = (await readData('creds')) || initAuthCreds();

  return {
    state: {
      creds,
      keys: {
        get: async (type, ids) => {
          const data = {};
          const keysToFetch = ids.map((id) => `${sessionId}:${type}-${id}`);
          try {
            const docs = await WhatsAppAuthModel.find({ _id: { $in: keysToFetch } }).lean();
            const docMap = new Map(docs.map((d) => [d._id, d.data]));
            for (const id of ids) {
              const raw = docMap.get(`${sessionId}:${type}-${id}`);
              if (!raw) continue;
              const dec = decryptJson(raw);
              if (!dec) continue;
              let value = JSON.parse(dec, BufferJSON.reviver);
              if (type === 'app-state-sync-key' && value) {
                value = proto.Message.AppStateSyncKeyData.fromObject(value);
              }
              data[id] = value;
            }
          } catch (e) {}
          return data;
        },
        set: async (data) => {
          const ops = [];
          for (const category of Object.keys(data)) {
            for (const id of Object.keys(data[category])) {
              const value = data[category][id];
              const fullId = `${sessionId}:${category}-${id}`;
              if (value) {
                const encrypted = encryptJson(JSON.stringify(value, BufferJSON.replacer));
                ops.push({
                  updateOne: {
                    filter: { _id: fullId },
                    update: { $set: { data: encrypted, sessionId, updatedAt: new Date() } },
                    upsert: true
                  }
                });
              } else {
                ops.push({ deleteOne: { filter: { _id: fullId } } });
              }
            }
          }
          if (ops.length > 0) {
            try {
              await WhatsAppAuthModel.bulkWrite(ops, { ordered: false });
            } catch (e) {
              console.warn('[WhatsApp Auth BulkWrite Notice]:', e.message);
            }
          }
        }
      }
    },
    saveCreds: () => writeData('creds', creds),
    clearSession: async () => {
      await WhatsAppAuthModel.deleteMany({ sessionId });
    }
  };
}

function normalizePhoneToJid(phone, ownJid) {
  if (!phone || !String(phone).trim()) {
    return ownJid;
  }
  const digits = String(phone).replace(/[^0-9]/g, '');
  if (!digits) return ownJid;
  // Auto-prepend India 91 if 10-digit mobile number provided
  const normalized = digits.length === 10 ? `91${digits}` : digits;
  return `${normalized}@s.whatsapp.net`;
}

function initWhatsAppBridge({ mongoose, WhatsAppAuth, io }) {
  let sock = null;
  let status = 'disconnected'; // 'disconnected' | 'connecting' | 'qr' | 'connected'
  let qrDataUrl = null;
  let qrString = null;
  let connectedPhone = null;
  let connectedName = null;
  let lastError = null;
  let isStarting = false;
  let reconnectTimer = null;
  let reconnectAttempts = 0;

  const emitStatus = () => {
    const payload = getStatus();
    if (io) {
      io.emit('whatsapp_status', payload);
    }
    return payload;
  };

  function getStatus() {
    return {
      status,
      qrDataUrl,
      connectedPhone,
      connectedName,
      lastError,
      isConnected: status === 'connected' && Boolean(sock)
    };
  }

  async function hasSavedSession() {
    if (mongoose.connection.readyState !== 1) return false;
    try {
      const credsDoc = await WhatsAppAuth.findById('primary:creds').lean();
      return Boolean(credsDoc && credsDoc.data);
    } catch {
      return false;
    }
  }

  async function connect({ forceNewQr = false } = {}) {
    if (isStarting) return getStatus();
    if (status === 'connected' && sock && !forceNewQr) return getStatus();

    if (mongoose.connection.readyState !== 1) {
      lastError = 'Database connecting — please wait a moment and try again.';
      return emitStatus();
    }

    isStarting = true;
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }

    try {
      status = 'connecting';
      lastError = null;
      emitStatus();

      const {
        default: makeWASocket,
        DisconnectReason,
        fetchLatestBaileysVersion,
        Browsers
      } = await getBaileys();

      if (forceNewQr) {
        try {
          if (sock) sock.end(undefined);
        } catch {}
        sock = null;
        await WhatsAppAuth.deleteMany({ sessionId: 'primary' });
      }

      const { state, saveCreds, clearSession } = await useMongoAuthState(WhatsAppAuth, 'primary');
      const { version } = await fetchLatestBaileysVersion().catch(() => ({ version: [2, 3000, 1023223821] }));

      sock = makeWASocket({
        version,
        auth: state,
        printQRInTerminal: false,
        logger: pino({ level: 'silent' }),
        browser: ['Shadow OS Cloud', 'Chrome', '1.0.0'],
        markOnlineOnConnect: false, // Safer: stays quiet and does not override phone's online status
        syncFullHistory: false,     // Faster & much lighter memory on Render
        connectTimeoutMs: 45000,
        keepAliveIntervalMs: 25000
      });

      sock.ev.on('creds.update', saveCreds);

      sock.ev.on('connection.update', async (update) => {
        const { connection, lastDisconnect, qr } = update;

        if (qr) {
          qrString = qr;
          try {
            qrDataUrl = await QRCode.toDataURL(qr, { width: 320, margin: 2 });
          } catch {
            qrDataUrl = null;
          }
          status = 'qr';
          lastError = null;
          emitStatus();
        }

        if (connection === 'open') {
          reconnectAttempts = 0;
          qrDataUrl = null;
          qrString = null;
          status = 'connected';
          lastError = null;
          const rawId = sock?.user?.id || '';
          connectedPhone = rawId.split(':')[0].split('@')[0] || '';
          connectedName = sock?.user?.name || 'Linked WhatsApp';
          console.log(`[WhatsApp Bridge] Connected cleanly as +${connectedPhone} (${connectedName})`);
          emitStatus();
        }

        if (connection === 'close') {
          const code = lastDisconnect?.error?.output?.statusCode;
          const isLoggedOut = code === DisconnectReason.loggedOut || code === 401;

          sock = null;
          qrDataUrl = null;

          if (isLoggedOut) {
            console.warn('[WhatsApp Bridge] Session logged out from phone. Clearing MongoDB auth...');
            status = 'disconnected';
            connectedPhone = null;
            connectedName = null;
            lastError = 'Logged out from WhatsApp Linked Devices. Scan QR once to re-link.';
            await clearSession();
            emitStatus();
          } else {
            // Transient disconnect or 515 restartRequired: KEEP saved MongoDB creds & auto-reconnect!
            status = 'connecting';
            reconnectAttempts += 1;
            const delayMs = code === DisconnectReason.restartRequired ? 1500 : Math.min(3000 * reconnectAttempts, 30000);
            console.log(`[WhatsApp Bridge] Connection closed (code ${code || 'unknown'}). Auto-reconnecting with saved session in ${delayMs}ms...`);
            emitStatus();

            if (!reconnectTimer) {
              reconnectTimer = setTimeout(() => {
                reconnectTimer = null;
                connect().catch((err) => console.warn('[WhatsApp Auto-Reconnect Notice]:', err.message));
              }, delayMs);
            }
          }
        }
      });
    } catch (err) {
      console.error('[WhatsApp Bridge Init Error]:', err.message);
      status = 'disconnected';
      lastError = err.message;
      emitStatus();
    } finally {
      isStarting = false;
    }

    return getStatus();
  }

  async function logout() {
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    try {
      if (sock) await sock.logout();
    } catch {}
    try {
      if (sock) sock.end(undefined);
    } catch {}
    sock = null;
    await WhatsAppAuth.deleteMany({ sessionId: 'primary' });
    status = 'disconnected';
    qrDataUrl = null;
    qrString = null;
    connectedPhone = null;
    connectedName = null;
    lastError = null;
    return emitStatus();
  }

  async function sendScheduledMessage({ targetPhone, text, mediaBase64, mediaMime, mediaName }) {
    if (status !== 'connected' || !sock || !sock.user) {
      throw new Error('WhatsApp is not linked yet. Please scan QR once in Keep Notes.');
    }

    const ownNumber = sock.user.id.split(':')[0].split('@')[0];
    const ownJid = `${ownNumber}@s.whatsapp.net`;
    const targetJid = normalizePhoneToJid(targetPhone, ownJid);
    const caption = (text || '').trim();

    if (mediaBase64 && typeof mediaBase64 === 'string') {
      const base64Clean = mediaBase64.includes(',') ? mediaBase64.split(',')[1] : mediaBase64;
      const buffer = Buffer.from(base64Clean, 'base64');
      const mime = (mediaMime || 'image/jpeg').toLowerCase();

      if (mime.startsWith('video/')) {
        await sock.sendMessage(targetJid, {
          video: buffer,
          caption: caption || undefined,
          mimetype: mime
        });
      } else if (mime.startsWith('image/')) {
        await sock.sendMessage(targetJid, {
          image: buffer,
          caption: caption || undefined,
          mimetype: mime
        });
      } else {
        await sock.sendMessage(targetJid, {
          document: buffer,
          mimetype: mime,
          fileName: mediaName || 'attachment',
          caption: caption || undefined
        });
      }
      return { deliveredTo: targetJid, type: mime.split('/')[0] };
    }

    if (!caption) {
      throw new Error('Nothing to send (no image or text).');
    }

    await sock.sendMessage(targetJid, { text: caption });
    return { deliveredTo: targetJid, type: 'text' };
  }

  // Auto-restore saved MongoDB WhatsApp session as soon as Mongoose connects (no QR rescan needed!)
  const tryAutoRestore = async () => {
    try {
      if (await hasSavedSession()) {
        console.log('[WhatsApp Bridge] Saved MongoDB session found — restoring connection automatically...');
        await connect();
      } else {
        console.log('[WhatsApp Bridge] No linked session yet. Waiting for first-time QR scan.');
      }
    } catch (e) {
      console.warn('[WhatsApp Auto-Restore Notice]:', e.message);
    }
  };

  if (mongoose.connection.readyState === 1) {
    tryAutoRestore();
  } else {
    mongoose.connection.once('connected', tryAutoRestore);
  }

  return {
    getStatus,
    connect,
    logout,
    sendScheduledMessage,
    isConnected: () => status === 'connected' && Boolean(sock)
  };
}

module.exports = { initWhatsAppBridge };
