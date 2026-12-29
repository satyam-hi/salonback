import PlatformSettings from "../models/platformSettingsModel.js";
import PartnerAvailability from "../models/partnerAvailabilityModel.js";
import PartnerPointsTransaction from "../models/partnerPointsTransactionModel.js";
import PartnerSalesLedger from "../models/partnerSalesLedgerModel.js";
import CommissionPayment from "../models/commissionPaymentModel.js";
import SlotLock from "../models/slotLockModel.js";
import Notification from "../models/notificationModel.js";
import Sprovider from "../models/providerModel.js";
import { sendPushToUser } from "./pushService.js";
import crypto from "crypto";

export const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

export const makeId = (prefix) =>
  `${prefix}-${Date.now()}-${crypto.randomBytes(3).toString("hex").toUpperCase()}`;

// Default IST (+05:30 = 330 minutes). Override with PLATFORM_TZ_OFFSET_MINUTES if needed.
const getTzOffsetMinutes = () => {
  const envVal = process.env.PLATFORM_TZ_OFFSET_MINUTES;
  if (envVal !== undefined && envVal !== "" && !Number.isNaN(Number(envVal))) {
    return Number(envVal);
  }
  return 330; // Asia/Kolkata
};

// Returns shifted Date whose UTC fields represent local platform wall-clock time
const toPlatformLocal = (date = new Date()) => {
  const offsetMs = getTzOffsetMinutes() * 60 * 1000;
  return new Date(date.getTime() + offsetMs);
};

