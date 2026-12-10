process.on('uncaughtException', (err) => {
  console.error('[Global Uncaught Exception]:', err.message);
});
process.on('unhandledRejection', (reason) => {
  console.error('[Global Unhandled Rejection]:', reason?.message || reason);
});

const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '.env') });
const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const cors = require('cors');
const mongoose = require('mongoose');

const app = express();
const server = http.createServer(app);

app.use(cors({ origin: "*", methods: ["GET", "POST", "DELETE"] }));
app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ limit: '50mb', extended: true }));

const io = new Server(server, {
  cors: { origin: "*", methods: ["GET", "POST", "DELETE"] },
  maxHttpBufferSize: 5e7,
  transports: ['websocket', 'polling']
});

const MONGO_URI = process.env.MONGO_URI || "mongodb+srv://Arthur:Darsh50060Secure@cluster0.o6vkjit.mongodb.net/spct_avengers?retryWrites=true&w=majority&appName=Cluster0";

mongoose.connect(MONGO_URI)
  .then(async () => {
    console.log("Connected to Shadow MongoDB.");
    try {
      await mongoose.connection.db.collection('users').dropIndex('phone_1');
    } catch (e) {}
  })
  .catch((err) => console.log("MongoDB connection fallback:", err.message));

const logSchema = new mongoose.Schema({
  commanderEmail: String,
  command: String,
  response: String,
  timestamp: { type: Date, default: Date.now }
});

const CommandLog = mongoose.model('CommandLog', logSchema);

const DEFAULT_REMINDERS = [
  { task: "Morning Review & Focus", time: "08:00", completed: false },
  { task: "Afternoon Work & Tasks", time: "13:00", completed: false },
  { task: "Evening Wrap Up & Notes", time: "20:30", completed: false }
];

const MASTER_EMAIL = 'sataparahetkumar@gmail.com';
const KNOWN_USER_ALIASES = [
  'sataparahetkumar@gmail.com',
  'sataparahetkumar786@gmail.com',
  'hetsatapara@gmail.com',
  'arthurs10pc@gmail.com',
  'iron123man0@gmail.com'
];

function canonicalEmail(email) {
  if (!email) return MASTER_EMAIL;
  const clean = String(email).trim().toLowerCase();
  if (
    clean === 'sataparahetkumar786@gmail.com' ||
    clean === 'hetsatapara@gmail.com' ||
    clean === 'arthurs10pc@gmail.com' ||
    clean === 'iron123man0@gmail.com' ||
    clean === 'anonymous' ||
    clean === 'guest' ||
    clean.includes('satapara') ||
    clean.includes('arthur') ||
    clean.includes('iron')
  ) {
    return MASTER_EMAIL;
  }
  return clean;
}

const userSchema = new mongoose.Schema({
  fullName: { type: String, default: '' },
  email: { type: String, required: true, unique: true },
  phone: { type: String, default: '' },
  avatar: { type: String, default: '' },
  role: { type: String, default: 'commander' },
  notificationAllowed: { type: Boolean, default: true },
  gpsAllowed: { type: Boolean, default: true },
  reminders: { type: Array, default: DEFAULT_REMINDERS },
  snoozeMinutes: { type: Number, default: 1 },
  expenses: { type: Array, default: [] },
  deletedExpenseIds: { type: Array, default: [] },
  notes: { type: Array, default: [] },
  monthlyBudget: { type: Number, default: 5000 },
  telegramChatId: { type: String, default: '' },
  telegramUsername: { type: String, default: '' },
  createdAt: { type: Date, default: Date.now },
  updatedAt: { type: Date, default: Date.now }
});

const User = mongoose.model('User', userSchema);

const emailLogSchema = new mongoose.Schema({
  dateKey: { type: String, required: true },
  slot: { type: String, required: true },
  recipientsCount: { type: Number, default: 0 },
  sentAt: { type: Date, default: Date.now }
});
emailLogSchema.index({ dateKey: 1, slot: 1 }, { unique: true });
const EmailDispatchLog = mongoose.models.EmailDispatchLog || mongoose.model('EmailDispatchLog', emailLogSchema);

// PWA Web Push Notification Subscription Schema
const pushSubscriptionSchema = new mongoose.Schema({
  userEmail: { type: String, default: 'anonymous' },
  endpoint: { type: String, required: true, unique: true },
  keys: {
    p256dh: { type: String, required: true },
    auth: { type: String, required: true }
  },
  deviceInfo: { type: String, default: 'Mobile/Desktop PWA' },
  createdAt: { type: Date, default: Date.now },
  updatedAt: { type: Date, default: Date.now }
});
const PushSubscription = mongoose.models.PushSubscription || mongoose.model('PushSubscription', pushSubscriptionSchema);
const memoryPushSubscriptions = [];

// User Telegram Personal Message Config (Custom Sender Name / Optional Custom Bot Token / Chat ID)
const telegramConfigSchema = new mongoose.Schema({
  userEmail: { type: String, required: true, unique: true },
  chatId: { type: String, default: '1418347247' },
  senderName: { type: String, default: '' },
  customBotToken: { type: String, default: '' },
  updatedAt: { type: Date, default: Date.now }
});
const TelegramConfig = mongoose.models.TelegramConfig || mongoose.model('TelegramConfig', telegramConfigSchema);

// Scheduled Photo / Video / Text -> Telegram Personal DM Delivery Queue (Atomic single-fire lock)
const telegramScheduleSchema = new mongoose.Schema({
  userEmail: { type: String, default: MASTER_EMAIL, index: true },
  type: { type: String, enum: ['camera', 'upload', 'text', 'checklist'], default: 'camera' },
  text: { type: String, default: '' },
  mediaBase64: { type: String, default: '' },
  mediaMime: { type: String, default: '' },
  mediaName: { type: String, default: '' },
  targetChatId: { type: String, default: '' },
  senderName: { type: String, default: '' },
  scheduleType: { type: String, enum: ['every_min', 'every_hour', 'every_day', 'manual'], required: true },
  sendMode: { type: String, enum: ['once', 'repeat'], default: 'once' },
  nextRunAt: { type: Date, required: true, index: true },
  status: { type: String, enum: ['pending', 'processing', 'sent', 'done', 'failed'], default: 'pending', index: true },
  lockedAt: { type: Date, default: null },
  sentCount: { type: Number, default: 0 },
  consecutiveErrors: { type: Number, default: 0 },
  telegramMessageIds: { type: [Number], default: [] },
  doneAt: { type: Date, default: null },
  lastSentAt: { type: Date, default: null },
  lastError: { type: String, default: '' },
  createdAt: { type: Date, default: Date.now }
});
const TelegramSchedule = mongoose.models.TelegramSchedule || mongoose.model('TelegramSchedule', telegramScheduleSchema);

const { getBotInfo, updateBotDisplayName, sendTelegramPersonalMessage } = require('./services/telegramSender');

// Initialize WebPush with persistent VAPID keys
const webpush = require('web-push');
const VAPID_PUBLIC_KEY = process.env.VAPID_PUBLIC_KEY || "BCZciGguygWCVwiqZmcDVMq1h6YpNV45cAo3EqO3Q0neCODS2x46Lecz1c-1Qkz4jo03drJgAYLV7P_Hf15nexM";
const VAPID_PRIVATE_KEY = process.env.VAPID_PRIVATE_KEY || "4Nyl-SGi4vtXoT6DkUzd3xzovhU52atIxKGc54q31p0";
const VAPID_EMAIL = process.env.VAPID_EMAIL || "mailto:arthurs10pc@gmail.com";

try {
  webpush.setVapidDetails(VAPID_EMAIL, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY);
  console.log("WebPush VAPID configured successfully.");
} catch (err) {
  console.error("WebPush VAPID config notice:", err.message);
}

// Function to deliver Web Push notification to user's registered devices (Mobile, Desktop PWA)
async function sendPushToUser(userEmail, notificationPayload) {
  const rawEmail = (userEmail || '').trim().toLowerCase();
  const cEmail = canonicalEmail(rawEmail);
  const targetEmails = cEmail === MASTER_EMAIL ? Array.from(new Set([rawEmail, MASTER_EMAIL, ...KNOWN_USER_ALIASES])) : [rawEmail];

  let subs = [];
  try {
    if (mongoose.connection.readyState === 1) {
      if (rawEmail && rawEmail !== 'anonymous') {
        subs = await PushSubscription.find({
          $or: [
            { userEmail: { $in: targetEmails } },
            ...targetEmails.map(em => ({ userEmail: { $regex: new RegExp(`^${em}$`, 'i') } })),
            { userEmail: 'anonymous' },
            { userEmail: { $exists: false } },
            { userEmail: null },
            { userEmail: '' }
          ]
        });
      } else {
        subs = await PushSubscription.find({});
      }
    } else {
      subs = memoryPushSubscriptions.filter(s => {
        if (!rawEmail || rawEmail === 'anonymous') return true;
        const subEm = (s.userEmail || '').toLowerCase();
        return targetEmails.includes(subEm) || subEm === 'anonymous';
      });
    }
  } catch (err) {
    console.error("Error finding push subscriptions:", err.message);
  }

  const payloadString = JSON.stringify({
    title: notificationPayload.title || '⏰ Shadow Dashboard Alert',
    body: notificationPayload.body || 'Scheduled update from Shadow.',
    icon: notificationPayload.icon || '/icon-192.png',
    badge: notificationPayload.badge || '/icon-192.png',
    vibrate: notificationPayload.vibrate || [300, 100, 300, 100, 300],
    tag: notificationPayload.tag || `shadow-alert-${Date.now()}`,
    renotify: true,
    requireInteraction: true,
    actions: [
      { action: 'open', title: 'Open & View' },
      { action: 'dismiss', title: 'Dismiss' }
    ],
    data: {
      url: notificationPayload.url || '/',
      timestamp: Date.now(),
      task: notificationPayload.task || '',
      time: notificationPayload.time || '',
      ...(notificationPayload.data || {})
    }
  });

  const pushOptions = {
    TTL: 3600, // 1 hour TTL
    urgency: 'high' // high priority for immediate background wakeup on Windows/Android
  };

  const results = [];
  for (const sub of subs) {
    const pushSub = {
      endpoint: sub.endpoint,
      keys: {
        p256dh: sub.keys?.p256dh,
        auth: sub.keys?.auth
      }
    };
    try {
      await webpush.sendNotification(pushSub, payloadString, pushOptions);
      results.push({ endpoint: sub.endpoint, status: 'sent' });
    } catch (err) {
      console.warn(`[WebPush] Dispatch note for ${sub.endpoint}:`, err.statusCode || err.message);
      if (err.statusCode === 410 || err.statusCode === 404 || err.statusCode === 403) {
        try {
          if (mongoose.connection.readyState === 1) {
            await PushSubscription.deleteOne({ endpoint: sub.endpoint });
          } else {
            const idx = memoryPushSubscriptions.findIndex(s => s.endpoint === sub.endpoint);
            if (idx !== -1) memoryPushSubscriptions.splice(idx, 1);
          }
        } catch (e) {}
      }
      results.push({ endpoint: sub.endpoint, status: 'failed', error: err.message });
    }
  }
  return results;
}

const memoryUsers = [];

app.get('/', (req, res) => {
  res.send("Shadow Backend Online.");
});

// PWA Web Push Notification Endpoints
app.get('/api/notifications/vapid-key', (req, res) => {
  return res.json({
    success: true,
    publicKey: VAPID_PUBLIC_KEY
  });
});

