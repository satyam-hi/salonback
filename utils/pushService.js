import * as webPush from "web-push";
import PushSubscription from "../models/pushSubscriptionModel.js";

let vapidConfigured = false;
let lastKeyFingerprint = "";

export const isPushConfigured = () => {
  const publicKey = process.env.VAPID_PUBLIC_KEY?.trim();
  const privateKey = process.env.VAPID_PRIVATE_KEY?.trim();
  return Boolean(publicKey && privateKey);
};

export const getPublicVapidKey = () => {
  return process.env.VAPID_PUBLIC_KEY?.trim() || "";
};

const ensureVapidConfigured = () => {
  const publicKey = process.env.VAPID_PUBLIC_KEY?.trim();
  const privateKey = process.env.VAPID_PRIVATE_KEY?.trim();
  const subject =
    process.env.VAPID_SUBJECT?.trim() ||
    (process.env.SUPERADMIN_EMAIL ? `mailto:${process.env.SUPERADMIN_EMAIL.trim()}` : "mailto:admin@example.com");

  if (!publicKey || !privateKey) {
    return false;
  }

  const fingerprint = `${publicKey}:${privateKey}:${subject}`;
  if (!vapidConfigured || lastKeyFingerprint !== fingerprint) {
    webPush.setVapidDetails(subject, publicKey, privateKey);
    vapidConfigured = true;
    lastKeyFingerprint = fingerprint;
  }
  return true;
};

/**
 * Sends a Web Push notification to all active subscribed devices for a specific user.
 * Automatically removes expired/invalid subscriptions (HTTP 404 or 410).
 */
export const sendPushToUser = async ({
  userRole,
  userId,
  title,
  body,
  url = "/",
  tag = "",
  data = {},
}) => {
  if (!ensureVapidConfigured()) {
    return { sent: 0, failed: 0, removed: 0, skipped: true, reason: "VAPID keys not configured" };
  }

  if (!userRole || !userId || !["customer", "partner"].includes(userRole)) {
    return { sent: 0, failed: 0, removed: 0, skipped: true, reason: "Invalid recipient" };
  }

  const subscriptions = await PushSubscription.find({
    userRole,
    userId,
    isActive: true,
  }).lean();

  if (!subscriptions.length) {
    return { sent: 0, failed: 0, removed: 0, skipped: true, reason: "No active subscriptions" };
  }

  const payload = JSON.stringify({
    title,
    body,
    url,
    tag: tag || `${userRole}-${Date.now()}`,
    icon: "/favicon.ico",
    badge: "/favicon.ico",
    timestamp: Date.now(),
    data: {
      url,
      ...data,
    },
  });

  let sent = 0;
  let failed = 0;
  let removed = 0;

  await Promise.allSettled(
    subscriptions.map(async (sub) => {
      try {
        await webPush.sendNotification(
          {
            endpoint: sub.endpoint,
            keys: {
              p256dh: sub.keys.p256dh,
              auth: sub.keys.auth,
            },
          },
          payload,
          { TTL: 86400 } // Keep undelivered notification up to 24h for offline devices
        );
        sent += 1;
        await PushSubscription.updateOne(
          { _id: sub._id },
          {
            $set: {
              lastSuccessAt: new Date(),
              failureCount: 0,
              failureReason: "",
            },
          }
        );
      } catch (err) {
        const statusCode = err?.statusCode;
        // 404 Not Found or 410 Gone means subscription expired or revoked -> auto remove
        if (statusCode === 404 || statusCode === 410) {
          removed += 1;
          await PushSubscription.deleteOne({ _id: sub._id });
        } else {
          failed += 1;
          const nextFailures = (sub.failureCount || 0) + 1;
          await PushSubscription.updateOne(
            { _id: sub._id },
            {
              $set: {
                lastFailureAt: new Date(),
                failureReason: err?.body || err?.message || `HTTP ${statusCode || "ERR"}`,
                failureCount: nextFailures,
                ...(nextFailures >= 5 ? { isActive: false } : {}),
              },
            }
          );
        }
      }
    })
  );

  return { sent, failed, removed, totalSubscriptions: subscriptions.length };
};
