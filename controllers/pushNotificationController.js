import PushSubscription from "../models/pushSubscriptionModel.js";
import { makeId } from "../utils/salonHelpers.js";
import { getPublicVapidKey, isPushConfigured, sendPushToUser } from "../utils/pushService.js";

const getAuthenticatedActor = (req) => {
  if (req.provider?.id) {
    return { userRole: "partner", userId: req.provider.id };
  }
  if (req.user?.id) {
    return { userRole: "customer", userId: req.user.id };
  }
  return null;
};

// Public: returns ONLY the public VAPID key (never private key)
export const getVapidPublicKey = async (req, res) => {
  return res.status(200).json({
    success: true,
    enabled: isPushConfigured(),
    publicKey: getPublicVapidKey(),
  });
};

// Authenticated Customer/Partner: save or update browser push subscription for current device
export const subscribePush = async (req, res) => {
  try {
    const actor = getAuthenticatedActor(req);
    if (!actor) {
      return res.status(401).json({ success: false, message: "Authentication required" });
    }

    const { subscription, deviceLabel = "" } = req.body;
    const endpoint = subscription?.endpoint?.trim();
    const p256dh = subscription?.keys?.p256dh?.trim();
    const auth = subscription?.keys?.auth?.trim();

    if (!endpoint || !p256dh || !auth) {
      return res.status(400).json({
        success: false,
        message: "Valid push subscription object (endpoint, keys.p256dh, keys.auth) is required",
      });
    }

    const userAgent = String(req.headers["user-agent"] || "").slice(0, 300);

    // Upsert by unique endpoint so switching accounts on the same browser re-assigns ownership safely
    const doc = await PushSubscription.findOneAndUpdate(
      { endpoint },
      {
        $set: {
          userRole: actor.userRole,
          userId: actor.userId,
          keys: { p256dh, auth },
          expirationTime: subscription.expirationTime ?? null,
          userAgent,
          deviceLabel: String(deviceLabel || "").slice(0, 100),
          isActive: true,
          failureCount: 0,
          failureReason: "",
        },
        $setOnInsert: {
          subscriptionId: makeId("PSUB"),
        },
      },
      { upsert: true, new: true }
    );

    const activeCount = await PushSubscription.countDocuments({
      userRole: actor.userRole,
      userId: actor.userId,
      isActive: true,
    });

    return res.status(200).json({
      success: true,
      message: "Push notifications enabled on this device",
      subscriptionId: doc.subscriptionId,
      activeDevices: activeCount,
    });
  } catch (error) {
    console.error("subscribePush error:", error);
    return res.status(500).json({ success: false, message: error.message });
  }
};

// Authenticated Customer/Partner: remove a specific endpoint (or all own subscriptions)
export const unsubscribePush = async (req, res) => {
  try {
    const actor = getAuthenticatedActor(req);
    if (!actor) {
      return res.status(401).json({ success: false, message: "Authentication required" });
    }

    const endpoint = req.body?.endpoint?.trim();
    let result;
    if (endpoint) {
      // Scoped to authenticated owner so users can never delete someone else's subscription
      result = await PushSubscription.deleteOne({
        endpoint,
        userRole: actor.userRole,
        userId: actor.userId,
      });
    } else {
      result = await PushSubscription.deleteMany({
        userRole: actor.userRole,
        userId: actor.userId,
      });
    }

    return res.status(200).json({
      success: true,
      message: "Push notifications disabled",
      removedCount: result.deletedCount || 0,
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

// Authenticated Customer/Partner: check active subscription status for own account
export const getMyPushStatus = async (req, res) => {
  try {
    const actor = getAuthenticatedActor(req);
    if (!actor) {
      return res.status(401).json({ success: false, message: "Authentication required" });
    }

    const endpoint = req.query.endpoint?.trim();
    const [activeDevices, thisDevice] = await Promise.all([
      PushSubscription.countDocuments({
        userRole: actor.userRole,
        userId: actor.userId,
        isActive: true,
      }),
      endpoint
        ? PushSubscription.findOne({
            endpoint,
            userRole: actor.userRole,
            userId: actor.userId,
            isActive: true,
          })
            .select("subscriptionId deviceLabel lastSuccessAt createdAt")
            .lean()
        : null,
    ]);

    return res.status(200).json({
      success: true,
      configured: isPushConfigured(),
      activeDevices,
      subscribedOnThisDevice: Boolean(thisDevice),
      subscription: thisDevice || null,
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

// Authenticated Customer/Partner: send a self-test push notification
export const sendTestPush = async (req, res) => {
  try {
    const actor = getAuthenticatedActor(req);
    if (!actor) {
      return res.status(401).json({ success: false, message: "Authentication required" });
    }

    const url = actor.userRole === "partner" ? "/partner/orders" : "/customer";
    const result = await sendPushToUser({
      userRole: actor.userRole,
      userId: actor.userId,
      title: "Notifications Are Working!",
      body: "You will receive instant booking updates even when the website is closed.",
      url,
      tag: `TEST-${actor.userId}`,
      data: { type: "test" },
    });

    if (result.skipped) {
      return res.status(400).json({
        success: false,
        message: result.reason || "Push notification could not be sent",
        result,
      });
    }

    return res.status(200).json({
      success: result.sent > 0,
      message:
        result.sent > 0
          ? `Test notification sent to ${result.sent} device(s).`
          : "No active device received the test notification.",
      result,
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};