app.post('/api/notifications/subscribe', async (req, res) => {
  const { email, subscription, deviceInfo } = req.body;
  if (!subscription || !subscription.endpoint || !subscription.keys) {
    return res.status(400).json({ success: false, error: 'Valid subscription object is required' });
  }

  const cleanEmail = (email || 'anonymous').trim().toLowerCase();
  const subData = {
    userEmail: cleanEmail,
    endpoint: subscription.endpoint,
    keys: {
      p256dh: subscription.keys.p256dh,
      auth: subscription.keys.auth
    },
    deviceInfo: deviceInfo || 'PWA Client',
    updatedAt: new Date()
  };

  try {
    if (mongoose.connection.readyState === 1) {
      await PushSubscription.findOneAndUpdate(
        { endpoint: subscription.endpoint },
        { $set: subData },
        { upsert: true, new: true, setDefaultsOnInsert: true }
      );
    } else {
      const existingIdx = memoryPushSubscriptions.findIndex(s => s.endpoint === subscription.endpoint);
      if (existingIdx !== -1) memoryPushSubscriptions[existingIdx] = subData;
      else memoryPushSubscriptions.push(subData);
    }

    console.log(`[WebPush] Registered push subscription for ${cleanEmail} (${subData.deviceInfo})`);
    return res.json({ success: true, message: 'Push notification subscription registered.' });
  } catch (err) {
    console.error("[WebPush Subscription Error]:", err.message);
    return res.status(500).json({ success: false, error: err.message });
  }
});