export const formatDateKey = (date = new Date()) => {
  const local = toPlatformLocal(date);
  const y = local.getUTCFullYear();
  const m = String(local.getUTCMonth() + 1).padStart(2, "0");
  const d = String(local.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
};

export const getDayOfWeekFromDateKey = (dateKey) => {
  const [y, m, d] = dateKey.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
};

export const getAllowedBookingDates = (bookingWindowDays = 1, now = new Date()) => {
  const dates = [];
  const local = toPlatformLocal(now);
  const baseUtc = Date.UTC(
    local.getUTCFullYear(),
    local.getUTCMonth(),
    local.getUTCDate()
  );
  for (let i = 0; i <= bookingWindowDays; i++) {
    const dt = new Date(baseUtc + i * 24 * 60 * 60 * 1000);
    const y = dt.getUTCFullYear();
    const m = String(dt.getUTCMonth() + 1).padStart(2, "0");
    const d = String(dt.getUTCDate()).padStart(2, "0");
    dates.push(`${y}-${m}-${d}`);
  }
  return dates;
};

export const timeToMinutes = (timeStr) => {
  if (!timeStr || typeof timeStr !== "string" || !/^\d{2}:\d{2}$/.test(timeStr)) {
    return null;
  }
  const [h, m] = timeStr.split(":").map(Number);
  if (h < 0 || h > 23 || m < 0 || m > 59) return null;
  return h * 60 + m;
};

export const minutesToTime = (totalMinutes) => {
  const h = Math.floor(totalMinutes / 60);
  const m = totalMinutes % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
};

// Converts platform-local "YYYY-MM-DD" + "HH:mm" to real UTC Date object
export const buildDateTime = (dateKey, timeStr) => {
  const [y, m, d] = dateKey.split("-").map(Number);
  const [hh, mm] = timeStr.split(":").map(Number);
  const offsetMs = getTzOffsetMinutes() * 60 * 1000;
  const localAsUtc = Date.UTC(y, m - 1, d, hh, mm, 0, 0);
  return new Date(localAsUtc - offsetMs);
};

// Singleton platform settings
export const getPlatformSettings = async () => {
  let settings = await PlatformSettings.findOne({ key: "default" });
  if (!settings) {
    settings = await PlatformSettings.create({ key: "default" });
  }
  return settings;
};

// Customer-facing markup pricing calculation (NEVER mutates original partnerPrice)
export const calculateServicePricing = (partnerPrice, markupPercent = 10) => {
  const original = round2(Number(partnerPrice));
  const pct = round2(Number(markupPercent));
  const markupAmount = round2((original * pct) / 100);
  const finalPrice = round2(original + markupAmount);
  return {
    partnerPrice: original,
    markupPercent: pct,
    markupAmount,
    finalPrice,
  };
};

// Get or create default availability for a partner
export const getOrCreateAvailability = async (sprovid, settings = null) => {
  let avail = await PartnerAvailability.findOne({ sprovid });
  if (!avail) {
    const plat = settings || (await getPlatformSettings());
    avail = await PartnerAvailability.create({
      sprovid,
      workingDays: [0, 1, 2, 3, 4, 5, 6],
      openingTime: "09:00",
      closingTime: "21:00",
      slotIntervalMinutes: 30,
      breakTimes: [],
      unavailableDates: [],
      minAdvanceMinutes: Math.max(15, plat.defaultMinAdvanceMinutes || 15),
      customSlots: [],
    });
  }
  return avail;
};

const rangesOverlap = (s1, e1, s2, e2) => s1 < e2 && s2 < e1;

// Dynamic slot calculator enforcing working hours, breaks, unavailable dates,
// service duration, min advance booking time, and existing active bookings.
export const calculateAvailableSlots = ({
  availability,
  serviceDurationMinutes,
  dateKey,
  existingAppointments = [],
  settings,
  now = new Date(),
}) => {
  const bookingWindowDays = settings?.bookingWindowDays ?? 1;
  const allowedDates = getAllowedBookingDates(bookingWindowDays, now);
  if (!allowedDates.includes(dateKey)) {
    return {
      date: dateKey,
      allowedDates,
      isAvailableDay: false,
      reason:
        bookingWindowDays === 1
          ? "Appointments can only be booked for today or tomorrow."
          : `Appointments can only be booked within the next ${bookingWindowDays + 1} days.`,
      slots: [],
    };
  }

  if (availability.unavailableDates?.includes(dateKey)) {
    return {
      date: dateKey,
      allowedDates,
      isAvailableDay: false,
      reason: "Partner is unavailable on this date.",
      slots: [],
    };
  }

  const dayOfWeek = getDayOfWeekFromDateKey(dateKey);
  if (!availability.workingDays?.includes(dayOfWeek)) {
    return {
      date: dateKey,
      allowedDates,
      isAvailableDay: false,
      reason: "Partner does not work on this day of the week.",
      slots: [],
    };
  }

  const openMin = timeToMinutes(availability.openingTime);
  const closeMin = timeToMinutes(availability.closingTime);
  const interval = Math.max(15, Number(availability.slotIntervalMinutes) || 30);
  const duration = Math.max(5, Number(serviceDurationMinutes) || 30);
  const minAdvance = Math.max(
    15,
    Number(settings?.defaultMinAdvanceMinutes) || 15,
    Number(availability.minAdvanceMinutes) || 15
  );

  if (openMin === null || closeMin === null || closeMin <= openMin) {
    return {
      date: dateKey,
      allowedDates,
      isAvailableDay: false,
      reason: "Partner working hours are not properly configured.",
      slots: [],
    };
  }

  const breaks = (availability.breakTimes || [])
    .map((b) => ({ start: timeToMinutes(b.start), end: timeToMinutes(b.end), label: b.label }))
    .filter((b) => b.start !== null && b.end !== null && b.end > b.start);

  const bookedRanges = existingAppointments
    .filter((a) =>
      ["PENDING", "ACCEPTED", "ASSIGNED", "IN_PROGRESS", "COMPLETED"].includes(a.status)
    )
    .map((a) => ({
      start: timeToMinutes(a.startTime),
      end: timeToMinutes(a.endTime),
      status: a.status,
    }))
    .filter((r) => r.start !== null && r.end !== null);

  let candidateStarts = [];
  if (Array.isArray(availability.customSlots) && availability.customSlots.length > 0) {
    candidateStarts = availability.customSlots
      .map((t) => timeToMinutes(t))
      .filter((m) => m !== null && m >= openMin && m + duration <= closeMin)
      .sort((a, b) => a - b);
    candidateStarts = [...new Set(candidateStarts)];
  } else {
    for (let m = openMin; m + duration <= closeMin; m += interval) {
      candidateStarts.push(m);
    }
  }

  const earliestAllowedTime = new Date(now.getTime() + minAdvance * 60 * 1000);

  const slots = candidateStarts.map((startMin) => {
    const endMin = startMin + duration;
    const startTime = minutesToTime(startMin);
    const endTime = minutesToTime(endMin);
    const startDateTime = buildDateTime(dateKey, startTime);

    let available = true;
    let reason = "";

    if (startDateTime < earliestAllowedTime) {
      available = false;
      reason = `Must book at least ${minAdvance} minutes in advance`;
    } else if (breaks.some((b) => rangesOverlap(startMin, endMin, b.start, b.end))) {
      available = false;
      reason = "Partner break time";
    } else if (bookedRanges.some((r) => rangesOverlap(startMin, endMin, r.start, r.end))) {
      available = false;
      reason = "Already booked";
    }

    return {
      startTime,
      endTime,
      label: `${formatTime12h(startTime)} - ${formatTime12h(endTime)}`,
      available,
      reason,
    };
  });

  return {
    date: dateKey,
    allowedDates,
    isAvailableDay: true,
    minAdvanceMinutes: minAdvance,
    slots,
  };
};

export const formatTime12h = (timeStr) => {
  const [h, m] = timeStr.split(":").map(Number);
  const period = h >= 12 ? "PM" : "AM";
  const hr = h % 12 === 0 ? 12 : h % 12;
  return `${hr}:${String(m).padStart(2, "0")} ${period}`;
};

// Bucket step for atomic slot locking (5 minutes granularity)
const BUCKET_STEP = 5;

export const acquireSlotLocks = async (partnerId, dateKey, startMin, endMin, appointmentId) => {
  const docs = [];
  const startBucket = Math.floor(startMin / BUCKET_STEP) * BUCKET_STEP;
  for (let b = startBucket; b < endMin; b += BUCKET_STEP) {
    docs.push({
      partnerId,
      appointmentDate: dateKey,
      bucketMinute: b,
      appointmentId,
    });
  }

  try {
    await SlotLock.insertMany(docs, { ordered: true });
    return { acquired: true };
  } catch (err) {
    // Cleanup any partial locks created before collision
    await SlotLock.deleteMany({ appointmentId });
    if (err.code === 11000) {
      return { acquired: false, conflict: true };
    }
    throw err;
  }
};

export const releaseSlotLocks = async (appointmentId) => {
  await SlotLock.deleteMany({ appointmentId });
};

// Create notification (idempotent via pushEventKey) + dispatch Web Push to all user devices
export const createNotification = async ({
  recipientRole,
  recipientId,
  title,
  message,
  type = "booking",
  appointmentId = null,
  url = "",
  pushEventKey = "",
  sendPush = true,
}) => {
  try {
    const targetUrl =
      url ||
      (recipientRole === "partner"
        ? appointmentId
          ? `/partner/orders?appointmentId=${encodeURIComponent(appointmentId)}`
          : "/partner/orders"
        : recipientRole === "customer"
        ? appointmentId
          ? `/customer?appointmentId=${encodeURIComponent(appointmentId)}`
          : "/customer"
        : "/me-super-admin/orders");

    const eventKey = pushEventKey || undefined;
    if (eventKey) {
      const existing = await Notification.findOne({ pushEventKey: eventKey }).lean();
      if (existing) {
        return existing;
      }
    }

    const notif = await Notification.create({
      notificationId: makeId("NOTIF"),
      ...(eventKey ? { pushEventKey: eventKey } : {}),
      recipientRole,
      recipientId,
      title,
      message,
      type,
      appointmentId,
      url: targetUrl,
    });

    if (sendPush && (recipientRole === "customer" || recipientRole === "partner")) {
      // Fire push delivery and persist stats without failing the parent booking request
      sendPushToUser({
        userRole: recipientRole,
        userId: recipientId,
        title,
        body: message,
        url: targetUrl,
        tag: eventKey || notif.notificationId,
        data: {
          notificationId: notif.notificationId,
          type,
          appointmentId,
        },
      })
        .then(async (res) => {
          await Notification.updateOne(
            { _id: notif._id },
            {
              $set: {
                pushSent: (res?.sent || 0) > 0,
                pushSentCount: res?.sent || 0,
                pushFailedCount: res?.failed || 0,
                pushError: res?.skipped ? res.reason || "" : "",
              },
            }
          ).catch(() => {});
        })
        .catch(async (err) => {
          await Notification.updateOne(
            { _id: notif._id },
            { $set: { pushError: err.message } }
          ).catch(() => {});
        });
    }

    return notif;
  } catch (err) {
    if (err?.code === 11000) {
      return null; // Duplicate pushEventKey safely ignored
    }
    console.error("Notification error:", err.message);
    return null;
  }
};

// Idempotent partner points ledger + atomic balance update
export const awardPartnerPoints = async ({
  partnerId,
  appointmentId = null,
  reviewId = null,
  type,
  points,
  description = "",
}) => {
  try {
    const existingFilter = { partnerId, type };
    if (type === "CUSTOMER_RATING" && reviewId) {
      existingFilter.reviewId = reviewId;
    } else if (appointmentId && type !== "ADMIN_ADJUSTMENT") {
      existingFilter.appointmentId = appointmentId;
    } else {
      existingFilter._id = null; // allow admin adjustments
    }

    if (existingFilter._id !== null) {
      const existing = await PartnerPointsTransaction.findOne(existingFilter);
      if (existing) {
        return { awarded: false, duplicate: true, transaction: existing };
      }
    }

    const updatedPartner = await Sprovider.findOneAndUpdate(
      { sprovid: partnerId },
      { $inc: { rankingPoints: Number(points) } },
      { new: true }
    );

    if (!updatedPartner) {
      return { awarded: false, error: "Partner not found" };
    }

    const tx = await PartnerPointsTransaction.create({
      transactionId: makeId("PTS"),
      partnerId,
      appointmentId,
      reviewId,
      type,
      points: Number(points),
      description,
      balanceAfter: updatedPartner.rankingPoints,
    });

    return {
      awarded: true,
      transaction: tx,
      newBalance: updatedPartner.rankingPoints,
    };
  } catch (err) {
    if (err.code === 11000) {
      return { awarded: false, duplicate: true };
    }
    throw err;
  }
};

// Idempotent sales ledger recording & automatic ₹5,000 threshold -> 10% commission enforcement
export const recordCompletedSaleAndCheckCommission = async (appointment, settings = null) => {
  const plat = settings || (await getPlatformSettings());
  const existingLedger = await PartnerSalesLedger.findOne({
    appointmentId: appointment.appointmentId,
  });

  if (existingLedger) {
    return { recorded: false, duplicate: true, ledger: existingLedger };
  }

  const commissionRate = Number(plat.partnerCommissionPercent) || 10;
  const threshold = Number(plat.partnerSalesThreshold) || 5000;

  let ledger;
  try {
    ledger = await PartnerSalesLedger.create({
      ledgerId: makeId("LEDGER"),
      partnerId: appointment.partnerId,
      appointmentId: appointment.appointmentId,
      serviceName: appointment.serviceName,
      partnerSaleAmount: round2(appointment.partnerPrice),
      markupPercent: round2(appointment.markupPercent),
      markupAmount: round2(appointment.markupAmount),
      finalAmount: round2(appointment.finalPrice),
      commissionRateSnapshot: commissionRate,
      commissionSettled: false,
    });
  } catch (err) {
    if (err.code === 11000) {
      return { recorded: false, duplicate: true };
    }
    throw err;
  }

  const partner = await Sprovider.findOneAndUpdate(
    { sprovid: appointment.partnerId },
    {
      $inc: {
        totalCompletedOrders: 1,
        totalCompletedSales: round2(appointment.partnerPrice),
        unpaidSalesAccumulated: round2(appointment.partnerPrice),
      },
    },
    { new: true }
  );

  if (!partner) {
    return { recorded: true, ledger, commissionGenerated: false };
  }

  // Check if partner reached sales threshold and needs a commission payment record
  let commissionPayment = null;
  const existingPending = await CommissionPayment.findOne({
    partnerId: partner.sprovid,
    status: "PENDING",
  });

  if (!existingPending && partner.unpaidSalesAccumulated >= threshold) {
    const unsettledLedgers = await PartnerSalesLedger.find({
      partnerId: partner.sprovid,
      commissionSettled: false,
      commissionPaymentId: null,
    }).sort({ recordedAt: 1 });

    const salesAmountCovered = round2(
      unsettledLedgers.reduce((sum, l) => sum + Number(l.partnerSaleAmount || 0), 0)
    );
    const amountDue = round2((salesAmountCovered * commissionRate) / 100);
    const paymentId = makeId("COMM");

    commissionPayment = await CommissionPayment.create({
      paymentId,
      partnerId: partner.sprovid,
      partnerName: partner.salonName || partner.name,
      salesAmountCovered,
      commissionRate,
      amountDue,
      currency: plat.currency || "INR",
      status: "PENDING",
      ledgerIds: unsettledLedgers.map((l) => l.ledgerId),
    });

    await PartnerSalesLedger.updateMany(
      { ledgerId: { $in: unsettledLedgers.map((l) => l.ledgerId) } },
      { $set: { commissionPaymentId: paymentId } }
    );

    partner.commissionDueAmount = amountDue;
    partner.commissionBlocked = true;
    partner.payment_due = true;
    partner.amount_due = amountDue.toFixed(2);
    await partner.save();

    await createNotification({
      recipientRole: "partner",
      recipientId: partner.sprovid,
      title: "Platform Commission Due",
      message: `Your completed sales reached ₹${salesAmountCovered.toFixed(2)}. Please pay the ${commissionRate}% platform commission of ₹${amountDue.toFixed(2)} to continue accepting new appointments.`,
      type: "commission",
      url: "/partner/earnings",
      pushEventKey: `COMMISSION_DUE:${paymentId}`,
    });
  } else if (existingPending) {
    // Keep partner blocked while pending commission remains unpaid
    if (!partner.commissionBlocked) {
      partner.commissionBlocked = true;
      partner.commissionDueAmount = existingPending.amountDue;
      partner.payment_due = true;
      partner.amount_due = existingPending.amountDue.toFixed(2);
      await partner.save();
    }
  }

  return {
    recorded: true,
    ledger,
    commissionGenerated: Boolean(commissionPayment),
    commissionPayment,
    partner,
  };
};

// Extract strict 11-character YouTube video ID from standard, short, mobile, embed, Shorts & Live URLs
export const extractYouTubeVideoId = (rawUrl) => {
  if (!rawUrl || typeof rawUrl !== "string") return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;

  let parsed;
  try {
    parsed = new URL(/^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`);
  } catch {
    return null;
  }

  const host = parsed.hostname.toLowerCase().replace(/^www\./, "").replace(/^m\./, "");
  let id = "";

  if (host === "youtu.be") {
    id = parsed.pathname.split("/").filter(Boolean)[0] || "";
  } else if (host === "youtube.com" || host === "youtube-nocookie.com") {
    if (parsed.pathname === "/watch") {
      id = parsed.searchParams.get("v") || "";
    } else {
      const parts = parsed.pathname.split("/").filter(Boolean);
      if (["shorts", "embed", "live", "v"].includes(parts[0]) && parts[1]) {
        id = parts[1];
      }
    }
  } else {
    return null;
  }

  return /^[A-Za-z0-9_-]{11}$/.test(id) ? id : null;
};
