import jwt from "jsonwebtoken";
import Ssuperadmin from "../models/superAminModel.js";
import Appointment from "../models/appointmentModel.js";

const JWT_SECRET = () => process.env.JWT_SECRET || "SECRET_KEY";
const PARTNER_CONTACT_VISIBLE_STATUSES = ["ASSIGNED", "ACCEPTED", "IN_PROGRESS"];
import Sprovider from "../models/providerModel.js";
import Suser from "../models/suserModel.js";
import SalonService from "../models/salonServiceModel.js";
import CommissionPayment from "../models/commissionPaymentModel.js";
import {
  makeId,
  round2,
  getPlatformSettings,
  calculateServicePricing,
  getOrCreateAvailability,
  calculateAvailableSlots,
  timeToMinutes,
  minutesToTime,
  buildDateTime,
  acquireSlotLocks,
  releaseSlotLocks,
  awardPartnerPoints,
  recordCompletedSaleAndCheckCommission,
  createNotification,
} from "../utils/salonHelpers.js";

const formatINRText = (amount) =>
  `₹${Number(amount || 0).toLocaleString("en-IN", {
    minimumFractionDigits: Number(amount || 0) % 1 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  })}`;

// Customer: Book a single-service OR multi-service appointment from ONE partner
// Prices, markups, durations, and totals are ALWAYS computed strictly from DB values.
export const bookAppointment = async (req, res) => {
  let createdAppointmentId = null;
  try {
    const customerId = req.user.id;
    const {
      partnerId,
      serviceId,         // legacy single-service field (still supported!)
      services,          // new multi-service array: [{ serviceId, quantity, variant }]
      serviceType,       // "home" | "shop"
      appointmentDate,   // "YYYY-MM-DD"
      startTime,         // "HH:mm"
      customerAddress = "",
      notes = "",
      paymentMethod = "pay_at_service",
      idempotencyKey = "",
    } = req.body;

    // Normalize idempotencyKey to prevent duplicate orders on double-submit
    const cleanIdempotencyKey = idempotencyKey ? String(idempotencyKey).trim() : "";
    if (cleanIdempotencyKey) {
      const existingOrder = await Appointment.findOne({
        idempotencyKey: cleanIdempotencyKey,
        customerId,
      }).lean();
      if (existingOrder) {
        return res.status(200).json({
          success: true,
          duplicate: true,
          message: "Order already placed.",
          appointment: existingOrder,
        });
      }
    }

    // Build normalized requested service items list (supports both legacy & multi-service payloads)
    let requestedItems = [];
    if (Array.isArray(services) && services.length > 0) {
      requestedItems = services.map((item) => ({
        serviceId: String(item?.serviceId || item?.sserviceid || "").trim(),
        quantity: Number(item?.quantity) || 1,
        variant: String(item?.variant || "").trim().slice(0, 80),
        partnerIdHint: item?.partnerId || item?.sprovid || null,
      }));
    } else if (serviceId) {
      requestedItems = [
        {
          serviceId: String(serviceId).trim(),
          quantity: 1,
          variant: "",
          partnerIdHint: null,
        },
      ];
    }

    if (!partnerId || requestedItems.length === 0 || !serviceType || !appointmentDate || !startTime) {
      return res.status(400).json({
        success: false,
        message: "Partner, at least one service, service type, date, and time slot are required",
      });
    }

    // Reject invalid service entries or cross-partner hints immediately
    for (const item of requestedItems) {
      if (!item.serviceId) {
        return res.status(400).json({ success: false, message: "Each selected service must include a valid serviceId" });
      }
      if (!Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > 10) {
        return res.status(400).json({ success: false, message: "Service quantity must be between 1 and 10" });
      }
      if (item.partnerIdHint && item.partnerIdHint !== partnerId) {
        return res.status(400).json({
          success: false,
          message: "All services in a single order must belong to the same partner.",
        });
      }
    }

    // Merge duplicate serviceId + variant entries safely
    const mergedMap = new Map();
    for (const item of requestedItems) {
      const key = `${item.serviceId}::${item.variant}`;
      if (mergedMap.has(key)) {
        const existing = mergedMap.get(key);
        existing.quantity = Math.min(10, existing.quantity + item.quantity);
      } else {
        mergedMap.set(key, { ...item });
      }
    }
    const mergedItems = [...mergedMap.values()];
    const uniqueServiceIds = [...new Set(mergedItems.map((i) => i.serviceId))];

    if (!["home", "shop"].includes(serviceType)) {
      return res.status(400).json({ success: false, message: "Service type must be 'home' or 'shop'" });
    }

    if (serviceType === "home" && (!customerAddress || customerAddress.trim().length < 5)) {
      return res.status(400).json({
        success: false,
        message: "Please provide a complete address for home service appointments",
      });
    }

    if (!/^\d{4}-\d{2}-\d{2}$/.test(appointmentDate)) {
      return res.status(400).json({ success: false, message: "Invalid appointment date format (YYYY-MM-DD)" });
    }

    const startMin = timeToMinutes(startTime);
    if (startMin === null) {
      return res.status(400).json({ success: false, message: "Invalid start time format (HH:mm)" });
    }

    // Fetch customer, partner, ALL requested services from DB, and platform settings
    const [customer, partner, dbServices, settings] = await Promise.all([
      Suser.findOne({ suid: customerId }).lean(),
      Sprovider.findOne({ sprovid: partnerId }).lean(),
      SalonService.find({ sserviceid: { $in: uniqueServiceIds } }).lean(),
      getPlatformSettings(),
    ]);

    if (!customer || customer.isActive === false) {
      return res.status(403).json({ success: false, message: "Customer account is inactive or not found" });
    }

    if (!partner) {
      return res.status(404).json({ success: false, message: "Salon partner not found" });
    }
    if (partner.approvalStatus !== "approved" || partner.isActive === false) {
      return res.status(400).json({
        success: false,
        message: "This partner is not currently approved or active for bookings",
      });
    }
    if (!partner.isOnline) {
      return res.status(400).json({
        success: false,
        message: "This partner is currently offline and not accepting new bookings",
      });
    }

    const dbServiceMap = Object.fromEntries(dbServices.map((s) => [s.sserviceid, s]));

    // STRICT SAME-PARTNER & ACTIVE-SERVICE VALIDATION
    for (const sid of uniqueServiceIds) {
      const svc = dbServiceMap[sid];
      if (!svc) {
        return res.status(404).json({ success: false, message: `Service ${sid} was not found` });
      }
      if (svc.sprovid !== partnerId) {
        return res.status(400).json({
          success: false,
          code: "CROSS_PARTNER_NOT_ALLOWED",
          message: `"${svc.name}" belongs to a different partner. All services in one order must be from the same partner.`,
        });
      }
      if (!svc.isActive) {
        return res.status(400).json({
          success: false,
          message: `Selected service "${svc.name}" is currently inactive or unavailable`,
        });
      }
      if (svc.serviceType !== "both" && svc.serviceType !== serviceType) {
        return res.status(400).json({
          success: false,
          message: `"${svc.name}" is only available as a ${svc.serviceType} service`,
        });
      }
    }

    // Calculate authoritative per-line pricing & totals strictly from DB prices
    const markupPercent = Number(settings.customerMarkupPercent ?? 10);
    let totalPartnerPrice = 0;
    let totalMarkupAmount = 0;
    let totalFinalPrice = 0;
    let totalDurationMinutes = 0;
    let totalQuantity = 0;

    const lineItems = mergedItems.map((item) => {
      const svc = dbServiceMap[item.serviceId];
      const unitPricing = calculateServicePricing(svc.partnerPrice, markupPercent);
      const qty = item.quantity;
      const linePartnerPrice = round2(unitPricing.partnerPrice * qty);
      const lineMarkupAmount = round2(unitPricing.markupAmount * qty);
      const lineFinalPrice = round2(unitPricing.finalPrice * qty);
      const lineDurationMinutes = Number(svc.durationMinutes) * qty;

      totalPartnerPrice = round2(totalPartnerPrice + linePartnerPrice);
      totalMarkupAmount = round2(totalMarkupAmount + lineMarkupAmount);
      totalFinalPrice = round2(totalFinalPrice + lineFinalPrice);
      totalDurationMinutes += lineDurationMinutes;
      totalQuantity += qty;

      return {
        serviceId: svc.sserviceid,
        serviceName: svc.name,
        categoryId: svc.categoryId || "",
        categoryName: svc.categoryName || "",
        durationMinutes: Number(svc.durationMinutes),
        quantity: qty,
        serviceType: svc.serviceType,
        variant: item.variant || "",
        unitPartnerPrice: unitPricing.partnerPrice,
        unitMarkupAmount: unitPricing.markupAmount,
        unitFinalPrice: unitPricing.finalPrice,
        linePartnerPrice,
        lineMarkupAmount,
        lineFinalPrice,
        lineDurationMinutes,
      };
    });

    const primaryService = lineItems[0];
    const summaryServiceName =
      lineItems.length === 1
        ? primaryService.quantity > 1
          ? `${primaryService.serviceName} × ${primaryService.quantity}`
          : primaryService.serviceName
        : `${primaryService.serviceName} + ${lineItems.length - 1} more`;

    const endMin = startMin + totalDurationMinutes;
    const endTime = minutesToTime(endMin);

    // Validate date window, working hours, breaks, min advance time, and existing bookings using TOTAL duration
    const [availability, existingAppointments] = await Promise.all([
      getOrCreateAvailability(partnerId, settings),
      Appointment.find({
        partnerId,
        appointmentDate,
        status: { $in: ["PENDING", "ACCEPTED", "ASSIGNED", "IN_PROGRESS", "COMPLETED"] },
      }).lean(),
    ]);

    const slotCheck = calculateAvailableSlots({
      availability,
      serviceDurationMinutes: totalDurationMinutes,
      dateKey: appointmentDate,
      existingAppointments,
      settings,
    });

    if (!slotCheck.isAvailableDay) {
      return res.status(400).json({ success: false, message: slotCheck.reason });
    }

    const matchingSlot = slotCheck.slots.find((s) => s.startTime === startTime);
    if (!matchingSlot) {
      return res.status(400).json({
        success: false,
        message: "Selected time slot cannot fit the total duration of your selected services.",
      });
    }
    if (!matchingSlot.available) {
      return res.status(409).json({
        success: false,
        message: matchingSlot.reason || "Selected time slot is no longer available",
      });
    }

    // Acquire atomic slot bucket locks covering ALL services' total duration
    const appointmentId = makeId("APT");
    const lockResult = await acquireSlotLocks(
      partnerId,
      appointmentDate,
      startMin,
      endMin,
      appointmentId
    );
    if (!lockResult.acquired) {
      return res.status(409).json({
        success: false,
        message: "This time slot was just booked by another customer. Please choose another slot.",
      });
    }
    createdAppointmentId = appointmentId;

    const startDateTime = buildDateTime(appointmentDate, startTime);
    const endDateTime = buildDateTime(appointmentDate, endTime);

    const appointment = await Appointment.create({
      appointmentId,
      ...(cleanIdempotencyKey ? { idempotencyKey: cleanIdempotencyKey } : {}),
      customerId: customer.suid,
      customerName: customer.name,
      customerMobile: customer.mobile,
      customerEmail: customer.email,
      partnerId: partner.sprovid,
      partnerName: partner.name,
      salonName: partner.salonName || partner.name,
      partnerType: partner.partnerType || "individual",
      services: lineItems,
      serviceCount: lineItems.length,
      totalQuantity,
      // Backward-compatible summary fields
      serviceId: primaryService.serviceId,
      serviceName: summaryServiceName,
      categoryId: primaryService.categoryId,
      categoryName: lineItems.length === 1 ? primaryService.categoryName : "Multiple Services",
      serviceDurationMinutes: totalDurationMinutes,
      serviceType,
      appointmentDate,
      startTime,
      endTime,
      startDateTime,
      endDateTime,
      partnerPrice: totalPartnerPrice,
      markupPercent: round2(markupPercent),
      markupAmount: totalMarkupAmount,
      finalPrice: totalFinalPrice,
      customerAddress: serviceType === "home" ? customerAddress.trim() : partner.address || "",
      notes: notes.trim(),
      status: "PENDING",
      paymentMethod: paymentMethod === "online" ? "online" : "pay_at_service",
      paymentStatus: "unpaid",
      statusHistory: [
        {
          status: "PENDING",
          changedBy: customer.suid,
          role: "customer",
          reason: `Appointment booked (${lineItems.length} service${lineItems.length > 1 ? "s" : ""})`,
        },
      ],
    });

    // Trigger deduplicated in-app + Web Push notification to the partner
    const svcCountLabel = `${lineItems.length} service${lineItems.length > 1 ? "s" : ""}`;
    await createNotification({
      recipientRole: "partner",
      recipientId: partner.sprovid,
      title: "New Order Received!",
      message: `You have received a new booking for ${svcCountLabel}. Total amount: ${formatINRText(totalFinalPrice)}.`,
      type: "booking",
      appointmentId,
      url: `/partner/orders?appointmentId=${encodeURIComponent(appointmentId)}`,
      pushEventKey: `NEW_ORDER:${appointmentId}`,
    });

    return res.status(201).json({
      success: true,
      message: "Appointment booked successfully! Waiting for partner confirmation.",
      appointment,
    });
  } catch (error) {
    if (createdAppointmentId) {
      await releaseSlotLocks(createdAppointmentId).catch(() => {});
    }
    if (error?.code === 11000 && error?.keyPattern?.idempotencyKey) {
      const existing = await Appointment.findOne({ idempotencyKey: req.body?.idempotencyKey }).lean();
      if (existing) {
        return res.status(200).json({
          success: true,
          duplicate: true,
          message: "Order already placed.",
          appointment: existing,
        });
      }
    }
    console.error("bookAppointment error:", error);
    return res.status(500).json({ success: false, message: error.message });
  }
};