app.post('/api/notifications/unsubscribe', async (req, res) => {
  const { endpoint } = req.body;
  if (!endpoint) return res.status(400).json({ success: false, error: 'Endpoint is required' });

  try {
    if (mongoose.connection.readyState === 1) {
      await PushSubscription.deleteOne({ endpoint });
    } else {
      const idx = memoryPushSubscriptions.findIndex(s => s.endpoint === endpoint);
      if (idx !== -1) memoryPushSubscriptions.splice(idx, 1);
    }
    return res.json({ success: true, message: 'Push subscription removed.' });
  } catch (err) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

app.post('/api/notifications/send-push', async (req, res) => {
  const { email, title, body, icon, badge, url, tag } = req.body;
  try {
    const results = await sendPushToUser(email, { title, body, icon, badge, url, tag });
    return res.json({
      success: true,
      deliveredCount: results.filter(r => r.status === 'sent').length,
      totalTargets: results.length,
      results
    });
  } catch (err) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

app.post('/api/notifications/test-push', async (req, res) => {
  const { email } = req.body;
  try {
    const results = await sendPushToUser(email, {
      title: '🛡️ Shadow PWA Push Active',
      body: 'Background push notifications are working smoothly across your mobile and desktop devices!',
      url: '/',
      icon: '/icon-192.png',
      badge: '/icon-192.png',
      tag: 'shadow-test-push'
    });

    const sent = results.filter(r => r.status === 'sent').length;
    return res.json({
      success: true,
      message: sent > 0 ? `Test push sent to ${sent} active device(s)!` : 'Push subscription saved. Push queued.',
      deliveredCount: sent,
      results
    });
  } catch (err) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

// Google Auth & User Verification API
app.post('/api/auth/google-login', async (req, res) => {
  const { email, fullName, avatar, phone, role, mode } = req.body;
  if (!email) {
    return res.status(400).json({ success: false, error: 'Email is required' });
  }

  const cleanEmail = email.trim().toLowerCase();

  try {
    if (mongoose.connection.readyState === 1) {
      let user = await User.findOne({ email: { $regex: new RegExp(`^${cleanEmail}$`, 'i') } });

      if (mode === 'login') {
        if (!user) {
          return res.status(404).json({
            success: false,
            error: `Yeh Gmail ID (${cleanEmail}) database mein registered nahi hai! Pehle Sign Up karein.`
          });
        }
        return res.json({
          success: true,
          user,
          message: `Logged in successfully as ${user.fullName || user.email}.`
        });
      }

      // mode === 'signup'
      if (!user) {
        user = await User.create({
          fullName: fullName || cleanEmail.split('@')[0],
          email: cleanEmail,
          avatar: avatar || `https://ui-avatars.com/api/?name=${encodeURIComponent(fullName || cleanEmail)}&background=E8D2B5&color=590907`,
          phone: phone || '',
          role: role || 'commander',
          notificationAllowed: true,
          gpsAllowed: true
        });
        return res.json({
          success: true,
          user,
          isNew: true,
          message: `Sign Up Success! Welcome ${user.fullName || user.email}.`
        });
      } else {
        if (fullName) user.fullName = fullName;
        if (avatar) user.avatar = avatar;
        await user.save();
        return res.json({
          success: true,
          user,
          isNew: false,
          message: `Welcome back, ${user.fullName || user.email}!`
        });
      }
    } else {
      let memUser = memoryUsers.find(u => u.email.toLowerCase() === cleanEmail);
      if (mode === 'login') {
        if (!memUser) {
          return res.status(404).json({ success: false, error: `Yeh Gmail ID (${cleanEmail}) database mein registered nahi hai! Pehle Sign Up karein.` });
        }
        return res.json({ success: true, user: memUser });
      }
      if (!memUser) {
        memUser = { _id: 'usr_' + Date.now(), fullName: fullName || cleanEmail.split('@')[0], email: cleanEmail, avatar: avatar || '', phone: phone || '', role: role || 'commander', notificationAllowed: true, gpsAllowed: true };
        memoryUsers.push(memUser);
      }
      return res.json({ success: true, user: memUser, isNew: true });
    }
  } catch (err) {
    console.error("Auth Error:", err);
    return res.status(500).json({ success: false, error: err.message });
  }
});

app.post('/api/auth/check-user', async (req, res) => {
  const { email } = req.body;
  if (!email) return res.status(400).json({ success: false, error: 'Email is required' });
  try {
    const cleanEmail = email.trim().toLowerCase();
    const user = await User.findOne({ email: cleanEmail });
    if (!user) {
      return res.json({ exists: false });
    }
    return res.json({ exists: true, user });
  } catch (err) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

// Cloud Sync Endpoints for Reminders, Notes & Expenses
app.get('/api/user/sync-data', async (req, res) => {
  const { email } = req.query;
  if (!email) return res.status(400).json({ error: 'Email is required' });
  const rawEmail = email.trim().toLowerCase();
  const cleanEmail = canonicalEmail(rawEmail);

  try {
    if (mongoose.connection.readyState === 1) {
      let user = await User.findOne({ email: cleanEmail });
      if (!user) {
        user = await User.findOne({ email: { $regex: new RegExp(`^${cleanEmail}$`, 'i') } });
      }
      if (!user) {
        // Auto-provision initial cloud store from master account so mobile/desktop sync immediately with full data
        const master = await User.findOne({ email: MASTER_EMAIL });
        user = await User.create({
          email: cleanEmail,
          fullName: cleanEmail.split('@')[0],
          reminders: (master && Array.isArray(master.reminders) && master.reminders.length > 0) ? master.reminders : DEFAULT_REMINDERS,
          snoozeMinutes: master?.snoozeMinutes ?? 1,
          expenses: master?.expenses || [],
          notes: master?.notes || [],
          monthlyBudget: master?.monthlyBudget ?? 5000,
          updatedAt: new Date()
        });
      } else if ((!user.expenses || user.expenses.length === 0) && (!user.notes || user.notes.length === 0)) {
        // If existing record has empty data, inherit full dataset from master
        const master = await User.findOne({ email: MASTER_EMAIL });
        if (master && (master.expenses?.length > 0 || master.notes?.length > 0)) {
          user.expenses = master.expenses || [];
          user.notes = master.notes || [];
          if (master.reminders?.length > 0) user.reminders = master.reminders;
          await User.updateOne({ email: cleanEmail }, { $set: { expenses: user.expenses, notes: user.notes, reminders: user.reminders } });
        }
      }
      const userReminders = (Array.isArray(user.reminders) && user.reminders.length > 0) ? user.reminders : DEFAULT_REMINDERS;
      return res.json({
        success: true,
        reminders: userReminders,
        snoozeMinutes: user.snoozeMinutes ?? 1,
        expenses: user.expenses || [],
        monthlyBudget: user.monthlyBudget ?? 5000,
        notes: user.notes || [],
        deletedExpenseIds: user.deletedExpenseIds || [],
        updatedAt: user.updatedAt || new Date()
      });
    } else {
      let memUser = memoryUsers.find(u => u.email.toLowerCase() === cleanEmail);
      if (!memUser) {
        memUser = {
          email: cleanEmail,
          reminders: DEFAULT_REMINDERS,
          snoozeMinutes: 1,
          expenses: [],
          notes: [],
          monthlyBudget: 5000,
          updatedAt: new Date()
        };
        memoryUsers.push(memUser);
      }
      const memReminders = (Array.isArray(memUser.reminders) && memUser.reminders.length > 0) ? memUser.reminders : DEFAULT_REMINDERS;
      return res.json({
        success: true,
        reminders: memReminders,
        snoozeMinutes: memUser.snoozeMinutes ?? 1,
        expenses: memUser.expenses || [],
        monthlyBudget: memUser.monthlyBudget ?? 5000,
        notes: memUser.notes || [],
        updatedAt: memUser.updatedAt || new Date()
      });
    }
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// Helper: Non-destructive intelligent expense merge
const mergeExpenses = (existingList = [], incomingList = [], deletedIds = []) => {
  const deletedSet = new Set((Array.isArray(deletedIds) ? deletedIds : []).map(id => String(id)));
  const map = new Map();

  const processExp = (exp) => {
    if (!exp) return;
    const rawId = exp.id || `tx_${exp.date || ''}_${exp.title || ''}_${exp.amount || ''}`;
    const id = String(rawId);
    if (deletedSet.has(id)) return; // Filter out deleted expense

    const item = {
      ...exp,
      id,
      title: String(exp.title || 'Expense').trim(),
      amount: parseFloat(exp.amount) || 0,
      category: exp.category || 'Food & Snacks',
      type: exp.type || 'expense',
      date: exp.date || new Date().toISOString().slice(0, 10),
      createdAt: exp.createdAt || (exp.date ? new Date(exp.date).getTime() : Date.now()) || Date.now()
    };

    if (map.has(id)) {
      const prev = map.get(id);
      if ((item.createdAt || 0) >= (prev.createdAt || 0)) {
        map.set(id, { ...prev, ...item });
      }
    } else {
      map.set(id, item);
    }
  };

  if (Array.isArray(existingList)) existingList.forEach(processExp);
  if (Array.isArray(incomingList)) incomingList.forEach(processExp);

  const merged = Array.from(map.values());
  // Sort descending: newest on top
  merged.sort((a, b) => {
    const timeA = a.createdAt || (a.date ? new Date(a.date).getTime() : 0);
    const timeB = b.createdAt || (b.date ? new Date(b.date).getTime() : 0);
    return timeB - timeA;
  });
  return merged;
};

// Initialize Shadow Telegram Bot Service (Disabled by default until explicitly enabled via ENABLE_TELEGRAM_BOT=true)
const TELEGRAM_BOT_ENABLED = process.env.ENABLE_TELEGRAM_BOT === 'true';
const { initTelegramBot } = require('./telegramBot');
let telegramBot = null;
if (TELEGRAM_BOT_ENABLED) {
  try {
    telegramBot = initTelegramBot({ User, io, mergeExpenses, botToken: process.env.TELEGRAM_BOT_TOKEN, sendPushToUser });
  } catch (tgInitErr) {
    console.warn('[Telegram Bot Init Warning]:', tgInitErr.message);
  }
} else {
  console.log('[Telegram Bot] Disabled (skipping bot listener & all Telegram notifications).');
}

app.post('/api/user/sync-data', async (req, res) => {
  const { email, reminders, snoozeMinutes, expenses, monthlyBudget, notes, deletedExpenseIds, isClearAllExpenses } = req.body;
  if (!email) return res.status(400).json({ error: 'Email is required' });
  const rawEmail = email.trim().toLowerCase();
  const cleanEmail = canonicalEmail(rawEmail);

  try {
    // 1. Fetch current existing DB record so we never destructively overwrite
    let existingUser = null;
    if (mongoose.connection.readyState === 1) {
      existingUser = await User.findOne({ email: cleanEmail });
      if (!existingUser) {
        existingUser = await User.findOne({ email: { $regex: new RegExp(`^${cleanEmail}$`, 'i') } });
      }
    } else {
      existingUser = memoryUsers.find(u => u.email.toLowerCase() === cleanEmail);
    }

    const currentExpenses = existingUser?.expenses || [];
    const incomingDeleted = Array.isArray(deletedExpenseIds) ? deletedExpenseIds.map(String) : [];
    const allDeleted = Array.from(new Set([...(existingUser?.deletedExpenseIds || []), ...incomingDeleted]));

    let finalExpenses = [];
    if (isClearAllExpenses) {
      finalExpenses = [];
    } else if (Array.isArray(expenses)) {
      finalExpenses = mergeExpenses(currentExpenses, expenses, allDeleted);
    } else {
      finalExpenses = currentExpenses;
    }

    const updatedData = {
      email: cleanEmail,
      reminders: (Array.isArray(reminders) && reminders.length > 0) ? reminders : (existingUser?.reminders || DEFAULT_REMINDERS),
      snoozeMinutes: typeof snoozeMinutes === 'number' ? snoozeMinutes : (existingUser?.snoozeMinutes ?? 1),
      expenses: finalExpenses,
      deletedExpenseIds: allDeleted,
      monthlyBudget: typeof monthlyBudget === 'number' ? monthlyBudget : (existingUser?.monthlyBudget ?? 5000),
      updatedAt: new Date()
    };
    if (Array.isArray(notes)) {
      const isGeneric = notes.length === 2 && notes.some(n => n.id === 'note_preset_1');
      if (isGeneric && existingUser?.notes?.length >= 3) {
        updatedData.notes = existingUser.notes;
      } else {
        updatedData.notes = notes;
      }
    } else if (existingUser?.notes) {
      updatedData.notes = existingUser.notes;
    }

    if (mongoose.connection.readyState === 1) {
      await User.findOneAndUpdate(
        { email: cleanEmail },
        { $set: updatedData },
        { upsert: true, new: true, setDefaultsOnInsert: true }
      );

      // If updating master Het Satapara or any alias, mirror to all known aliases so they never desync
      const isMasterOrAlias = KNOWN_USER_ALIASES.includes(cleanEmail) || cleanEmail === MASTER_EMAIL;
      if (isMasterOrAlias) {
        for (const alias of KNOWN_USER_ALIASES) {
          if (alias !== cleanEmail) {
            await User.findOneAndUpdate(
              { email: alias },
              { $set: { ...updatedData, email: alias } },
              { upsert: true }
            );
          }
        }
      }
    } else {
      let memUser = memoryUsers.find(u => u.email.toLowerCase() === cleanEmail);
      if (memUser) {
        Object.assign(memUser, updatedData);
      } else {
        memoryUsers.push({ ...updatedData });
      }
    }

    // Broadcast in real-time to all connected devices for this user & aliases
    const isMasterOrAliasBroadcast = KNOWN_USER_ALIASES.includes(cleanEmail) || cleanEmail === MASTER_EMAIL;
    const targetRooms = isMasterOrAliasBroadcast
      ? Array.from(new Set([`user:${rawEmail}`, `user:${cleanEmail}`, ...KNOWN_USER_ALIASES.map(a => `user:${a}`)]))
      : [`user:${rawEmail}`, `user:${cleanEmail}`];

    targetRooms.forEach(room => {
      io.to(room).emit('user_data_synced', {
        email: cleanEmail,
        ...updatedData
      });
    });

    return res.json({ success: true, expenses: finalExpenses, updatedAt: updatedData.updatedAt });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// Dedicated Real-Time Atomic Expense Endpoints
app.get('/api/expenses/:email', async (req, res) => {
  const email = (req.params.email || '').trim().toLowerCase();
  try {
    if (mongoose.connection.readyState === 1) {
      const user = await User.findOne({ email: { $regex: new RegExp(`^${email}$`, 'i') } });
      return res.json({ success: true, expenses: user?.expenses || [], monthlyBudget: user?.monthlyBudget ?? 5000 });
    }
    const memUser = memoryUsers.find(u => u.email.toLowerCase() === email);
    return res.json({ success: true, expenses: memUser?.expenses || [], monthlyBudget: memUser?.monthlyBudget ?? 5000 });
  } catch (err) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

app.post('/api/expenses/add', async (req, res) => {
  const { email, expense } = req.body;
  if (!email || !expense) return res.status(400).json({ success: false, error: 'Email and expense are required' });
  const cleanEmail = email.trim().toLowerCase();

  try {
    const rawId = expense.id || `tx_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`;
    const newExp = {
      ...expense,
      id: String(rawId),
      title: String(expense.title || '').trim(),
      amount: parseFloat(expense.amount) || 0,
      category: expense.category || 'Food & Snacks',
      type: expense.type || 'expense',
      date: expense.date || new Date().toISOString().slice(0, 10),
      createdAt: expense.createdAt || Date.now()
    };

    let user = null;
    if (mongoose.connection.readyState === 1) {
      user = await User.findOne({ email: cleanEmail });
      if (!user) user = await User.findOne({ email: { $regex: new RegExp(`^${cleanEmail}$`, 'i') } });
    } else {
      user = memoryUsers.find(u => u.email.toLowerCase() === cleanEmail);
    }

    const currentExpenses = user?.expenses || [];
    const mergedExpenses = mergeExpenses(currentExpenses, [newExp], []);

    if (mongoose.connection.readyState === 1) {
      await User.findOneAndUpdate(
        { email: cleanEmail },
        { $set: { expenses: mergedExpenses, updatedAt: new Date() } },
        { upsert: true, new: true, setDefaultsOnInsert: true }
      );
    } else {
      if (user) {
        user.expenses = mergedExpenses;
        user.updatedAt = new Date();
      } else {
        memoryUsers.push({ email: cleanEmail, expenses: mergedExpenses, monthlyBudget: 5000, updatedAt: new Date() });
      }
    }

    // Instant Socket Broadcast to ALL connected devices (Mobile, Laptop, Tablets)
    io.to(`user:${cleanEmail}`).emit('user_data_synced', {
      email: cleanEmail,
      expenses: mergedExpenses
    });

    return res.json({ success: true, item: newExp, expenses: mergedExpenses });
  } catch (err) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

app.post('/api/expenses/delete', async (req, res) => {
  const { email, id } = req.body;
  if (!email || !id) return res.status(400).json({ success: false, error: 'Email and id are required' });
  const cleanEmail = email.trim().toLowerCase();
  const targetId = String(id);

  try {
    let user = null;
    if (mongoose.connection.readyState === 1) {
      user = await User.findOne({ email: cleanEmail });
      if (!user) user = await User.findOne({ email: { $regex: new RegExp(`^${cleanEmail}$`, 'i') } });
    } else {
      user = memoryUsers.find(u => u.email.toLowerCase() === cleanEmail);
    }

    const currentExpenses = user?.expenses || [];
    const filtered = currentExpenses.filter(e => String(e.id) !== targetId);

    if (mongoose.connection.readyState === 1) {
      const isMasterOrAlias = KNOWN_USER_ALIASES.includes(cleanEmail) || cleanEmail === MASTER_EMAIL;
      const targetEmails = isMasterOrAlias ? KNOWN_USER_ALIASES : [cleanEmail];

      for (const em of targetEmails) {
        await User.findOneAndUpdate(
          { email: em },
          { 
            $set: { expenses: filtered, updatedAt: new Date() },
            $addToSet: { deletedExpenseIds: targetId }
          },
          { upsert: true, new: true }
        );
      }
    } else if (user) {
      user.expenses = filtered;
      user.deletedExpenseIds = Array.from(new Set([...(user.deletedExpenseIds || []), targetId]));
      user.updatedAt = new Date();
    }

    const isMasterOrAliasDelete = KNOWN_USER_ALIASES.includes(cleanEmail) || cleanEmail === MASTER_EMAIL;
    const targetRooms = isMasterOrAliasDelete
      ? Array.from(new Set([`user:${cleanEmail}`, ...KNOWN_USER_ALIASES.map(a => `user:${a}`)]))
      : [`user:${cleanEmail}`];

    targetRooms.forEach(room => {
      io.to(room).emit('user_data_synced', {
        email: cleanEmail,
        expenses: filtered,
        deletedExpenseIds: [targetId]
      });
    });

    return res.json({ success: true, deletedId: targetId, count: filtered.length });
  } catch (err) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

app.post('/api/expenses/clear', async (req, res) => {
  const { email } = req.body;
  if (!email) return res.status(400).json({ success: false, error: 'Email is required' });
  const cleanEmail = email.trim().toLowerCase();

  try {
    if (mongoose.connection.readyState === 1) {
      await User.findOneAndUpdate(
        { email: cleanEmail },
        { $set: { expenses: [], updatedAt: new Date() } },
        { upsert: true, new: true }
      );
    } else {
      let user = memoryUsers.find(u => u.email.toLowerCase() === cleanEmail);
      if (user) user.expenses = [];
    }

    io.to(`user:${cleanEmail}`).emit('user_data_synced', {
      email: cleanEmail,
      expenses: []
    });

    return res.json({ success: true, message: 'All expenses cleared.' });
  } catch (err) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

// Dedicated Google Keep-style Notes Sync API
app.get('/api/notes/:email', async (req, res) => {
  const email = (req.params.email || '').trim().toLowerCase();
  try {
    if (mongoose.connection.readyState === 1) {
      const user = await User.findOne({ email: { $regex: new RegExp(`^${email}$`, 'i') } });
      return res.json({ success: true, notes: user?.notes || [] });
    }
    const memUser = memoryUsers.find(u => u.email.toLowerCase() === email);
    return res.json({ success: true, notes: memUser?.notes || [] });
  } catch (err) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

app.post('/api/notes/sync', async (req, res) => {
  const { email, notes } = req.body;
  if (!email) return res.status(400).json({ error: 'Email is required' });
  const cleanEmail = email.trim().toLowerCase();
  const safeNotes = Array.isArray(notes) ? notes : [];

  try {
    if (mongoose.connection.readyState === 1) {
      await User.findOneAndUpdate(
        { email: { $regex: new RegExp(`^${cleanEmail}$`, 'i') } },
        { $set: { notes: safeNotes, updatedAt: new Date() } },
        { upsert: true, new: true }
      );
    } else {
      let memUser = memoryUsers.find(u => u.email.toLowerCase() === cleanEmail);
      if (memUser) memUser.notes = safeNotes;
      else memoryUsers.push({ email: cleanEmail, notes: safeNotes });
    }

    io.to(`user:${cleanEmail}`).emit('user_data_synced', {
      email: cleanEmail,
      notes: safeNotes
    });

    return res.json({ success: true, count: safeNotes.length });
  } catch (err) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

// Nodemailer Gmail Service for 3x Daily Automated Reminders
const nodemailer = require('nodemailer');
const mailTransporter = nodemailer.createTransport({
  host: 'smtp.gmail.com',
  port: 465,
  secure: true,
  family: 4,
  auth: {
    user: process.env.GMAIL_USER || 'arthurs10pc@gmail.com',
    pass: process.env.GMAIL_APP_PASS || 'kebe oujl wylg mjuv'
  }
});

// HTML entity escaping helper for safe email rendering
function escapeEmailHtml(str) {
  if (!str) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

// Function to generate premium responsive HTML email for Notes & Tasks
// Pinned notes are placed strictly at the TOP so the user can read them immediately
const buildNotesReminderEmailHtml = (userEmail, notes, timeSlotLabel) => {
  const safeNotes = Array.isArray(notes) ? notes : [];

  // Sort notes so PINNED notes are strictly on top
  const pinnedNotes = safeNotes.filter(n => n && (n.pinned === true || n.pinned === 'true'));
  const regularNotes = safeNotes.filter(n => !n || (n.pinned !== true && n.pinned !== 'true'));
  const totalNotesCount = safeNotes.length;

  let totalChecklistItems = 0;
  let pendingTasksCount = 0;
  let completedTasksCount = 0;

  safeNotes.forEach(note => {
    if (Array.isArray(note.checklist)) {
      note.checklist.forEach(item => {
        totalChecklistItems++;
        if (item.completed) completedTasksCount++;
        else pendingTasksCount++;
      });
    }
  });

  const nowFormatted = new Date().toLocaleDateString('en-US', {
    weekday: 'long', year: 'numeric', month: 'short', day: 'numeric'
  });

  const renderNoteCard = (note, isPinned) => {
    const title = note.title || 'Untitled Note';
    const content = note.content || '';
    const checklist = Array.isArray(note.checklist) ? note.checklist : [];
    const dateStr = note.createdAt || note.date || '';
    const color = note.color || (isPinned ? '#f59e0b' : '#38bdf8');

    return `
      <div style="margin-bottom: 16px; background-color: ${isPinned ? '#fffdf7' : '#ffffff'}; border: 1.5px solid ${isPinned ? '#fcd34d' : '#e2e8f0'}; border-left: 6px solid ${color}; border-radius: 12px; padding: 18px 20px; box-shadow: 0 2px 8px rgba(0,0,0,${isPinned ? '0.06' : '0.03'});">
        <!-- Note Header -->
        <div style="display: flex; align-items: center; justify-content: space-between; margin-bottom: 8px; flex-wrap: wrap; gap: 6px;">
          <div style="display: flex; align-items: center; gap: 8px;">
            ${isPinned ? `
              <span style="display: inline-block; background-color: #fef3c7; color: #b45309; border: 1px solid #fde68a; padding: 3px 8px; border-radius: 6px; font-size: 11px; font-weight: 900; letter-spacing: 0.5px;">
                📌 PINNED NOTE
              </span>
            ` : ''}
            <h3 style="margin: 0; font-size: 16px; font-weight: 900; color: #0f172a; letter-spacing: -0.2px;">
              ${escapeEmailHtml(title)}
            </h3>
          </div>
          ${dateStr ? `<span style="font-size: 11px; color: #64748b; font-weight: 700;">${escapeEmailHtml(dateStr)}</span>` : ''}
        </div>

        <!-- Note Text Body (Full text directly readable in email) -->
        ${content ? `
          <div style="font-size: 13.5px; line-height: 1.6; color: #334155; white-space: pre-wrap; font-weight: 500; margin-top: 8px; margin-bottom: ${checklist.length > 0 ? '12px' : '0'};">
            ${escapeEmailHtml(content)}
          </div>
        ` : ''}

        <!-- Checklist Items (if any) -->
        ${checklist.length > 0 ? `
          <div style="margin-top: 10px; padding-top: 10px; border-top: 1px solid #f1f5f9;">
            <div style="font-size: 11px; font-weight: 800; color: #64748b; text-transform: uppercase; margin-bottom: 6px; letter-spacing: 0.5px;">
              Checklist Tasks (${checklist.filter(c => !c.completed).length} pending, ${checklist.filter(c => c.completed).length} done):
            </div>
            ${checklist.map(item => `
              <div style="display: flex; align-items: flex-start; gap: 8px; padding: 6px 10px; margin-bottom: 4px; background-color: ${item.completed ? '#f8fafc' : '#ffffff'}; border: 1px solid ${item.completed ? '#e2e8f0' : '#cbd5e1'}; border-radius: 6px; font-size: 12.5px;">
                <span style="font-weight: 900; font-family: monospace; color: ${item.completed ? '#16a34a' : '#ef4444'}; flex-shrink: 0;">
                  ${item.completed ? '[✔]' : '[  ]'}
                </span>
                <span style="color: ${item.completed ? '#94a3b8' : '#0f172a'}; text-decoration: ${item.completed ? 'line-through' : 'none'}; font-weight: ${item.completed ? '500' : '700'}; line-height: 1.4;">
                  ${escapeEmailHtml(item.text)}
                </span>
              </div>
            `).join('')}
          </div>
        ` : ''}

        <!-- Attachments Pill (if any) -->
        ${Array.isArray(note.attachments) && note.attachments.length > 0 ? `
          <div style="margin-top: 10px; font-size: 11.5px; color: #2563eb; font-weight: 700; background-color: #eff6ff; padding: 6px 10px; border-radius: 6px; border: 1px solid #bfdbfe;">
            📎 Attachments (${note.attachments.length}): ${note.attachments.map(a => `${a.type === 'photo' ? '📷' : a.type === 'video' ? '🎥' : a.type === 'audio' ? '🎵' : '📄'} ${escapeEmailHtml(a.name)}`).join(', ')}
          </div>
        ` : ''}
      </div>
    `;
  };

  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Shadow Notes Daily Briefing</title>
  <style>
    body { margin: 0; padding: 0; background-color: #f1f5f9; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; color: #0f172a; }
    .email-wrapper { max-width: 640px; margin: 24px auto; background-color: #ffffff; border: 1.5px solid #cbd5e1; border-radius: 16px; overflow: hidden; box-shadow: 0 4px 20px rgba(0,0,0,0.06); }
    .email-header { background: linear-gradient(135deg, #0f172a 0%, #1e293b 100%); padding: 26px 28px; text-align: center; border-bottom: 3px solid #BDC3C7; }
    .email-header h1 { margin: 0; color: #ffffff; font-size: 22px; font-weight: 900; letter-spacing: 1px; text-transform: uppercase; }
    .email-header p { margin: 6px 0 0 0; color: #94a3b8; font-size: 13px; font-weight: 600; }
    .edition-badge { display: inline-block; background-color: #ffffff; color: #0f172a; padding: 4px 14px; border-radius: 20px; font-size: 11px; font-weight: 900; letter-spacing: 0.6px; text-transform: uppercase; margin-top: 12px; box-shadow: 0 2px 6px rgba(0,0,0,0.2); }
    .email-body { padding: 24px 28px; }
    .stats-row { display: flex; gap: 10px; margin-bottom: 22px; }
    .stat-box { flex: 1; background-color: #f8fafc; border: 1.5px solid #e2e8f0; border-radius: 10px; padding: 12px 8px; text-align: center; }
    .stat-val { font-size: 20px; font-weight: 900; color: #0f172a; line-height: 1.2; }
    .stat-lbl { font-size: 10px; font-weight: 800; color: #64748b; text-transform: uppercase; margin-top: 4px; letter-spacing: 0.5px; }
    .section-heading { font-size: 13px; font-weight: 900; text-transform: uppercase; letter-spacing: 0.8px; margin: 24px 0 12px 0; display: flex; align-items: center; gap: 8px; }
    .footer { background-color: #f8fafc; border-top: 1px solid #e2e8f0; padding: 18px 24px; text-align: center; font-size: 11.5px; color: #64748b; line-height: 1.5; }
    @media (max-width: 600px) {
      .email-wrapper { margin: 0; border-radius: 0; border: none; }
      .email-header { padding: 20px 16px; }
      .email-body { padding: 16px 14px; }
      .stats-row { flex-wrap: wrap; }
      .stat-box { min-width: 45%; }
    }
  </style>
</head>
<body>
  <div class="email-wrapper">
    <!-- Header -->
    <div class="email-header">
      <h1>SHADOW DASHBOARD</h1>
      <p>Personal Notes & Daily Briefing • ${nowFormatted}</p>
      <div class="edition-badge">${escapeEmailHtml(timeSlotLabel)}</div>
    </div>

    <!-- Main Content -->
    <div class="email-body">
      <!-- Summary Metric Cards -->
      <div class="stats-row">
        <div class="stat-box">
          <div class="stat-val">${totalNotesCount}</div>
          <div class="stat-lbl">Total Notes</div>
        </div>
        <div class="stat-box" style="background-color: #fffbeb; border-color: #fde68a;">
          <div class="stat-val" style="color: #b45309;">${pinnedNotes.length}</div>
          <div class="stat-lbl" style="color: #b45309;">📌 Pinned</div>
        </div>
        <div class="stat-box">
          <div class="stat-val" style="color: #ef4444;">${pendingTasksCount}</div>
          <div class="stat-lbl">Pending Tasks</div>
        </div>
        <div class="stat-box">
          <div class="stat-val" style="color: #16a34a;">${completedTasksCount}</div>
          <div class="stat-lbl">Completed</div>
        </div>
      </div>

      <!-- SECTION 1: PINNED NOTES AT THE VERY TOP -->
      ${pinnedNotes.length > 0 ? `
        <div class="section-heading" style="color: #b45309; border-bottom: 2px solid #fde68a; padding-bottom: 6px;">
          <span>📌 PINNED PRIORITY NOTES (${pinnedNotes.length})</span>
        </div>
        ${pinnedNotes.map(n => renderNoteCard(n, true)).join('')}
      ` : ''}

      <!-- SECTION 2: ALL OTHER SAVED NOTES -->
      ${regularNotes.length > 0 ? `
        <div class="section-heading" style="color: #0f172a; border-bottom: 2px solid #e2e8f0; padding-bottom: 6px; ${pinnedNotes.length > 0 ? 'margin-top: 28px;' : ''}">
          <span>📝 ALL SAVED NOTES (${regularNotes.length})</span>
        </div>
        ${regularNotes.map(n => renderNoteCard(n, false)).join('')}
      ` : ''}

      ${totalNotesCount === 0 ? `
        <div style="text-align: center; padding: 40px 20px; color: #64748b;">
          <div style="font-size: 32px; margin-bottom: 8px;">📝</div>
          <p style="font-size: 15px; font-weight: 700; color: #0f172a; margin: 0 0 6px 0;">No active notes found</p>
          <p style="font-size: 12.5px; margin: 0;">Add your notes and tasks in Shadow Dashboard to receive them directly in this email briefing.</p>
        </div>
      ` : ''}
    </div>

    <!-- Footer -->
    <div class="footer">
      Automated briefing delivered directly to <strong>${escapeEmailHtml(userEmail)}</strong>.<br>
      Notes and tasks are synced real-time across your laptop and mobile device.
    </div>
  </div>
</body>
</html>`;
};

// Route to manually or programmatically trigger reminder email for signed user
app.post('/api/notes/send-reminder-email', async (req, res) => {
  const { email, slotLabel, notes } = req.body;
  if (!email) return res.status(400).json({ success: false, error: 'Email is required' });
  const cleanEmail = email.trim().toLowerCase();

  try {
    let userNotes = Array.isArray(notes) && notes.length > 0 ? notes : [];
    if (userNotes.length === 0) {
      if (mongoose.connection.readyState === 1) {
        const user = await User.findOne({ email: { $regex: new RegExp(`^${cleanEmail}$`, 'i') } });
        userNotes = user?.notes || [];
      } else {
        const memUser = memoryUsers.find(u => u.email.toLowerCase() === cleanEmail);
        userNotes = memUser?.notes || [];
      }
    }

    const slot = slotLabel || 'Instant Notes & Tasks';
    const htmlBody = buildNotesReminderEmailHtml(cleanEmail, userNotes, slot);
    const pinnedCount = userNotes.filter(n => n && (n.pinned === true || n.pinned === 'true')).length;
    const subjectLine = `📌 Shadow Notes [${slot}]: ${pinnedCount > 0 ? `${pinnedCount} Pinned • ` : ''}${userNotes.length} Notes Ready to Read`;

    try {
      const info = await mailTransporter.sendMail({
        from: `"Shadow Dashboard" <${process.env.GMAIL_USER || 'arthurs10pc@gmail.com'}>`,
        to: cleanEmail,
        subject: subjectLine,
        html: htmlBody
      });
      console.log(`[Email Reminder] Successfully sent notes email to ${cleanEmail}: ${info.messageId}`);
      return res.json({ success: true, message: `Notes reminder email successfully delivered to ${cleanEmail}`, messageId: info.messageId });
    } catch (mailErr) {
      console.error(`[Email Reminder Error]: ${mailErr.message}`);
      return res.status(500).json({ success: false, error: mailErr.message });
    }
  } catch (err) {
    console.error('[Email Reminder Error]:', err.message);
    return res.status(500).json({ success: false, error: err.message });
  }
});

// Helper function: Format notes cleanly for Telegram bot with HTML escaping & chunking
// Pinned notes are positioned strictly on top!
function formatNotesForTelegram(notes, slot) {
  const safeNotes = Array.isArray(notes) ? notes : [];
  const pinnedNotes = safeNotes.filter(n => n && (n.pinned === true || n.pinned === 'true'));
  const regularNotes = safeNotes.filter(n => !n || (n.pinned !== true && n.pinned !== 'true'));
  const sortedNotes = [...pinnedNotes, ...regularNotes];

  const nowIST = new Date().toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hour12: true });
  const dateIST = new Date().toLocaleDateString('en-GB', { timeZone: 'Asia/Kolkata', weekday: 'long', day: 'numeric', month: 'short', year: 'numeric' });

  let header = `⚡ <b>SHADOW 3X DAILY NOTES BRIEFING</b>\n`;
  header += `🕒 <b>Scheduled Slot:</b> ${slot} (IST)\n`;
  header += `📅 <b>Date:</b> ${dateIST} | ${nowIST}\n`;
  header += `📊 <b>Total Notes:</b> ${sortedNotes.length} (${pinnedNotes.length} Pinned ⭐)\n`;
  header += `━━━━━━━━━━━━━━━━━━━━━━\n\n`;

  if (sortedNotes.length === 0) {
    header += `📝 <i>No notes currently saved in your Shadow Dashboard.</i>\n\n`;
    header += `Type <code>Note: your message</code> or <code>Pin note: important</code> here to add one anytime!`;
    return [header];
  }

  const chunks = [];
  let currentChunk = header;

  const escapeTg = (str) => String(str || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

  sortedNotes.forEach((n, idx) => {
    const isPinned = n.pinned === true || n.pinned === 'true';
    const pinBadge = isPinned ? '⭐ <b>[PINNED]</b> ' : `<b>#${idx + 1}</b> `;
    const title = (n.title || (n.type === 'task' ? 'Task Item' : 'Note')).trim();
    const content = (n.content || '').trim();
    const tags = Array.isArray(n.tags) && n.tags.length > 0 ? ` [${n.tags.join(', ')}]` : '';
    const dateStr = n.date || n.createdAt || '';

    let block = `${pinBadge}<b>${escapeTg(title)}</b>${escapeTg(tags)}\n`;
    if (content) {
      block += `📄 ${escapeTg(content)}\n`;
    }
    if (Array.isArray(n.checklist) && n.checklist.length > 0) {
      n.checklist.forEach(c => {
        block += `${c.completed ? '✅' : '⬜'} ${escapeTg(c.text || '')}\n`;
      });
    }
    if (dateStr) {
      block += `🕒 <i>Saved: ${escapeTg(dateStr)}</i>\n`;
    }
    block += `\n`;

    if ((currentChunk + block).length > 3800) {
      chunks.push(currentChunk);
      currentChunk = `⚡ <b>SHADOW NOTES (Part ${chunks.length + 1}):</b>\n\n` + block;
    } else {
      currentChunk += block;
    }
  });

  currentChunk += `━━━━━━━━━━━━━━━━━━━━━━\n📱 <i>Auto-synced with Shadow Mobile PWA & Desktop.</i>`;
  chunks.push(currentChunk);
  return chunks;
}

// Automated 3-Times-A-Day Multi-Channel Dispatcher
// Schedule Slots: Morning 08:00 AM, Afternoon 01:00 PM, Evening 08:30 PM IST
// Simultaneously delivers:
// 1. Every note auto-sent to Telegram Bot (@shadow_assistant05_bot) with pinned on top
// 2. Mobile PWA Push Notification via Shadow App with sound & vibration
// 3. Formatted HTML Briefing Email
const sentEmailSlotsToday = new Set();

async function dispatchDailyNotesScheduler(slot, targetEmailOverride = null) {
  console.log(`[3x Daily Multi-Channel Scheduler] Executing automated dispatch for slot: ${slot}`);
  const results = [];

  let usersWithNotes = [];
  try {
    if (mongoose.connection.readyState === 1) {
      usersWithNotes = await User.find({
        $or: [
          { 'notes.0': { $exists: true } },
          { email: 'sataparahetkumar@gmail.com' },
          { email: 'sataparahetkumar786@gmail.com' },
          { email: 'arthurs10pc@gmail.com' },
          { telegramChatId: { $exists: true, $ne: '' } }
        ]
      });
    } else {
      usersWithNotes = memoryUsers.filter(u => Array.isArray(u.notes) && u.notes.length > 0);
    }
  } catch (err) {
    console.error('[3x Daily Scheduler] DB query error:', err.message);
  }

  // Ensure primary user email (sataparahetkumar@gmail.com) is always included
  const primaryEmail = 'sataparahetkumar@gmail.com';
  if (!usersWithNotes.some(u => u.email && u.email.toLowerCase() === primaryEmail.toLowerCase())) {
    try {
      const primaryUser = await User.findOne({ email: primaryEmail });
      if (primaryUser) {
        usersWithNotes.push(primaryUser);
      } else {
        usersWithNotes.push({ email: primaryEmail, notes: [], telegramChatId: '1418347247' });
      }
    } catch (e) {}
  }

  if (targetEmailOverride) {
    const found = usersWithNotes.find(u => u.email && u.email.toLowerCase() === targetEmailOverride.toLowerCase());
    usersWithNotes = found ? [found] : [{ email: targetEmailOverride, notes: [] }];
  }

  for (const u of usersWithNotes) {
    if (!u.email) continue;
    try {
      const userNotes = Array.isArray(u.notes) && u.notes.length > 0 
        ? u.notes 
        : [{ title: 'Daily Focus & Priorities', content: 'Organize your daily tasks, check Watcher reminders, and review active notes.', pinned: true, date: new Date().toLocaleDateString('en-GB') }];
      
      // Sort so PINNED notes are strictly on top
      const pinnedNotes = userNotes.filter(n => n && (n.pinned === true || n.pinned === 'true'));
      const regularNotes = userNotes.filter(n => !n || (n.pinned !== true && n.pinned !== 'true'));
      const sortedNotes = [...pinnedNotes, ...regularNotes];
      const pinnedCount = pinnedNotes.length;

      // CHANNEL 1: Telegram Bot Auto-Send (Disabled unless TELEGRAM_BOT_ENABLED=true)
      let tgSent = false;
      if (TELEGRAM_BOT_ENABLED && telegramBot && telegramBot.sendAlert) {
        let targetChatId = u.telegramChatId;
        if (!targetChatId) {
          const cmdr = await User.findOne({ telegramChatId: { $exists: true, $ne: '' } });
          if (cmdr) targetChatId = cmdr.telegramChatId;
        }
        if (!targetChatId && (u.email === 'sataparahetkumar@gmail.com' || u.email === 'sataparahetkumar786@gmail.com')) {
          targetChatId = '1418347247'; // User's confirmed Telegram ID
        }

        if (targetChatId) {
          try {
            const tgChunks = formatNotesForTelegram(sortedNotes, slot);
            for (const chunk of tgChunks) {
              await telegramBot.sendAlert(targetChatId, chunk);
            }
            tgSent = true;
            console.log(`[3x Daily Scheduler] Successfully dispatched Telegram notes to chat ${targetChatId} for [${slot}]`);
          } catch (tgErr) {
            console.warn(`[3x Daily Scheduler] Telegram dispatch error for ${targetChatId}:`, tgErr.message);
          }
        }
      }

      // CHANNEL 2: Mobile PWA & Desktop Push Notification via Shadow App
      let pushResults = [];
      try {
        const topNotesPreview = sortedNotes.slice(0, 3).map(n => {
          const isP = n.pinned === true || n.pinned === 'true';
          return (isP ? '⭐ ' : '• ') + (n.title || (n.content ? n.content.slice(0, 30) : 'Note'));
        }).join('\n');

        const pushTitle = `📝 Shadow Notes [${slot}]`;
        const pushBody = sortedNotes.length > 0 
          ? `${pinnedCount > 0 ? `${pinnedCount} pinned • ` : ''}${sortedNotes.length} notes ready:\n${topNotesPreview}`
          : `Your ${slot} notes digest is ready. Tap to open Shadow.`;

        const istString = new Date().toLocaleString("en-US", { timeZone: "Asia/Kolkata" });
        const istDate = new Date(istString);
        const dateKey = `${istDate.getFullYear()}-${String(istDate.getMonth() + 1).padStart(2, '0')}-${String(istDate.getDate()).padStart(2, '0')}`;

        pushResults = await sendPushToUser(u.email, {
          title: pushTitle,
          body: pushBody,
          icon: '/icon-192.png',
          badge: '/icon-192.png',
          vibrate: [250, 100, 250, 100, 250],
          url: '/?tab=notes',
          tag: `shadow-notes-digest-${slot.replace(/[^a-zA-Z0-9]/g, '_')}-${dateKey}`,
          data: {
            slot,
            type: '3x_notes_digest',
            totalNotes: sortedNotes.length,
            pinnedNotes: pinnedCount,
            url: '/?tab=notes'
          }
        });
        console.log(`[3x Daily Scheduler] Dispatched Web Push to ${pushResults.length} devices for ${u.email}`);
      } catch (pushErr) {
        console.warn(`[3x Daily Scheduler] Web Push dispatch error for ${u.email}:`, pushErr.message);
      }

      // CHANNEL 3: Formatted HTML Email
      let emailSent = false;
      let emailMessageId = null;
      try {
        const html = buildNotesReminderEmailHtml(u.email, sortedNotes, slot);
        const subjectLine = `📌 Shadow Notes [${slot}]: ${pinnedCount > 0 ? `${pinnedCount} Pinned • ` : ''}${sortedNotes.length} Notes Ready to Read`;

        const info = await mailTransporter.sendMail({
          from: `"Shadow Dashboard" <${process.env.GMAIL_USER || 'arthurs10pc@gmail.com'}>`,
          to: u.email,
          subject: subjectLine,
          html
        });
        emailSent = true;
        emailMessageId = info.messageId;
        console.log(`[3x Daily Scheduler] Successfully dispatched email to ${u.email} for [${slot}]: ${info.messageId}`);
      } catch (mailErr) {
        console.warn(`[3x Daily Scheduler] Email dispatch notice for ${u.email}:`, mailErr.message);
      }

      results.push({
        email: u.email,
        status: (tgSent || pushResults.length > 0 || emailSent) ? 'sent' : 'failed',
        count: sortedNotes.length,
        telegram: tgSent,
        pushCount: pushResults.length,
        email: emailSent,
        messageId: emailMessageId
      });
    } catch (sendErr) {
      console.error(`[3x Daily Scheduler] Failed processing for ${u.email}:`, sendErr.message);
      results.push({ email: u.email, status: 'error', error: sendErr.message });
    }
  }
  return results;
}

// Persistent Catch-Up Check Function: Runs on interval (every 30 seconds)
// Schedule Slots: Morning 08:00 AM, Afternoon 01:00 PM, Evening 08:30 PM IST
async function checkAndDispatch3xSlots() {
  try {
    const istString = new Date().toLocaleString("en-US", { timeZone: "Asia/Kolkata" });
    const istDate = new Date(istString);
    const hours = istDate.getHours();
    const minutes = istDate.getMinutes();
    const currentTotalMinutes = hours * 60 + minutes;
    const dateKey = `${istDate.getFullYear()}-${String(istDate.getMonth() + 1).padStart(2, '0')}-${String(istDate.getDate()).padStart(2, '0')}`;

    const slotsDue = [];
    // Slot 1: Morning 08:00 AM IST (8 * 60 = 480 min)
    if (currentTotalMinutes >= 8 * 60) {
      slotsDue.push('Morning 08:00 AM');
    }
    // Slot 2: Afternoon 01:00 PM IST (13 * 60 = 780 min)
    if (currentTotalMinutes >= 13 * 60) {
      slotsDue.push('Afternoon 01:00 PM');
    }
    // Slot 3: Evening 08:30 PM IST (20 * 60 + 30 = 1230 min)
    if (currentTotalMinutes >= 20 * 60 + 30) {
      slotsDue.push('Evening 08:30 PM');
    }

    const executed = [];

    for (const slot of slotsDue) {
      const dispatchKey = `${dateKey}_${slot}`;
      let alreadySent = sentEmailSlotsToday.has(dispatchKey);

      if (!alreadySent && mongoose.connection.readyState === 1) {
        try {
          const log = await EmailDispatchLog.findOne({ dateKey, slot });
          if (log) {
            alreadySent = true;
            sentEmailSlotsToday.add(dispatchKey);
          }
        } catch (e) {}
      }

      if (!alreadySent) {
        sentEmailSlotsToday.add(dispatchKey);
        console.log(`[3x Catch-Up Trigger] Slot [${slot}] is due for ${dateKey}. Dispatching now across Mobile Push & Email${TELEGRAM_BOT_ENABLED ? ' (+ Telegram)' : ''}...`);
        const results = await dispatchDailyNotesScheduler(slot);
        if (mongoose.connection.readyState === 1) {
          try {
            await EmailDispatchLog.create({
              dateKey,
              slot,
              recipientsCount: results.filter(r => r.status === 'sent').length,
              sentAt: new Date()
            });
          } catch (e) {}
        }
        executed.push({ slot, results });
      }
    }
    return {
      dateKey,
      currentTimeIST: `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`,
      slotsDue,
      executed
    };
  } catch (err) {
    console.error('[Check 3x Slots Error]:', err.message);
    return { error: err.message };
  }
}

// Periodic check every 30 seconds
setInterval(checkAndDispatch3xSlots, 30000);

// Endpoint for frontend to check & trigger any due slots (guarantees Render free-tier catch-up)
app.all('/api/notes-scheduler/check-and-dispatch', async (req, res) => {
  const result = await checkAndDispatch3xSlots();
  return res.json({ success: true, ...result });
});

// Endpoint to view scheduler status
app.get('/api/notes-scheduler/status', async (req, res) => {
  try {
    const istString = new Date().toLocaleString("en-US", { timeZone: "Asia/Kolkata" });
    const istDate = new Date(istString);
    const hours = istDate.getHours();
    const minutes = istDate.getMinutes();
    const currentTotalMinutes = hours * 60 + minutes;
    const dateKey = `${istDate.getFullYear()}-${String(istDate.getMonth() + 1).padStart(2, '0')}-${String(istDate.getDate()).padStart(2, '0')}`;
    let logs = [];
    if (mongoose.connection.readyState === 1) {
      logs = await EmailDispatchLog.find({ dateKey });
    }

    const scheduleConfig = [
      { slot: 'Morning 08:00 AM', timeIST: '08:00', targetMinutes: 480, passed: currentTotalMinutes >= 480 },
      { slot: 'Afternoon 01:00 PM', timeIST: '13:00', targetMinutes: 780, passed: currentTotalMinutes >= 780 },
      { slot: 'Evening 08:30 PM', timeIST: '20:30', targetMinutes: 1230, passed: currentTotalMinutes >= 1230 }
    ];

    return res.json({
      success: true,
      currentTimeIST: istString,
      currentHHMM: `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`,
      dateKey,
      scheduleConfig,
      dispatchedToday: logs,
      inMemorySlots: Array.from(sentEmailSlotsToday)
    });
  } catch (err) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

// Manual test trigger endpoint
app.all('/api/notes-scheduler/trigger', async (req, res) => {
  try {
    const targetEmail = req.query.email || req.body?.email || 'sataparahetkumar@gmail.com';
    const slot = req.query.slot || req.body?.slot || 'Instant Notes Briefing Test';
    const results = await dispatchDailyNotesScheduler(slot, targetEmail);
    return res.json({ success: true, message: `Dispatched test email to ${targetEmail}`, results });
  } catch (err) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

// Real-Time Google Places Live Rank Scraper (100% Free Headless Engine)
let seoScraperModule = null;
function getSeoScraper() {
  if (!seoScraperModule) {
    seoScraperModule = require('./services/seoScraper');
  }
  return seoScraperModule;
}

app.post('/api/seo/live-rank-scan', async (req, res) => {
  try {
    const { keywords, targetBusinessName } = req.body;
    if (!keywords || !Array.isArray(keywords) || keywords.length === 0) {
      return res.status(400).json({ error: 'Keywords array is required' });
    }
    if (!targetBusinessName || !targetBusinessName.trim()) {
      return res.status(400).json({ error: 'Target business name is required' });
    }

    console.log(`[SEO Live Scraper] Starting real-time scan for "${targetBusinessName}" across ${keywords.length} keywords...`);
    const { scanBatchKeywords } = getSeoScraper();
    const results = await scanBatchKeywords({
      keywords,
      targetBusinessName,
      onProgress: (p) => {
        io.emit('seo_scan_progress', p);
      }
    });

    return res.json({ success: true, count: results.length, results });
  } catch (err) {
    console.error('[SEO Live Scraper] Error:', err);
    return res.status(500).json({ error: err.message });
  }
});

app.post('/api/seo/live-single-keyword', async (req, res) => {
  try {
    const { keyword, targetBusinessName } = req.body;
    if (!keyword || !targetBusinessName) {
      return res.status(400).json({ error: 'Keyword and targetBusinessName are required' });
    }
    const { scanSingleKeywordStandalone } = getSeoScraper();
    const result = await scanSingleKeywordStandalone(keyword, targetBusinessName);
    return res.json({ success: true, result });
  } catch (err) {
    console.error('[SEO Single Scraper] Error:', err);
    return res.status(500).json({ error: err.message });
  }
});

io.on('connection', (socket) => {
  // Real-Time Google Places Live Scan via WebSocket
  socket.on('start_live_seo_scan', async ({ keywords, targetBusinessName }) => {
    try {
      if (!keywords || !keywords.length || !targetBusinessName) return;
      console.log(`[Socket SEO] Live scan started for "${targetBusinessName}" (${keywords.length} keywords)`);
      const { scanBatchKeywords } = getSeoScraper();
      const results = await scanBatchKeywords({
        keywords,
        targetBusinessName,
        onProgress: (progressData) => {
          socket.emit('seo_scan_step', progressData);
        }
      });
      socket.emit('seo_scan_finished', { success: true, results });
    } catch (err) {
      socket.emit('seo_scan_error', { error: err.message });
    }
  });
  // Join a room for the logged-in user's email
  socket.on('join_user_room', (email) => {
    if (email) {
      const cleanEmail = email.trim().toLowerCase();
      socket.join(`user:${cleanEmail}`);
      if (canonicalEmail(cleanEmail) === MASTER_EMAIL) {
        KNOWN_USER_ALIASES.forEach(a => socket.join(`user:${a}`));
      }
    }
  });

  socket.on('sync_user_data_realtime', async (payload) => {
    if (!payload || !payload.email) return;
    const rawEmail = payload.email.trim().toLowerCase();
    const cleanEmail = canonicalEmail(rawEmail);

    let existingUser = null;
    try {
      if (mongoose.connection.readyState === 1) {
        existingUser = await User.findOne({ email: cleanEmail });
        if (!existingUser) {
          existingUser = await User.findOne({ email: { $regex: new RegExp(`^${cleanEmail}$`, 'i') } });
        }
      } else {
        existingUser = memoryUsers.find(u => u.email.toLowerCase() === cleanEmail);
      }
    } catch (e) {}

    const currentExpenses = existingUser?.expenses || [];
    let finalExpenses = currentExpenses;
    if (payload.isClearAllExpenses) {
      finalExpenses = [];
    } else if (Array.isArray(payload.expenses)) {
      finalExpenses = mergeExpenses(currentExpenses, payload.expenses, payload.deletedExpenseIds);
    }

    const updatedData = {
      reminders: (Array.isArray(payload.reminders) && payload.reminders.length > 0) ? payload.reminders : (existingUser?.reminders || DEFAULT_REMINDERS),
      snoozeMinutes: typeof payload.snoozeMinutes === 'number' ? payload.snoozeMinutes : (existingUser?.snoozeMinutes ?? 1),
      expenses: finalExpenses,
      monthlyBudget: typeof payload.monthlyBudget === 'number' ? payload.monthlyBudget : (existingUser?.monthlyBudget ?? 5000),
      updatedAt: new Date()
    };
    if (Array.isArray(payload.notes)) {
      updatedData.notes = payload.notes;
    } else if (existingUser?.notes) {
      updatedData.notes = existingUser.notes;
    }

    try {
      if (mongoose.connection.readyState === 1) {
        await User.findOneAndUpdate(
          { email: cleanEmail },
          { $set: updatedData },
          { upsert: true }
        );

        const isMasterOrAlias = KNOWN_USER_ALIASES.includes(cleanEmail) || cleanEmail === MASTER_EMAIL;
        if (isMasterOrAlias) {
          for (const alias of KNOWN_USER_ALIASES) {
            if (alias !== cleanEmail) {
              await User.findOneAndUpdate(
                { email: alias },
                { $set: { ...updatedData, email: alias } },
                { upsert: true }
              );
            }
          }
        }
      } else {
        let memUser = memoryUsers.find(u => u.email.toLowerCase() === cleanEmail);
        if (memUser) Object.assign(memUser, updatedData);
        else memoryUsers.push({ email: cleanEmail, ...updatedData });
      }
    } catch (e) {
      console.error("DB update error in socket:", e.message);
    }

    // Broadcast in real-time to other connected devices of this user & aliases
    const isMasterOrAliasBroadcast = KNOWN_USER_ALIASES.includes(cleanEmail) || cleanEmail === MASTER_EMAIL;
    const targetRooms = isMasterOrAliasBroadcast
      ? Array.from(new Set([`user:${rawEmail}`, `user:${cleanEmail}`, ...KNOWN_USER_ALIASES.map(a => `user:${a}`)]))
      : [`user:${rawEmail}`, `user:${cleanEmail}`];

    targetRooms.forEach(room => {
      socket.to(room).emit('user_data_synced', {
        email: cleanEmail,
        ...updatedData
      });
    });
  });

  socket.on('command_executed', async (data) => {
    try {
      await CommandLog.create(data);
    } catch (e) {}
  });

  socket.on('disconnect', () => {});
});

// Automated Background Watcher Routine Web Push Engine
// Delivers mobile PWA & desktop system push notifications right on time even when browser is closed!
let lastTriggeredMinuteStr = '';
setInterval(async () => {
  try {
    const now = new Date();
    const timeOptions = { timeZone: 'Asia/Kolkata', hour12: false, hour: '2-digit', minute: '2-digit' };
    const currentIstTime = now.toLocaleTimeString('en-GB', timeOptions); // "HH:MM"
    
    if (currentIstTime === lastTriggeredMinuteStr) return;
    lastTriggeredMinuteStr = currentIstTime;

    const todayIstDate = now.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }); // "YYYY-MM-DD"

    let users = [];
    if (mongoose.connection.readyState === 1) {
      users = await User.find({ 'reminders.0': { $exists: true } });
    } else {
      users = memoryUsers.filter(u => Array.isArray(u.reminders) && u.reminders.length > 0);
    }

    const normalizeTimeStr = (t) => {
      if (!t) return '';
      const parts = String(t).trim().split(':');
      if (parts.length < 2) return '';
      return `${parts[0].padStart(2, '0')}:${parts[1].slice(0, 2).padStart(2, '0')}`;
    };

    const processedCanonicalEmails = new Set();

    for (const u of users) {
      const cEmail = canonicalEmail(u.email);
      if (processedCanonicalEmails.has(cEmail)) continue;
      processedCanonicalEmails.add(cEmail);

      // Daily Routine Auto-Reset: Every morning/midnight, reset completed status so all daily routines trigger every day
      if (u.lastRoutineResetDate !== todayIstDate) {
        if (mongoose.connection.readyState === 1) {
          try {
            await User.updateMany(
              { email: { $in: [u.email, cEmail, ...KNOWN_USER_ALIASES] } },
              { $set: { "reminders.$[].completed": false, lastRoutineResetDate: todayIstDate } }
            );
          } catch (e) {}
        }
        u.reminders = (u.reminders || []).map(r => ({ ...r, completed: false }));
        u.lastRoutineResetDate = todayIstDate;
      }

      const activeReminders = (u.reminders || []).filter(r => r && !r.completed && normalizeTimeStr(r.time) === currentIstTime);
      for (const rem of activeReminders) {
        console.log(`[Watcher Push Ticker] Triggering routine push for ${u.email}: "${rem.task}" at ${rem.time}`);
        
        // Mark as completed for today across alias accounts so it does not re-trigger this minute
        if (mongoose.connection.readyState === 1) {
          try {
            await User.updateMany(
              { email: { $in: [u.email, cEmail, ...KNOWN_USER_ALIASES] }, "reminders.time": rem.time },
              { $set: { "reminders.$.completed": true, "reminders.$.lastTriggeredDate": todayIstDate } }
            );
          } catch (e) {}
        }
        rem.completed = true;

        // 1. Send Native Web Push to all devices (Windows & Android, across all Chrome profiles/accounts)
        await sendPushToUser(u.email, {
          title: `⏰ Reminder Alert: ${rem.task}`,
          body: `Scheduled for ${rem.time} IST. Tap to view & play voice alert.`,
          icon: '/icon-192.png',
          badge: '/icon-192.png',
          url: `/?reminder=${encodeURIComponent(rem.task)}&time=${encodeURIComponent(rem.time)}`,
          tag: `shadow-watcher-${rem.time}-${todayIstDate}`,
          task: rem.task,
          time: rem.time
        });

        // 2. Broadcast Real-time Socket.IO event to all connected tabs/accounts
        const targetRooms = Array.from(new Set([u.email.toLowerCase(), cEmail.toLowerCase(), ...KNOWN_USER_ALIASES.map(a => a.toLowerCase())]));
        for (const roomEmail of targetRooms) {
          io.to(`user:${roomEmail}`).emit('reminder_triggered', {
            task: rem.task,
            time: rem.time,
            completed: true
          });
        }

        // 3. Send Instant Telegram Alert (Only when Telegram Bot is enabled)
        if (TELEGRAM_BOT_ENABLED && telegramBot && telegramBot.sendAlert) {
          const tgId = u.telegramChatId || '1418347247';
          if (tgId) {
            telegramBot.sendAlert(tgId, `⏰ <b>SHADOW REMINDER ALERT</b>\n\n📌 <b>Task:</b> ${rem.task}\n🕒 <b>Time:</b> ${rem.time} IST\n\n<i>Tap system notification or open app to view!</i>`);
          }
        }
      }
    }
  } catch (err) {
    console.error("[Watcher Push Ticker Error]:", err.message);
  }
}, 30000);

// =========================================================================
// TELEGRAM PERSONAL SCHEDULED PHOTO / VIDEO / TEXT DISPATCHER (Safe & Free)
// =========================================================================
app.get('/api/health', (req, res) => {
  return res.json({
    ok: true,
    uptime: Math.round(process.uptime()),
    dbReady: mongoose.connection.readyState === 1,
    telegramConfigured: Boolean(process.env.TELEGRAM_BOT_TOKEN)
  });
});

// Safe CORS-free Image Fetcher for Google / Online Drag-and-Drop -> Custom JPG Renamer
app.get('/api/tools/fetch-image', async (req, res) => {
  try {
    const rawUrl = String(req.query.url || '').trim();
    if (!rawUrl) return res.status(400).json({ success: false, error: 'Image URL is required.' });

    let parsed;
    try {
      parsed = new URL(rawUrl);
    } catch {
      return res.status(400).json({ success: false, error: 'Invalid image URL.' });
    }

    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return res.status(400).json({ success: false, error: 'Only HTTP/HTTPS image URLs are allowed.' });
    }

    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '0.0.0.0' ||
      host === '::1' ||
      /^10\./.test(host) ||
      /^192\.168\./.test(host) ||
      /^169\.254\./.test(host) ||
      /^172\.(1[6-9]|2[0-9]|3[01])\./.test(host)
    ) {
      return res.status(403).json({ success: false, error: 'Private network URLs are not allowed.' });
    }

    const imgRes = await fetch(parsed.toString(), {
      signal: AbortSignal.timeout(15000),
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
        'Accept': 'image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8'
      }
    });

    if (!imgRes.ok) {
      return res.status(502).json({ success: false, error: `Could not fetch image (HTTP ${imgRes.status}).` });
    }

    const contentType = (imgRes.headers.get('content-type') || '').toLowerCase();
    if (!contentType.startsWith('image/')) {
      return res.status(400).json({ success: false, error: 'URL did not return an image.' });
    }

    const arrBuf = await imgRes.arrayBuffer();
    if (arrBuf.byteLength > 15 * 1024 * 1024) {
      return res.status(413).json({ success: false, error: 'Image exceeds 15 MB limit.' });
    }

    const base64 = Buffer.from(arrBuf).toString('base64');
    return res.json({
      success: true,
      mime: contentType.split(';')[0],
      dataUrl: `data:${contentType.split(';')[0]};base64,${base64}`
    });
  } catch (err) {
    return res.status(500).json({ success: false, error: err.message || 'Image fetch failed' });
  }
});

async function resolveNumericChatId(rawChatId, botToken, fallbackUserDoc = null) {
  const raw = String(rawChatId || '').trim();
  if (/^-?\d+$/.test(raw)) return raw;

  const cleanUsername = raw.replace(/^@/, '').trim().toLowerCase();
  if (cleanUsername && mongoose.connection.readyState === 1) {
    try {
      const matchedUser = await User.findOne({
        telegramUsername: new RegExp(`^${cleanUsername.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i'),
        telegramChatId: { $regex: /^-?\d+$/ }
      }).lean();
      if (matchedUser?.telegramChatId) return String(matchedUser.telegramChatId).trim();
    } catch {}
  }

  // Try Telegram getUpdates if the user sent /start to this bot recently
  if (cleanUsername && botToken) {
    try {
      const updRes = await fetch(`https://api.telegram.org/bot${botToken}/getUpdates?limit=30`);
      const updData = await updRes.json();
      if (updData?.ok && Array.isArray(updData.result)) {
        for (let i = updData.result.length - 1; i >= 0; i--) {
          const msg = updData.result[i]?.message;
          const uname = (msg?.from?.username || msg?.chat?.username || '').toLowerCase();
          if (uname === cleanUsername && msg?.chat?.id) {
            return String(msg.chat.id);
          }
        }
      }
    } catch {}
  }

  if (fallbackUserDoc?.telegramChatId && /^-?\d+$/.test(String(fallbackUserDoc.telegramChatId).trim())) {
    return String(fallbackUserDoc.telegramChatId).trim();
  }
  return '1418347247';
}

async function resolveTelegramSettings(userEmail) {
  const email = canonicalEmail(userEmail || MASTER_EMAIL);
  let cfg = null;
  if (mongoose.connection.readyState === 1) {
    cfg = await TelegramConfig.findOne({ userEmail: email }).lean();
  }
  const userDoc = mongoose.connection.readyState === 1
    ? await User.findOne({ email }).lean().catch(() => null)
    : null;

  const botToken = (cfg?.customBotToken || process.env.TELEGRAM_BOT_TOKEN || '').trim();
  const chatId = await resolveNumericChatId(cfg?.chatId || userDoc?.telegramChatId || '1418347247', botToken, userDoc);
  const senderName = String(cfg?.senderName || '').trim();
  return { email, botToken, chatId, senderName, usingCustomToken: Boolean(cfg?.customBotToken) };
}

app.get('/api/telegram/config', async (req, res) => {
  try {
    const settings = await resolveTelegramSettings(req.query.email);
    const botInfo = settings.botToken ? await getBotInfo(settings.botToken) : null;
    return res.json({
      success: true,
      connected: Boolean(settings.botToken && settings.chatId && botInfo),
      chatId: settings.chatId,
      senderName: settings.senderName,
      usingCustomToken: settings.usingCustomToken,
      botName: botInfo?.firstName || '',
      botUsername: botInfo?.username || ''
    });
  } catch (err) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

app.post('/api/telegram/config', async (req, res) => {
  try {
    if (mongoose.connection.readyState !== 1) {
      return res.status(503).json({ success: false, error: 'Database connecting. Please retry.' });
    }
    const email = canonicalEmail(req.body?.email || MASTER_EMAIL);
    const rawChatId = String(req.body?.chatId || '').trim();
    const senderName = String(req.body?.senderName || '').trim();
    const customBotToken = req.body?.customBotToken !== undefined ? String(req.body.customBotToken).trim() : undefined;

    const existing = await TelegramConfig.findOne({ userEmail: email });
    const nextToken = customBotToken !== undefined ? customBotToken : (existing?.customBotToken || '');
    const effectiveToken = nextToken || process.env.TELEGRAM_BOT_TOKEN || '';
    const userDoc = await User.findOne({ email }).lean().catch(() => null);
    const resolvedChatId = rawChatId ? await resolveNumericChatId(rawChatId, effectiveToken, userDoc) : '';

    if (effectiveToken && senderName) {
      try {
        await updateBotDisplayName(effectiveToken, senderName);
      } catch (nameErr) {
        console.warn('[Telegram setMyName notice]:', nameErr.message);
      }
    }

    const updated = await TelegramConfig.findOneAndUpdate(
      { userEmail: email },
      {
        $set: {
          userEmail: email,
          ...(resolvedChatId ? { chatId: resolvedChatId } : {}),
          senderName,
          ...(customBotToken !== undefined ? { customBotToken } : {}),
          updatedAt: new Date()
        }
      },
      { upsert: true, returnDocument: 'after' }
    );

    const botInfo = effectiveToken ? await getBotInfo(effectiveToken) : null;
    return res.json({
      success: true,
      connected: Boolean(effectiveToken && (updated.chatId || '1418347247') && botInfo),
      chatId: updated.chatId || '1418347247',
      senderName: updated.senderName || '',
      usingCustomToken: Boolean(updated.customBotToken),
      botName: botInfo?.firstName || '',
      botUsername: botInfo?.username || ''
    });
  } catch (err) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

function computeNextRunDate(scheduleType, manualRunAt) {
  const nowMs = Date.now();
  if (scheduleType === 'every_min') return new Date(nowMs + 60 * 1000);
  if (scheduleType === 'every_hour') return new Date(nowMs + 60 * 60 * 1000);
  if (scheduleType === 'every_day') return new Date(nowMs + 24 * 60 * 60 * 1000);
  if (scheduleType === 'manual' && manualRunAt) {
    const parsed = new Date(manualRunAt);
    if (!isNaN(parsed.getTime())) return parsed;
  }
  return new Date(nowMs + 60 * 1000);
}

app.get('/api/telegram/schedules', async (req, res) => {
  try {
    if (mongoose.connection.readyState !== 1) {
      return res.json({ success: true, items: [], summary: { total: 0, pending: 0, sent: 0, failed: 0 } });
    }
    const email = canonicalEmail(req.query.email || MASTER_EMAIL);
    const items = await TelegramSchedule.find({ userEmail: email })
      .sort({ createdAt: -1 })
      .limit(500)
      .lean();
    const summary = {
      total: items.length,
      pending: items.filter((i) => i.status === 'pending' || i.status === 'processing').length,
      sent: items.filter((i) => i.status === 'sent').length,
      done: items.filter((i) => i.status === 'done').length,
      failed: items.filter((i) => i.status === 'failed').length
    };
    return res.json({ success: true, items, summary });
  } catch (err) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

app.post('/api/telegram/schedule', async (req, res) => {
  try {
    if (mongoose.connection.readyState !== 1) {
      return res.status(503).json({ success: false, error: 'Database connecting. Please retry in a second.' });
    }
    const {
      email,
      type = 'camera',
      text = '',
      mediaBase64 = '',
      mediaMime = '',
      mediaName = '',
      targetChatId = '',
      senderName = '',
      scheduleType = 'manual',
      sendMode = 'once',
      manualRunAt = null,
      sendImmediately = false
    } = req.body || {};

    if (!String(text || '').trim() && !mediaBase64) {
      return res.status(400).json({ success: false, error: 'Please capture/upload media or write text.' });
    }

    if (mediaBase64 && mediaBase64.length > 16 * 1024 * 1024) {
      return res.status(413).json({ success: false, error: 'Media too large. Please keep under 12 MB.' });
    }

    const cleanEmail = canonicalEmail(email || MASTER_EMAIL);
    const settings = await resolveTelegramSettings(cleanEmail);
    const resolvedTargetChatId = targetChatId
      ? await resolveNumericChatId(targetChatId, settings.botToken)
      : settings.chatId;
    const effectiveMode = scheduleType === 'manual' ? 'once' : (sendMode === 'repeat' ? 'repeat' : 'once');
    const nextRunAt = sendImmediately ? new Date() : computeNextRunDate(scheduleType, manualRunAt);

    const doc = await TelegramSchedule.create({
      userEmail: cleanEmail,
      type,
      text: String(text || '').trim(),
      mediaBase64: mediaBase64 || '',
      mediaMime: mediaMime || '',
      mediaName: mediaName || '',
      targetChatId: resolvedTargetChatId,
      senderName: String(senderName || '').trim(),
      scheduleType,
      sendMode: effectiveMode,
      nextRunAt,
      status: 'pending'
    });

    io.emit('telegram_schedule_updated', { action: 'created', id: doc._id });
    return res.json({ success: true, item: doc });
  } catch (err) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

app.post('/api/telegram/schedule/:id/send-now', async (req, res) => {
  try {
    const job = await TelegramSchedule.findById(req.params.id);
    if (!job) return res.status(404).json({ success: false, error: 'Scheduled item not found.' });

    const settings = await resolveTelegramSettings(job.userEmail);
    const numericChatId = await resolveNumericChatId(job.targetChatId || settings.chatId, settings.botToken);
    const tgResult = await sendTelegramPersonalMessage({
      botToken: settings.botToken,
      chatId: numericChatId,
      text: job.text,
      mediaBase64: job.mediaBase64,
      mediaMime: job.mediaMime,
      mediaName: job.mediaName,
      senderName: job.senderName || settings.senderName
    });

    job.sentCount = (job.sentCount || 0) + 1;
    job.consecutiveErrors = 0;
    job.lastSentAt = new Date();
    job.lastError = '';
    if (tgResult?.message_id) {
      job.telegramMessageIds = [...(job.telegramMessageIds || []), tgResult.message_id].slice(-50);
    }
    if (job.sendMode === 'once' || job.scheduleType === 'manual') {
      job.status = 'sent';
    } else {
      job.nextRunAt = computeNextRunDate(job.scheduleType);
      job.status = 'pending';
    }
    await job.save();
    io.emit('telegram_schedule_updated', { action: 'sent', id: job._id });
    return res.json({ success: true, item: job });
  } catch (err) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

app.post('/api/telegram/schedule/:id/done', async (req, res) => {
  try {
    const updated = await TelegramSchedule.findByIdAndUpdate(
      req.params.id,
      { $set: { status: 'done', doneAt: new Date(), lockedAt: null, lastError: '' } },
      { returnDocument: 'after' }
    );
    if (!updated) return res.status(404).json({ success: false, error: 'Scheduled item not found.' });
    io.emit('telegram_schedule_updated', { action: 'done', id: updated._id });
    return res.json({ success: true, item: updated });
  } catch (err) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

app.delete('/api/telegram/schedule/:id', async (req, res) => {
  try {
    await TelegramSchedule.findByIdAndDelete(req.params.id);
    io.emit('telegram_schedule_updated', { action: 'deleted', id: req.params.id });
    return res.json({ success: true });
  } catch (err) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

// Atomic 10-second Telegram Personal Message Dispatcher (Prevents duplicates)
let tgTickerRunning = false;
setInterval(async () => {
  if (tgTickerRunning) return;
  if (mongoose.connection.readyState !== 1) return;

  tgTickerRunning = true;
  try {
    const now = new Date();
    await TelegramSchedule.updateMany(
      { status: 'processing', lockedAt: { $lt: new Date(now.getTime() - 120000) } },
      { $set: { status: 'pending', lockedAt: null } }
    );

    for (let i = 0; i < 5; i++) {
      const job = await TelegramSchedule.findOneAndUpdate(
        { status: 'pending', nextRunAt: { $lte: now } },
        { $set: { status: 'processing', lockedAt: new Date() } },
        { sort: { nextRunAt: 1 }, returnDocument: 'after' }
      );
      if (!job) break;

      try {
        const settings = await resolveTelegramSettings(job.userEmail);
        const numericChatId = await resolveNumericChatId(job.targetChatId || settings.chatId, settings.botToken);
        const tgResult = await sendTelegramPersonalMessage({
          botToken: settings.botToken,
          chatId: numericChatId,
          text: job.text,
          mediaBase64: job.mediaBase64,
          mediaMime: job.mediaMime,
          mediaName: job.mediaName,
          senderName: job.senderName || settings.senderName
        });

        const sentAt = new Date();
        const isOneTime = job.sendMode === 'once' || job.scheduleType === 'manual';
        const updatePayload = {
          $set: {
            status: isOneTime ? 'sent' : 'pending',
            nextRunAt: isOneTime ? job.nextRunAt : computeNextRunDate(job.scheduleType),
            lockedAt: null,
            lastSentAt: sentAt,
            consecutiveErrors: 0,
            lastError: ''
          },
          $inc: { sentCount: 1 }
        };
        if (tgResult?.message_id) {
          updatePayload.$push = { telegramMessageIds: { $each: [tgResult.message_id], $slice: -50 } };
        }
        await TelegramSchedule.updateOne({ _id: job._id }, updatePayload);
        console.log(`[Telegram Schedule Dispatcher] Sent personal message job ${job._id} (${job.scheduleType}, mode=${job.sendMode})`);
        io.emit('telegram_schedule_updated', { action: 'sent', id: job._id });
      } catch (sendErr) {
        console.warn(`[Telegram Schedule Dispatcher] Error for job ${job._id}:`, sendErr.message);
        const nextErrors = (job.consecutiveErrors || 0) + 1;
        const isRepeat = job.sendMode === 'repeat';
        // Never kill repeating jobs on transient network glitches ('fetch failed'); retry in 30s!
        const shouldRetry = isRepeat || nextErrors < 5;
        await TelegramSchedule.updateOne(
          { _id: job._id },
          {
            $set: {
              status: shouldRetry ? 'pending' : 'failed',
              nextRunAt: shouldRetry ? new Date(Date.now() + 30 * 1000) : job.nextRunAt,
              lockedAt: null,
              consecutiveErrors: nextErrors,
              lastError: sendErr.message
            }
          }
        );
        io.emit('telegram_schedule_updated', { action: shouldRetry ? 'retry' : 'failed', id: job._id });
      }

      await new Promise((r) => setTimeout(r, 1200));
    }
  } catch (err) {
    console.warn('[Telegram Schedule Loop Error]:', err.message);
  } finally {
    tgTickerRunning = false;
  }
}, 10000);

// Lightweight "Done" Reply Listener (Stops repeating schedules when user replies "Done" in Telegram)
const tgReplyOffsets = new Map();
let tgReplyPolling = false;
setInterval(async () => {
  if (tgReplyPolling) return;
  if (mongoose.connection.readyState !== 1) return;
  tgReplyPolling = true;
  try {
    const tokens = new Set();
    if (process.env.TELEGRAM_BOT_TOKEN) tokens.add(process.env.TELEGRAM_BOT_TOKEN.trim());
    const cfgs = await TelegramConfig.find({ customBotToken: { $exists: true, $ne: '' } }).lean().catch(() => []);
    cfgs.forEach((c) => { if (c.customBotToken) tokens.add(c.customBotToken.trim()); });

    for (const token of tokens) {
      try {
        const offset = tgReplyOffsets.get(token) || 0;
        const res = await fetch(`https://api.telegram.org/bot${token}/getUpdates?offset=${offset}&timeout=0&allowed_updates=${encodeURIComponent('["message"]')}`, {
          signal: AbortSignal.timeout(10000)
        });
        const data = await res.json();
        if (!data?.ok || !Array.isArray(data.result) || data.result.length === 0) continue;

        let maxId = offset;
        for (const upd of data.result) {
          maxId = Math.max(maxId, upd.update_id + 1);
          const msg = upd.message;
          if (!msg || !msg.text) continue;

          const txt = msg.text.trim().toLowerCase();
          const isDoneCmd = txt === 'done' || txt === '/done' || txt === 'stop' || txt === '✅' || txt.startsWith('done ');
          if (!isDoneCmd) continue;

          const chatIdStr = String(msg.chat?.id || '');
          const replyToMsgId = msg.reply_to_message?.message_id;
          let targetJob = null;

          if (replyToMsgId) {
            targetJob = await TelegramSchedule.findOneAndUpdate(
              { telegramMessageIds: replyToMsgId, status: { $ne: 'done' } },
              { $set: { status: 'done', doneAt: new Date(), lockedAt: null, lastError: '' } },
              { returnDocument: 'after' }
            );
          }

          if (!targetJob && chatIdStr) {
            targetJob = await TelegramSchedule.findOneAndUpdate(
              {
                $or: [{ targetChatId: chatIdStr }, { targetChatId: '' }],
                status: { $in: ['pending', 'processing', 'sent'] }
              },
              { $set: { status: 'done', doneAt: new Date(), lockedAt: null, lastError: '' } },
              { sort: { lastSentAt: -1, createdAt: -1 }, returnDocument: 'after' }
            );
          }

          if (targetJob) {
            console.log(`[Telegram Done Reply] Marked job ${targetJob._id} as DONE via Telegram reply.`);
            io.emit('telegram_schedule_updated', { action: 'done', id: targetJob._id });
            await sendTelegramPersonalMessage({
              botToken: token,
              chatId: chatIdStr,
              text: `✅ Marked as Done & stopped!\n"${(targetJob.text || targetJob.mediaName || 'Reminder').slice(0, 60)}" moved to Done History.`
            }).catch(() => {});
          }
        }
        tgReplyOffsets.set(token, maxId);
      } catch {}
    }
  } catch {} finally {
    tgReplyPolling = false;
  }
}, 5000);

const PORT = process.env.PORT || 5001;
server.listen(PORT, () => {
  console.log(`Shadow Backend running on port ${PORT}`);
});