// Customer: list own appointments with optional status filter
export const getMyCustomerAppointments = async (req, res) => {
  try {
    const customerId = req.user.id;
    const { status, page = 1, limit = 20 } = req.query;
    const filter = { customerId };
    if (status && status !== "ALL") filter.status = status.toUpperCase();

    const skip = (Math.max(1, Number(page)) - 1) * Math.min(50, Number(limit));
    const [total, appointments, countsRaw] = await Promise.all([
      Appointment.countDocuments(filter),
      Appointment.find(filter)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(Math.min(50, Number(limit)))
        .lean(),
      Appointment.aggregate([
        { $match: { customerId } },
        { $group: { _id: "$status", count: { $sum: 1 } } },
      ]),
    ]);

    const counts = { ALL: 0, PENDING: 0, ACCEPTED: 0, ASSIGNED: 0, IN_PROGRESS: 0, COMPLETED: 0, REJECTED: 0, CANCELLED: 0 };
    for (const r of countsRaw) {
      counts[r._id] = r.count;
      counts.ALL += r.count;
    }

    // Conditionally attach partner mobile ONLY for ASSIGNED, ACCEPTED, IN_PROGRESS orders
    const visiblePartnerIds = [
      ...new Set(
        appointments
          .filter((a) => PARTNER_CONTACT_VISIBLE_STATUSES.includes(String(a.status || "").toUpperCase()))
          .map((a) => a.partnerId)
      ),
    ];

    let partnerMobileMap = {};
    if (visiblePartnerIds.length > 0) {
      const visiblePartners = await Sprovider.find({ sprovid: { $in: visiblePartnerIds } })
        .select("sprovid mobile")
        .lean();
      partnerMobileMap = Object.fromEntries(visiblePartners.map((p) => [p.sprovid, p.mobile || ""]));
    }

    const sanitizedAppointments = appointments.map((apt) => {
      const statusUpper = String(apt.status || "").toUpperCase();
      const canView = PARTNER_CONTACT_VISIBLE_STATUSES.includes(statusUpper);
      return {
        ...apt,
        canViewPartnerMobile: canView,
        ...(canView && partnerMobileMap[apt.partnerId]
          ? { partnerMobile: partnerMobileMap[apt.partnerId] }
          : { partnerMobile: null }),
      };
    });

    return res.status(200).json({
      success: true,
      appointments: sanitizedAppointments,
      counts,
      pagination: { total, page: Number(page), limit: Number(limit), totalPages: Math.max(1, Math.ceil(total / Number(limit))) },
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

// Customer: cancel own appointment according to policy (NO partner penalty!)
export const cancelAppointmentByCustomer = async (req, res) => {
  try {
    const customerId = req.user.id;
    const { appointmentId } = req.params;
    const { reason = "Cancelled by customer" } = req.body;

    const appointment = await Appointment.findOne({ appointmentId, customerId });
    if (!appointment) {
      return res.status(404).json({ success: false, message: "Appointment not found" });
    }

    if (!["PENDING", "ACCEPTED", "ASSIGNED"].includes(appointment.status)) {
      return res.status(400).json({
        success: false,
        message: `Cannot cancel an appointment with status ${appointment.status}`,
      });
    }

    const settings = await getPlatformSettings();
    const cutoffMs = (settings.cancellationCutoffMinutes || 30) * 60 * 1000;
    if (
      appointment.status === "ACCEPTED" &&
      appointment.startDateTime.getTime() - Date.now() < cutoffMs
    ) {
      return res.status(400).json({
        success: false,
        message: `Accepted appointments must be cancelled at least ${settings.cancellationCutoffMinutes} minutes before start time.`,
      });
    }

    appointment.status = "CANCELLED";
    appointment.cancelledBy = "customer";
    appointment.cancellationReason = reason;
    appointment.cancelledAt = new Date();
    appointment.statusHistory.push({
      status: "CANCELLED",
      changedBy: customerId,
      role: "customer",
      reason,
    });
    await appointment.save();

    await releaseSlotLocks(appointmentId);

    await createNotification({
      recipientRole: "partner",
      recipientId: appointment.partnerId,
      title: "Appointment Cancelled",
      message: `${appointment.customerName} cancelled order ${appointmentId} (${appointment.serviceName}) for ${appointment.appointmentDate} at ${appointment.startTime}.`,
      type: "cancellation",
      appointmentId,
      url: `/partner/orders?appointmentId=${encodeURIComponent(appointmentId)}`,
      pushEventKey: `ORDER_CANCELLED_BY_CUSTOMER:${appointmentId}`,
    });

    return res.status(200).json({
      success: true,
      message: "Appointment cancelled successfully",
      appointment,
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

// Partner: list own appointments with filters
export const getMyPartnerAppointments = async (req, res) => {
  try {
    const partnerId = req.provider.id;
    const { status, date, page = 1, limit = 20 } = req.query;
    const filter = { partnerId };
    if (status && status !== "ALL") filter.status = status.toUpperCase();
    if (date) filter.appointmentDate = date;

    const skip = (Math.max(1, Number(page)) - 1) * Math.min(50, Number(limit));
    const [total, appointments, countsRaw] = await Promise.all([
      Appointment.countDocuments(filter),
      Appointment.find(filter)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(Math.min(50, Number(limit)))
        .lean(),
      Appointment.aggregate([
        { $match: { partnerId } },
        { $group: { _id: "$status", count: { $sum: 1 } } },
      ]),
    ]);

    const counts = { ALL: 0, PENDING: 0, ACCEPTED: 0, ASSIGNED: 0, IN_PROGRESS: 0, COMPLETED: 0, REJECTED: 0, CANCELLED: 0 };
    for (const r of countsRaw) {
      counts[r._id] = r.count;
      counts.ALL += r.count;
    }

    const partnerAppointments = appointments.map((appointment) =>
      appointment.status === "ACCEPTED"
        ? appointment
        : { ...appointment, customerMobile: "" }
    );

    return res.status(200).json({
      success: true,
      appointments: partnerAppointments,
      counts,
      pagination: { total, page: Number(page), limit: Number(limit), totalPages: Math.max(1, Math.ceil(total / Number(limit))) },
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

// Partner: Accept / Reject / Complete / Cancel the complete order
export const updateAppointmentStatusByPartner = async (req, res) => {
  try {
    const partnerId = req.provider.id;
    const { appointmentId } = req.params;
    const { status, reason = "" } = req.body;
    const nextStatus = String(status || "").toUpperCase();

    if (!["ACCEPTED", "IN_PROGRESS", "REJECTED", "COMPLETED", "CANCELLED"].includes(nextStatus)) {
      return res.status(400).json({ success: false, message: "Invalid target status" });
    }

    const [appointment, partner, settings] = await Promise.all([
      Appointment.findOne({ appointmentId, partnerId }),
      Sprovider.findOne({ sprovid: partnerId }),
      getPlatformSettings(),
    ]);

    if (!appointment) {
      return res.status(404).json({
        success: false,
        message: "Appointment not found or has been reassigned to another partner",
      });
    }
    if (!partner) {
      return res.status(404).json({ success: false, message: "Partner not found" });
    }

    const current = appointment.status;
    const allowedTransitions = {
      PENDING: ["ACCEPTED", "REJECTED"],
      ASSIGNED: ["ACCEPTED", "IN_PROGRESS", "REJECTED"],
      ACCEPTED: ["IN_PROGRESS", "COMPLETED", "CANCELLED", "REJECTED"],
      IN_PROGRESS: ["COMPLETED", "CANCELLED"],
      COMPLETED: [],
      REJECTED: [],
      CANCELLED: [],
    };

    if (!allowedTransitions[current]?.includes(nextStatus)) {
      return res.status(400).json({
        success: false,
        message: `Cannot transition appointment from ${current} to ${nextStatus}`,
      });
    }

    if (nextStatus === "ACCEPTED") {
      const pendingComm = await CommissionPayment.findOne({
        partnerId,
        status: "PENDING",
      });
      if (pendingComm || partner.commissionBlocked) {
        const due = pendingComm ? pendingComm.amountDue : partner.commissionDueAmount;
        return res.status(402).json({
          success: false,
          code: "COMMISSION_DUE",
          amountDue: due,
          message: `You have a pending platform commission of ₹${Number(due).toFixed(2)}. Please pay it in Earnings & Commission before accepting new orders.`,
        });
      }

      const overlapping = await Appointment.findOne({
        partnerId,
        appointmentId: { $ne: appointmentId },
        appointmentDate: appointment.appointmentDate,
        status: { $in: ["ACCEPTED", "ASSIGNED", "IN_PROGRESS", "COMPLETED"] },
        startDateTime: { $lt: appointment.endDateTime },
        endDateTime: { $gt: appointment.startDateTime },
      });
      if (overlapping) {
        return res.status(409).json({
          success: false,
          message: "You already have another accepted appointment overlapping this time slot.",
        });
      }

      appointment.status = "ACCEPTED";
      appointment.acceptedAt = new Date();
      appointment.statusHistory.push({
        status: "ACCEPTED",
        changedBy: partnerId,
        role: "partner",
        reason: reason || "Accepted by partner",
      });
      await appointment.save();

      await createNotification({
        recipientRole: "customer",
        recipientId: appointment.customerId,
        title: "Your Booking Has Been Accepted!",
        message: `Your order (${appointmentId}) has been accepted by ${appointment.salonName}. Your salon services are confirmed.`,
        type: "booking",
        appointmentId,
        url: `/customer?appointmentId=${encodeURIComponent(appointmentId)}`,
        pushEventKey: `ORDER_ACCEPTED:${appointmentId}`,
      });

      return res.status(200).json({
        success: true,
        message: "Appointment accepted successfully",
        appointment,
      });
    }

    if (nextStatus === "IN_PROGRESS") {
      appointment.status = "IN_PROGRESS";
      appointment.inProgressAt = new Date();
      appointment.statusHistory.push({
        status: "IN_PROGRESS",
        changedBy: partnerId,
        role: "partner",
        reason: reason || "Service started by partner",
        action: "STATUS_UPDATE",
      });
      await appointment.save();

      await createNotification({
        recipientRole: "customer",
        recipientId: appointment.customerId,
        title: "Your Service Has Started!",
        message: `${appointment.salonName} has started your order (${appointmentId}).`,
        type: "booking",
        appointmentId,
        url: `/customer?appointmentId=${encodeURIComponent(appointmentId)}`,
        pushEventKey: `ORDER_IN_PROGRESS:${appointmentId}`,
      });

      return res.status(200).json({
        success: true,
        message: "Order marked as In Progress",
        appointment,
      });
    }

    if (nextStatus === "REJECTED" || nextStatus === "CANCELLED") {
      const wasAccepted = current === "ACCEPTED" || current === "IN_PROGRESS";
      appointment.status = nextStatus;
      appointment.cancelledBy = "partner";
      appointment.cancellationReason = reason || (wasAccepted ? "Cancelled by partner after accepting" : "Rejected by partner");
      if (nextStatus === "REJECTED") appointment.rejectedAt = new Date();
      else appointment.cancelledAt = new Date();

      if (wasAccepted) {
        appointment.wasAcceptedBeforeReject = true;
      }

      appointment.statusHistory.push({
        status: nextStatus,
        changedBy: partnerId,
        role: "partner",
        reason: appointment.cancellationReason,
      });
      await appointment.save();

      await releaseSlotLocks(appointmentId);

      let penaltyResult = null;
      if (wasAccepted && !appointment.pointsDeductedForCancel) {
        const penaltyPoints = Number(settings.pointsPartnerCancelPenalty) || -5;
        penaltyResult = await awardPartnerPoints({
          partnerId,
          appointmentId,
          type: "PARTNER_CANCEL_AFTER_ACCEPT",
          points: penaltyPoints,
          description: `Penalty for cancelling/rejecting accepted appointment ${appointmentId}`,
        });
        if (penaltyResult.awarded) {
          appointment.pointsDeductedForCancel = true;
          await appointment.save();
        }
      }

      await createNotification({
        recipientRole: "customer",
        recipientId: appointment.customerId,
        title: nextStatus === "REJECTED" ? "Booking Rejected" : "Booking Cancelled by Partner",
        message: `${appointment.salonName} ${nextStatus.toLowerCase()} your order (${appointmentId}) for ${appointment.appointmentDate} at ${appointment.startTime}.`,
        type: "cancellation",
        appointmentId,
        url: `/customer?appointmentId=${encodeURIComponent(appointmentId)}`,
        pushEventKey: wasAccepted
          ? `ORDER_CANCELLED_BY_PARTNER:${appointmentId}`
          : `ORDER_REJECTED:${appointmentId}`,
      });

      return res.status(200).json({
        success: true,
        message: wasAccepted
          ? `Appointment ${nextStatus.toLowerCase()}. ${Math.abs(settings.pointsPartnerCancelPenalty || 5)} ranking points deducted.`
          : `Appointment ${nextStatus.toLowerCase()}. Time slot released.`,
        appointment,
        penaltyApplied: Boolean(penaltyResult?.awarded),
      });
    }

    if (nextStatus === "COMPLETED") {
      appointment.status = "COMPLETED";
      appointment.completedAt = new Date();
      appointment.paymentStatus = "paid";
      appointment.statusHistory.push({
        status: "COMPLETED",
        changedBy: partnerId,
        role: "partner",
        reason: reason || "Service completed",
      });

      const completionPts = Number(settings.pointsOrderCompleted) || 10;
      const ptsRes = await awardPartnerPoints({
        partnerId,
        appointmentId,
        type: "ORDER_COMPLETED",
        points: completionPts,
        description: `Completed appointment ${appointmentId} (${appointment.serviceName})`,
      });
      if (ptsRes.awarded) {
        appointment.pointsAwardedForCompletion = true;
      }

      const saleRes = await recordCompletedSaleAndCheckCommission(appointment, settings);
      if (saleRes.recorded || saleRes.duplicate) {
        appointment.salesRecorded = true;
      }

      await appointment.save();

      await createNotification({
        recipientRole: "customer",
        recipientId: appointment.customerId,
        title: "Service Completed — Rate Your Experience!",
        message: `Your order (${appointmentId}) with ${appointment.salonName} is complete. Please leave a rating & review!`,
        type: "review",
        appointmentId,
        url: `/customer?appointmentId=${encodeURIComponent(appointmentId)}`,
        pushEventKey: `ORDER_COMPLETED:${appointmentId}`,
      });

      return res.status(200).json({
        success: true,
        message: saleRes.commissionGenerated
          ? `Order completed! +${completionPts} points earned. Sales threshold reached — ₹${saleRes.commissionPayment.amountDue.toFixed(2)} platform commission is now due.`
          : `Order completed! +${completionPts} ranking points earned.`,
        appointment,
        pointsEarned: ptsRes.awarded ? completionPts : 0,
        commissionGenerated: Boolean(saleRes.commissionGenerated),
        commissionPayment: saleRes.commissionPayment || null,
      });
    }
  } catch (error) {
    console.error("updateAppointmentStatusByPartner error:", error);
    return res.status(500).json({ success: false, message: error.message });
  }
};

// Get single appointment (authenticated owner customer, assigned partner, or super admin ONLY)
export const getAppointmentDetails = async (req, res) => {
  try {
    const { appointmentId } = req.params;
    const rawAuth = req.headers.authorization || "";
    const bearerToken = rawAuth.startsWith("Bearer ") ? rawAuth.replace("Bearer ", "").trim() : "";
    const rawCode = rawAuth.startsWith("Bearer ") ? bearerToken : rawAuth.trim();

    if (!rawAuth.trim()) {
      return res.status(401).json({ success: false, message: "Authentication required" });
    }

    const appointment = await Appointment.findOne({ appointmentId }).lean();
    if (!appointment) {
      return res.status(404).json({ success: false, message: "Appointment not found" });
    }

    let callerRole = null;
    let callerId = null;

    if (bearerToken) {
      try {
        const decoded = jwt.verify(bearerToken, JWT_SECRET());
        if (decoded?.id === appointment.customerId) {
          const customer = await Suser.findOne({
            suid: decoded.id,
            accesstoken: bearerToken,
          })
            .select("_id isActive")
            .lean();
          if (customer && customer.isActive !== false) {
            callerRole = "customer";
            callerId = decoded.id;
          }
        } else if (decoded?.id === appointment.partnerId) {
          const partner = await Sprovider.findOne({
            sprovid: decoded.id,
            accesstoken: bearerToken,
          })
            .select("_id isActive")
            .lean();
          if (partner && partner.isActive !== false) {
            callerRole = "partner";
            callerId = decoded.id;
          }
        }
      } catch {
        // Fall through to adminCode check
      }
    }

    if (!callerRole && rawCode) {
      const admin = await Ssuperadmin.findOne({ adminCode: rawCode }).select("_id").lean();
      if (admin) {
        callerRole = "admin";
        callerId = admin._id;
      }
    }

    if (!callerRole) {
      return res.status(403).json({
        success: false,
        message: "You are not authorized to view this appointment",
      });
    }

    const responseAppointment = { ...appointment };
    if (callerRole === "customer") {
      const statusUpper = String(appointment.status || "").toUpperCase();
      const canView = PARTNER_CONTACT_VISIBLE_STATUSES.includes(statusUpper);
      responseAppointment.canViewPartnerMobile = canView;
      if (canView) {
        const partner = await Sprovider.findOne({ sprovid: appointment.partnerId })
          .select("mobile")
          .lean();
        responseAppointment.partnerMobile = partner?.mobile || null;
      } else {
        responseAppointment.partnerMobile = null;
      }
    }

    return res.status(200).json({ success: true, appointment: responseAppointment });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};
