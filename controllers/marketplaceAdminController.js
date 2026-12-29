import Ssuperadmin from "../models/superAminModel.js";
import Suser from "../models/suserModel.js";
import Sprovider from "../models/providerModel.js";
import Appointment from "../models/appointmentModel.js";
import SalonService from "../models/salonServiceModel.js";
import CommissionPayment from "../models/commissionPaymentModel.js";
import PartnerPointsTransaction from "../models/partnerPointsTransactionModel.js";
import PartnerSalesLedger from "../models/partnerSalesLedgerModel.js";
import Scity from "../models/cityModel.js";
import SlocalAria from "../models/localAriaModel.js";
import Sservices from "../models/servicesModel.js";
import {
  getPlatformSettings,
  createNotification,
  acquireSlotLocks,
  releaseSlotLocks,
  timeToMinutes,
  minutesToTime,
  awardPartnerPoints,
  recordCompletedSaleAndCheckCommission,
  extractYouTubeVideoId,
  makeId,
} from "../utils/salonHelpers.js";
import SalonReview from "../models/salonReviewModel.js";
import mongoose from "mongoose";
import { finalizeCommissionPayment } from "./commissionController.js";

// Super Admin Login via adminCode OR env email/password (ensures zero lockout on fresh setup)
export const adminLogin = async (req, res) => {
  try {
    const { adminCode, email, password } = req.body;

    if (adminCode) {
      const admin = await Ssuperadmin.findOne({ adminCode: adminCode.trim() });
      if (!admin) {
        return res.status(401).json({ success: false, message: "Invalid admin code" });
      }
      return res.status(200).json({
        success: true,
        message: "Admin login successful",
        adminCode: admin.adminCode,
        name: admin.name,
      });
    }

    if (email && password) {
      const envEmail = process.env.SUPERADMIN_EMAIL;
      const envPass = process.env.SUPERADMIN_PASSWORD;
      if (envEmail && envPass && email.trim().toLowerCase() === envEmail.trim().toLowerCase() && password === envPass) {
        let admin = await Ssuperadmin.findOne({});
        if (!admin) {
          admin = await Ssuperadmin.create({
            name: "Super Admin",
            adminCode: `ADMIN-${Date.now()}`,
          });
        }
        return res.status(200).json({
          success: true,
          message: "Super Admin login successful",
          adminCode: admin.adminCode,
          name: admin.name,
        });
      }
      return res.status(401).json({ success: false, message: "Invalid admin email or password" });
    }

    return res.status(400).json({
      success: false,
      message: "Provide adminCode or email & password",
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

// 7.1 Dashboard Overview
export const getAdminDashboardOverview = async (req, res) => {
  try {
    const [
      totalCustomers,
      totalPartners,
      activePartners,
      pendingApprovalPartners,
      apptCountsRaw,
      revenueAgg,
      commissionAgg,
      pendingCommAgg,
      topPartners,
      recentOrders,
    ] = await Promise.all([
      Suser.countDocuments(),
      Sprovider.countDocuments(),
      Sprovider.countDocuments({ isActive: true, approvalStatus: "approved" }),
      Sprovider.countDocuments({ approvalStatus: "pending" }),
      Appointment.aggregate([{ $group: { _id: "$status", count: { $sum: 1 } } }]),
      Appointment.aggregate([
        { $match: { status: "COMPLETED" } },
        {
          $group: {
            _id: null,
            grossSales: { $sum: "$finalPrice" },
            partnerSales: { $sum: "$partnerPrice" },
            markupRevenue: { $sum: "$markupAmount" },
          },
        },
      ]),
      CommissionPayment.aggregate([
        { $match: { status: "PAID" } },
        { $group: { _id: null, total: { $sum: "$amountDue" }, count: { $sum: 1 } } },
      ]),
      CommissionPayment.aggregate([
        { $match: { status: "PENDING" } },
        { $group: { _id: null, total: { $sum: "$amountDue" }, count: { $sum: 1 } } },
      ]),
      Sprovider.find({ approvalStatus: "approved" })
        .select("sprovid name salonName partnerType rankingPoints averageRating totalReviews totalCompletedOrders totalCompletedSales isOnline")
        .sort({ rankingPoints: -1, averageRating: -1 })
        .limit(8)
        .lean(),
      Appointment.find({}).sort({ createdAt: -1 }).limit(8).lean(),
    ]);

    const apptCounts = { total: 0, PENDING: 0, ACCEPTED: 0, COMPLETED: 0, REJECTED: 0, CANCELLED: 0 };
    for (const r of apptCountsRaw) {
      apptCounts[r._id] = r.count;
      apptCounts.total += r.count;
    }

    const markupRevenue = revenueAgg[0]?.markupRevenue || 0;
    const commissionCollected = commissionAgg[0]?.total || 0;

    return res.status(200).json({
      success: true,
      overview: {
        totalCustomers,
        totalPartners,
        activePartners,
        inactivePartners: Math.max(0, totalPartners - activePartners),
        pendingApprovalPartners,
        totalAppointments: apptCounts.total,
        pendingAppointments: apptCounts.PENDING,
        acceptedAppointments: apptCounts.ACCEPTED,
        completedAppointments: apptCounts.COMPLETED,
        rejectedAppointments: apptCounts.REJECTED,
        cancelledAppointments: apptCounts.CANCELLED,
        grossBookingVolume: revenueAgg[0]?.grossSales || 0,
        partnerSalesVolume: revenueAgg[0]?.partnerSales || 0,
        markupRevenue,
        commissionCollected,
        totalPlatformRevenue: Math.round((markupRevenue + commissionCollected) * 100) / 100,
        pendingCommissionAmount: pendingCommAgg[0]?.total || 0,
        pendingCommissionCount: pendingCommAgg[0]?.count || 0,
      },
      topPartners,
      recentOrders,
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

// 7.2 Customer Management
export const adminGetCustomers = async (req, res) => {
  try {
    const { search, status, page = 1, limit = 20 } = req.query;
    const filter = {};
    if (status === "active") filter.isActive = true;
    if (status === "inactive") filter.isActive = false;
    if (search?.trim()) {
      const rx = new RegExp(search.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
      filter.$or = [{ name: rx }, { email: rx }, { mobile: rx }, { suid: rx }];
    }

    const skip = (Math.max(1, Number(page)) - 1) * Math.min(50, Number(limit));
    const [total, customers] = await Promise.all([
      Suser.countDocuments(filter),
      Suser.find(filter)
        .select("-password -accesstoken -sessionAccesstoken -emailVerifyAccesstoken")
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(Math.min(50, Number(limit)))
        .lean(),
    ]);

    const customerIds = customers.map((c) => c.suid);
    const orderCounts = await Appointment.aggregate([
      { $match: { customerId: { $in: customerIds } } },
      { $group: { _id: "$customerId", count: { $sum: 1 }, spent: { $sum: "$finalPrice" } } },
    ]);
    const orderMap = Object.fromEntries(orderCounts.map((o) => [o._id, o]));

    const enriched = customers.map((c) => ({
      ...c,
      totalOrders: orderMap[c.suid]?.count || 0,
      totalSpent: orderMap[c.suid]?.spent || 0,
    }));

    return res.status(200).json({
      success: true,
      customers: enriched,
      pagination: { total, page: Number(page), limit: Number(limit), totalPages: Math.max(1, Math.ceil(total / Number(limit))) },
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

export const adminToggleCustomerStatus = async (req, res) => {
  try {
    const { suid } = req.params;
    const { isActive } = req.body;
    const customer = await Suser.findOne({ suid });
    if (!customer) return res.status(404).json({ success: false, message: "Customer not found" });

    customer.isActive = typeof isActive === "boolean" ? isActive : !customer.isActive;
    if (!customer.isActive) customer.accesstoken = "";
    await customer.save();

    return res.status(200).json({
      success: true,
      message: customer.isActive ? "Customer activated" : "Customer deactivated",
      isActive: customer.isActive,
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

export const adminGetCustomerDetails = async (req, res) => {
  try {
    const { suid } = req.params;
    const [customer, orders] = await Promise.all([
      Suser.findOne({ suid })
        .select("-password -accesstoken -sessionAccesstoken -emailVerifyAccesstoken")
        .lean(),
      Appointment.find({ customerId: suid }).sort({ createdAt: -1 }).lean(),
    ]);
    if (!customer) return res.status(404).json({ success: false, message: "Customer not found" });
    return res.status(200).json({ success: true, customer, orders });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

// 7.3 Partner Management
export const adminGetPartners = async (req, res) => {
  try {
    const { search, partnerType, approvalStatus, isActive, page = 1, limit = 20 } = req.query;
    const filter = {};
    if (partnerType && ["individual", "salon"].includes(partnerType)) filter.partnerType = partnerType;
    if (approvalStatus && ["pending", "approved", "rejected"].includes(approvalStatus)) {
      filter.approvalStatus = approvalStatus;
    }
    if (isActive === "true") filter.isActive = true;
    if (isActive === "false") filter.isActive = false;
    if (search?.trim()) {
      const rx = new RegExp(search.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
      filter.$or = [{ name: rx }, { salonName: rx }, { email: rx }, { mobile: rx }, { sprovid: rx }];
    }

    const skip = (Math.max(1, Number(page)) - 1) * Math.min(50, Number(limit));
    const [total, partners, cities, areas] = await Promise.all([
      Sprovider.countDocuments(filter),
      Sprovider.find(filter)
        .select("-password -accesstoken -sessionAccesstoken -emailVerifyAccesstoken")
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(Math.min(50, Number(limit)))
        .lean(),
      Scity.find({}).lean(),
      SlocalAria.find({}).lean(),
    ]);

    const cityMap = Object.fromEntries(cities.map((c) => [c.sctyid, c.name]));
    const areaMap = Object.fromEntries(areas.map((a) => [a.sloctyid, a.name]));

    const enriched = partners.map((p) => ({
      ...p,
      cityName: cityMap[p.cityId] || "",
      localAreaName: areaMap[p.localAreaId] || "",
    }));

    return res.status(200).json({
      success: true,
      partners: enriched,
      pagination: { total, page: Number(page), limit: Number(limit), totalPages: Math.max(1, Math.ceil(total / Number(limit))) },
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

export const adminUpdatePartnerApproval = async (req, res) => {
  try {
    const { sprovid } = req.params;
    const { approvalStatus, note = "" } = req.body;
    if (!["approved", "rejected", "pending"].includes(approvalStatus)) {
      return res.status(400).json({ success: false, message: "Invalid approval status" });
    }

    const partner = await Sprovider.findOne({ sprovid });
    if (!partner) return res.status(404).json({ success: false, message: "Partner not found" });

    partner.approvalStatus = approvalStatus;
    partner.approvalNote = note;
    if (approvalStatus === "approved") {
      partner.approvedAt = new Date();
    } else {
      partner.isOnline = false;
    }
    await partner.save();

    await createNotification({
      recipientRole: "partner",
      recipientId: sprovid,
      title: `Partner Account ${approvalStatus.charAt(0).toUpperCase() + approvalStatus.slice(1)}`,
      message:
        approvalStatus === "approved"
          ? "Congratulations! Your partner profile is approved. You can now add services and go online."
          : `Your registration status is now ${approvalStatus}. ${note}`,
      type: "account",
    });

    return res.status(200).json({
      success: true,
      message: `Partner ${approvalStatus} successfully`,
      partner,
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

export const adminTogglePartnerActive = async (req, res) => {
  try {
    const { sprovid } = req.params;
    const { isActive } = req.body;
    const partner = await Sprovider.findOne({ sprovid });
    if (!partner) return res.status(404).json({ success: false, message: "Partner not found" });

    partner.isActive = typeof isActive === "boolean" ? isActive : !partner.isActive;
    if (!partner.isActive) {
      partner.isOnline = false;
      partner.accesstoken = "";
    }
    await partner.save();

    return res.status(200).json({
      success: true,
      message: partner.isActive ? "Partner activated" : "Partner deactivated",
      isActive: partner.isActive,
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

export const adminGetPartnerFullDetails = async (req, res) => {
  try {
    const { sprovid } = req.params;
    const [partner, services, orders, commissionPayments, pointsHistory, salesLedger] =
      await Promise.all([
        Sprovider.findOne({ sprovid })
          .select("-password -accesstoken -sessionAccesstoken -emailVerifyAccesstoken")
          .lean(),
        SalonService.find({ sprovid }).sort({ createdAt: -1 }).lean(),
        Appointment.find({ partnerId: sprovid }).sort({ createdAt: -1 }).limit(100).lean(),
        CommissionPayment.find({ partnerId: sprovid }).sort({ createdAt: -1 }).lean(),
        PartnerPointsTransaction.find({ partnerId: sprovid }).sort({ createdAt: -1 }).limit(50).lean(),
        PartnerSalesLedger.find({ partnerId: sprovid }).sort({ recordedAt: -1 }).limit(50).lean(),
      ]);

    if (!partner) return res.status(404).json({ success: false, message: "Partner not found" });

    return res.status(200).json({
      success: true,
      partner,
      services,
      orders,
      commissionPayments,
      pointsHistory,
      salesLedger,
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

// 7.7 Platform Settings
export const adminGetPlatformSettings = async (req, res) => {
  try {
    const settings = await getPlatformSettings();
    return res.status(200).json({ success: true, settings });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

export const adminUpdatePlatformSettings = async (req, res) => {
  try {
    const settings = await getPlatformSettings();
    const fields = [
      "platformName",
      "currency",
      "customerMarkupPercent",
      "partnerCommissionPercent",
      "partnerSalesThreshold",
      "defaultMinAdvanceMinutes",
      "bookingWindowDays",
      "cancellationCutoffMinutes",
      "pointsOrderCompleted",
      "pointsPartnerCancelPenalty",
      "onlinePaymentsEnabled",
      "allowDemoCommissionPayment",
      "supportEmail",
      "supportPhone",
    ];
    for (const f of fields) {
      if (req.body[f] !== undefined) settings[f] = req.body[f];
    }
    if (settings.defaultMinAdvanceMinutes < 15) settings.defaultMinAdvanceMinutes = 15;
    await settings.save();

    return res.status(200).json({
      success: true,
      message: "Platform settings updated successfully",
      settings,
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

const ADMIN_ORDER_STATUSES = [
  "PENDING",
  "ACCEPTED",
  "ASSIGNED",
  "IN_PROGRESS",
  "COMPLETED",
  "REJECTED",
  "CANCELLED",
];

const TERMINAL_ORDER_STATUSES = ["COMPLETED", "REJECTED", "CANCELLED"];

const ADMIN_ALLOWED_TRANSITIONS = {
  PENDING: ["ACCEPTED", "ASSIGNED", "IN_PROGRESS", "COMPLETED", "REJECTED", "CANCELLED"],
  ASSIGNED: ["ACCEPTED", "IN_PROGRESS", "COMPLETED", "REJECTED", "CANCELLED"],
  ACCEPTED: ["ASSIGNED", "IN_PROGRESS", "COMPLETED", "REJECTED", "CANCELLED"],
  IN_PROGRESS: ["COMPLETED", "REJECTED", "CANCELLED"],
  COMPLETED: [],
  REJECTED: [],
  CANCELLED: [],
};

// 7.8 Order Management (enhanced with search, filters, sorting & status counts)
export const adminGetOrders = async (req, res) => {
  try {
    const {
      status,
      search,
      serviceType,
      partnerId,
      sortBy = "newest",
      page = 1,
      limit = 25,
    } = req.query;

    const filter = {};
    if (status && status !== "ALL") filter.status = status.toUpperCase();
    if (serviceType && ["home", "shop"].includes(serviceType)) {
      filter.serviceType = serviceType;
    }
    if (partnerId && partnerId.trim()) {
      filter.partnerId = partnerId.trim();
    }
    if (search?.trim()) {
      const rx = new RegExp(search.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
      filter.$or = [
        { appointmentId: rx },
        { customerName: rx },
        { customerMobile: rx },
        { customerEmail: rx },
        { partnerName: rx },
        { salonName: rx },
        { serviceName: rx },
      ];
    }

    let sortObj = { createdAt: -1 };
    if (sortBy === "oldest") sortObj = { createdAt: 1 };
    else if (sortBy === "highest_amount") sortObj = { finalPrice: -1, createdAt: -1 };
    else if (sortBy === "lowest_amount") sortObj = { finalPrice: 1, createdAt: -1 };
    else if (sortBy === "appointment_date") sortObj = { startDateTime: 1 };

    const safePage = Math.max(1, Number(page) || 1);
    const safeLimit = Math.min(100, Math.max(1, Number(limit) || 25));
    const skip = (safePage - 1) * safeLimit;

    const [total, orders, countsRaw] = await Promise.all([
      Appointment.countDocuments(filter),
      Appointment.find(filter).sort(sortObj).skip(skip).limit(safeLimit).lean(),
      Appointment.aggregate([{ $group: { _id: "$status", count: { $sum: 1 } } }]),
    ]);

    const counts = {
      ALL: 0,
      PENDING: 0,
      ACCEPTED: 0,
      ASSIGNED: 0,
      IN_PROGRESS: 0,
      COMPLETED: 0,
      REJECTED: 0,
      CANCELLED: 0,
    };
    for (const row of countsRaw) {
      if (counts[row._id] !== undefined) counts[row._id] = row.count;
      counts.ALL += row.count;
    }

    return res.status(200).json({
      success: true,
      orders,
      counts,
      pagination: {
        total,
        page: safePage,
        limit: safeLimit,
        totalPages: Math.max(1, Math.ceil(total / safeLimit)),
      },
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

// GET /api/super-admin/orders/:appointmentId — complete order details & audit history
export const adminGetOrderDetails = async (req, res) => {
  try {
    const { appointmentId } = req.params;
    const appointment = await Appointment.findOne({ appointmentId }).lean();
    if (!appointment) {
      return res.status(404).json({ success: false, message: "Order not found" });
    }

    const [customer, partner, previousPartner, review, ledger] = await Promise.all([
      Suser.findOne({ suid: appointment.customerId })
        .select("-password -accesstoken -sessionAccesstoken -emailVerifyAccesstoken")
        .lean(),
      Sprovider.findOne({ sprovid: appointment.partnerId })
        .select("-password -accesstoken -sessionAccesstoken -emailVerifyAccesstoken")
        .lean(),
      appointment.previousPartnerId
        ? Sprovider.findOne({ sprovid: appointment.previousPartnerId })
            .select("sprovid name salonName mobile email partnerType")
            .lean()
        : null,
      SalonReview.findOne({ appointmentId }).lean(),
      PartnerSalesLedger.findOne({ appointmentId }).lean(),
    ]);

    return res.status(200).json({
      success: true,
      order: appointment,
      customer,
      partner,
      previousPartner,
      review,
      ledger,
      allowedTransitions: ADMIN_ALLOWED_TRANSITIONS[appointment.status] || [],
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

// GET /api/super-admin/orders/:appointmentId/eligible-partners — list partners for reassignment modal
export const adminGetEligiblePartnersForOrder = async (req, res) => {
  try {
    const { appointmentId } = req.params;
    const { search = "" } = req.query;

    const appointment = await Appointment.findOne({ appointmentId }).lean();
    if (!appointment) {
      return res.status(404).json({ success: false, message: "Order not found" });
    }

    const filter = {
      approvalStatus: "approved",
      isActive: true,
      sprovid: { $ne: appointment.partnerId },
    };

    if (search.trim()) {
      const rx = new RegExp(search.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
      filter.$or = [{ name: rx }, { salonName: rx }, { mobile: rx }, { email: rx }];
    }

    const [partners, cities, areas, overlappingAppts] = await Promise.all([
      Sprovider.find(filter)
        .select(
          "sprovid name salonName mobile email partnerType cityId localAreaId isOnline rankingPoints averageRating totalReviews offersHomeService offersShopService commissionBlocked"
        )
        .sort({ isOnline: -1, rankingPoints: -1, averageRating: -1 })
        .limit(100)
        .lean(),
      Scity.find({}).lean(),
      SlocalAria.find({}).lean(),
      Appointment.find({
        appointmentId: { $ne: appointmentId },
        appointmentDate: appointment.appointmentDate,
        status: { $in: ["PENDING", "ACCEPTED", "ASSIGNED", "IN_PROGRESS", "COMPLETED"] },
        startDateTime: { $lt: appointment.endDateTime },
        endDateTime: { $gt: appointment.startDateTime },
      })
        .select("partnerId appointmentId startTime endTime status")
        .lean(),
    ]);

    const cityMap = Object.fromEntries(cities.map((c) => [c.sctyid, c.name]));
    const areaMap = Object.fromEntries(areas.map((a) => [a.sloctyid, a.name]));
    const conflictMap = {};
    for (const a of overlappingAppts) {
      if (!conflictMap[a.partnerId]) conflictMap[a.partnerId] = [];
      conflictMap[a.partnerId].push({
        appointmentId: a.appointmentId,
        startTime: a.startTime,
        endTime: a.endTime,
        status: a.status,
      });
    }

    const enriched = partners.map((p) => {
      const conflicts = conflictMap[p.sprovid] || [];
      const supportsMode =
        appointment.serviceType === "home"
          ? p.offersHomeService !== false
          : p.offersShopService !== false;

      return {
        ...p,
        cityName: cityMap[p.cityId] || "",
        localAreaName: areaMap[p.localAreaId] || "",
        hasSlotConflict: conflicts.length > 0,
        conflicts,
        supportsServiceType: supportsMode,
        eligibleForSlot: conflicts.length === 0,
      };
    });

    return res.status(200).json({
      success: true,
      orderSummary: {
        appointmentId: appointment.appointmentId,
        appointmentDate: appointment.appointmentDate,
        startTime: appointment.startTime,
        endTime: appointment.endTime,
        serviceType: appointment.serviceType,
        currentPartnerId: appointment.partnerId,
        currentPartnerName: appointment.salonName || appointment.partnerName,
        status: appointment.status,
      },
      partners: enriched,
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

// PUT /api/super-admin/orders/:appointmentId/reject — Super Admin rejects order with required reason
export const adminRejectOrder = async (req, res) => {
  try {
    const { appointmentId } = req.params;
    const reason = String(req.body?.reason || "").trim();
    const adminName = req.admin?.name || "Super Admin";

    if (!reason || reason.length < 3) {
      return res.status(400).json({
        success: false,
        message: "Please provide a rejection reason (at least 3 characters).",
      });
    }

    const appointment = await Appointment.findOne({ appointmentId });
    if (!appointment) {
      return res.status(404).json({ success: false, message: "Order not found" });
    }

    if (TERMINAL_ORDER_STATUSES.includes(appointment.status)) {
      return res.status(400).json({
        success: false,
        message: `Cannot reject an order that is already ${appointment.status}.`,
      });
    }

    const prevStatus = appointment.status;
    appointment.status = "REJECTED";
    appointment.rejectionReason = reason;
    appointment.cancellationReason = reason;
    appointment.cancelledBy = "admin";
    appointment.rejectedAt = new Date();
    appointment.statusHistory.push({
      status: "REJECTED",
      changedBy: adminName,
      role: "admin",
      action: "ADMIN_REJECT",
      reason,
      meta: { previousStatus: prevStatus },
    });
    await appointment.save();

    await releaseSlotLocks(appointmentId);

    // Notify both customer and assigned partner
    await Promise.all([
      createNotification({
        recipientRole: "customer",
        recipientId: appointment.customerId,
        title: "Order Rejected by Admin",
        message: `Your order (${appointmentId}) was rejected. Reason: ${reason}`,
        type: "cancellation",
        appointmentId,
        url: `/customer?appointmentId=${encodeURIComponent(appointmentId)}`,
        pushEventKey: `ADMIN_REJECT_CUSTOMER:${appointmentId}`,
      }),
      createNotification({
        recipientRole: "partner",
        recipientId: appointment.partnerId,
        title: "Order Rejected by Admin",
        message: `Order ${appointmentId} (${appointment.serviceName}) was rejected by Super Admin. Reason: ${reason}`,
        type: "cancellation",
        appointmentId,
        url: `/partner/orders?appointmentId=${encodeURIComponent(appointmentId)}`,
        pushEventKey: `ADMIN_REJECT_PARTNER:${appointmentId}`,
      }),
    ]);

    return res.status(200).json({
      success: true,
      message: "Order rejected successfully. Customer and partner notified.",
      order: appointment,
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

// PUT /api/super-admin/orders/:appointmentId/cancel — Super Admin cancels order with recorded reason
export const adminCancelOrder = async (req, res) => {
  try {
    const { appointmentId } = req.params;
    const reason = String(req.body?.reason || "").trim();
    const adminName = req.admin?.name || "Super Admin";

    if (!reason || reason.length < 3) {
      return res.status(400).json({
        success: false,
        message: "Please provide a cancellation reason (at least 3 characters).",
      });
    }

    const appointment = await Appointment.findOne({ appointmentId });
    if (!appointment) {
      return res.status(404).json({ success: false, message: "Order not found" });
    }

    if (TERMINAL_ORDER_STATUSES.includes(appointment.status)) {
      return res.status(400).json({
        success: false,
        message: `Cannot cancel an order that is already ${appointment.status}.`,
      });
    }

    const prevStatus = appointment.status;
    appointment.status = "CANCELLED";
    appointment.cancellationReason = reason;
    appointment.cancelledBy = "admin";
    appointment.cancelledAt = new Date();
    appointment.statusHistory.push({
      status: "CANCELLED",
      changedBy: adminName,
      role: "admin",
      action: "ADMIN_CANCEL",
      reason,
      meta: { previousStatus: prevStatus },
    });
    await appointment.save();

    await releaseSlotLocks(appointmentId);

    // Notify both customer and assigned partner (no penalty deducted for admin cancellation)
    await Promise.all([
      createNotification({
        recipientRole: "customer",
        recipientId: appointment.customerId,
        title: "Order Cancelled by Support",
        message: `Your order (${appointmentId}) has been cancelled. Reason: ${reason}`,
        type: "cancellation",
        appointmentId,
        url: `/customer?appointmentId=${encodeURIComponent(appointmentId)}`,
        pushEventKey: `ADMIN_CANCEL_CUSTOMER:${appointmentId}`,
      }),
      createNotification({
        recipientRole: "partner",
        recipientId: appointment.partnerId,
        title: "Order Cancelled by Admin",
        message: `Order ${appointmentId} (${appointment.serviceName}) was cancelled by Super Admin. Time slot released. Reason: ${reason}`,
        type: "cancellation",
        appointmentId,
        url: `/partner/orders?appointmentId=${encodeURIComponent(appointmentId)}`,
        pushEventKey: `ADMIN_CANCEL_PARTNER:${appointmentId}`,
      }),
    ]);

    return res.status(200).json({
      success: true,
      message: "Order cancelled successfully. Slot released and parties notified.",
      order: appointment,
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

// PUT /api/super-admin/orders/:appointmentId/reassign — Transfer order from one partner to another
export const adminReassignOrderPartner = async (req, res) => {
  let newLockCreated = false;
  let appointmentRef = null;
  try {
    const { appointmentId } = req.params;
    const { newPartnerId, reason = "", keepStatus = false } = req.body;
    const adminName = req.admin?.name || "Super Admin";

    if (!newPartnerId || !String(newPartnerId).trim()) {
      return res.status(400).json({
        success: false,
        message: "Please select a new partner to reassign this order to.",
      });
    }

    const cleanNewPartnerId = String(newPartnerId).trim();
    const cleanReason = String(reason || "").trim() || "Reassigned by Super Admin";

    const [appointment, newPartner] = await Promise.all([
      Appointment.findOne({ appointmentId }),
      Sprovider.findOne({ sprovid: cleanNewPartnerId }),
    ]);

    if (!appointment) {
      return res.status(404).json({ success: false, message: "Order not found" });
    }
    appointmentRef = appointment;

    if (TERMINAL_ORDER_STATUSES.includes(appointment.status)) {
      return res.status(400).json({
        success: false,
        message: `Cannot reassign an order that is already ${appointment.status}.`,
      });
    }

    if (!newPartner) {
      return res.status(404).json({ success: false, message: "Selected new partner not found" });
    }

    if (newPartner.approvalStatus !== "approved" || newPartner.isActive === false) {
      return res.status(400).json({
        success: false,
        message: "Selected partner must be approved and active to receive reassigned orders.",
      });
    }

    if (appointment.partnerId === cleanNewPartnerId) {
      return res.status(400).json({
        success: false,
        message: "This order is already assigned to the selected partner.",
      });
    }

    // Check overlapping active bookings for the new partner
    const overlapping = await Appointment.findOne({
      partnerId: cleanNewPartnerId,
      appointmentId: { $ne: appointmentId },
      appointmentDate: appointment.appointmentDate,
      status: { $in: ["PENDING", "ACCEPTED", "ASSIGNED", "IN_PROGRESS", "COMPLETED"] },
      startDateTime: { $lt: appointment.endDateTime },
      endDateTime: { $gt: appointment.startDateTime },
    }).lean();

    if (overlapping) {
      return res.status(409).json({
        success: false,
        message: `${newPartner.salonName || newPartner.name} already has a booking (${overlapping.appointmentId}) overlapping ${appointment.startTime}–${appointment.endTime}.`,
      });
    }

    const startMin = timeToMinutes(appointment.startTime);
    const endMin =
      timeToMinutes(appointment.endTime) ??
      (startMin !== null ? startMin + Number(appointment.serviceDurationMinutes || 30) : null);

    // Swap atomic slot locks: remove old locks, acquire new partner locks (rollback if failed)
    const oldPartnerId = appointment.partnerId;
    const oldPartnerName = appointment.salonName || appointment.partnerName;
    const newPartnerDisplay = newPartner.salonName || newPartner.name;
    const previousStatus = appointment.status;
    const nextStatus = keepStatus && previousStatus === "IN_PROGRESS" ? "IN_PROGRESS" : "ASSIGNED";

    if (startMin !== null && endMin !== null) {
      // First release existing locks for this appointmentId, then acquire for the new partner
      await releaseSlotLocks(appointmentId);
      const lockRes = await acquireSlotLocks(
        cleanNewPartnerId,
        appointment.appointmentDate,
        startMin,
        endMin,
        appointmentId
      );
      if (!lockRes.acquired) {
        // Restore old partner locks immediately on race condition
        await acquireSlotLocks(oldPartnerId, appointment.appointmentDate, startMin, endMin, appointmentId).catch(() => {});
        return res.status(409).json({
          success: false,
          message: "Could not lock this time slot for the new partner due to a simultaneous booking.",
        });
      }
      newLockCreated = true;
    }

    const now = new Date();
    const reassignmentEntry = {
      fromPartnerId: oldPartnerId,
      fromPartnerName: oldPartnerName,
      toPartnerId: newPartner.sprovid,
      toPartnerName: newPartnerDisplay,
      previousStatus,
      newStatus: nextStatus,
      changedBy: adminName,
      reason: cleanReason,
      at: now,
    };

    appointment.previousPartnerId = oldPartnerId;
    appointment.previousPartnerName = oldPartnerName;
    appointment.partnerId = newPartner.sprovid;
    appointment.partnerName = newPartner.name;
    appointment.salonName = newPartnerDisplay;
    appointment.partnerType = newPartner.partnerType || "individual";
    appointment.status = nextStatus;
    appointment.assignedAt = now;
    appointment.reassignedAt = now;
    appointment.reassignedBy = adminName;
    appointment.reassignmentHistory.push(reassignmentEntry);
    appointment.statusHistory.push({
      status: nextStatus,
      changedBy: adminName,
      role: "admin",
      action: "PARTNER_REASSIGNED",
      reason: cleanReason,
      meta: {
        fromPartnerId: oldPartnerId,
        fromPartnerName: oldPartnerName,
        toPartnerId: newPartner.sprovid,
        toPartnerName: newPartnerDisplay,
        previousStatus,
      },
      at: now,
    });

    // Save within a transaction if replica set supports it, else direct save
    const session = await mongoose.startSession();
    try {
      await session.withTransaction(async () => {
        await appointment.save({ session });
      });
    } catch (txErr) {
      // Fallback for standalone MongoDB without transaction support
      if (txErr.message?.includes("Transaction") || txErr.code === 20) {
        await appointment.save();
      } else {
        throw txErr;
      }
    } finally {
      await session.endSession();
    }

    const eventStamp = now.getTime();
    await Promise.all([
      // Notify previous partner (order transferred away; they can no longer process it)
      createNotification({
        recipientRole: "partner",
        recipientId: oldPartnerId,
        title: "Order Reassigned",
        message: `Order ${appointmentId} (${appointment.serviceName}) has been reassigned to another partner by Super Admin. Reason: ${cleanReason}`,
        type: "reassignment",
        appointmentId,
        url: "/partner/orders",
        pushEventKey: `REASSIGN_OLD:${appointmentId}:${eventStamp}`,
      }),
      // Notify newly assigned partner
      createNotification({
        recipientRole: "partner",
        recipientId: newPartner.sprovid,
        title: "New Order Assigned to You!",
        message: `Super Admin assigned order ${appointmentId} (${appointment.serviceName}) on ${appointment.appointmentDate} at ${appointment.startTime} to you.`,
        type: "booking",
        appointmentId,
        url: `/partner/orders?appointmentId=${encodeURIComponent(appointmentId)}`,
        pushEventKey: `REASSIGN_NEW:${appointmentId}:${eventStamp}`,
      }),
      // Notify customer about partner change
      createNotification({
        recipientRole: "customer",
        recipientId: appointment.customerId,
        title: "Booking Partner Updated",
        message: `Your order (${appointmentId}) has been reassigned from ${oldPartnerName} to ${newPartnerDisplay}. Your time slot (${appointment.appointmentDate}, ${appointment.startTime}) remains confirmed.`,
        type: "reassignment",
        appointmentId,
        url: `/customer?appointmentId=${encodeURIComponent(appointmentId)}`,
        pushEventKey: `REASSIGN_CUST:${appointmentId}:${eventStamp}`,
      }),
    ]);

    return res.status(200).json({
      success: true,
      message: `Order reassigned from ${oldPartnerName} to ${newPartnerDisplay}. All parties notified.`,
      order: appointment,
    });
  } catch (error) {
    if (newLockCreated && appointmentRef) {
      await releaseSlotLocks(appointmentRef.appointmentId).catch(() => {});
    }
    console.error("adminReassignOrderPartner error:", error);
    return res.status(500).json({ success: false, message: error.message });
  }
};

// PUT /api/super-admin/orders/:appointmentId/status — controlled administrative status update
export const adminUpdateOrderStatus = async (req, res) => {
  try {
    const { appointmentId } = req.params;
    const nextStatus = String(req.body?.status || "").toUpperCase();
    const reason = String(req.body?.reason || "").trim();
    const adminName = req.admin?.name || "Super Admin";

    if (!ADMIN_ORDER_STATUSES.includes(nextStatus)) {
      return res.status(400).json({ success: false, message: `Invalid status: ${nextStatus}` });
    }

    if ((nextStatus === "REJECTED" || nextStatus === "CANCELLED") && reason.length < 3) {
      return res.status(400).json({
        success: false,
        message: `A reason is required when marking an order as ${nextStatus}.`,
      });
    }

    const [appointment, settings] = await Promise.all([
      Appointment.findOne({ appointmentId }),
      getPlatformSettings(),
    ]);

    if (!appointment) {
      return res.status(404).json({ success: false, message: "Order not found" });
    }

    const current = appointment.status;
    if (current === nextStatus) {
      return res.status(200).json({ success: true, message: `Order is already ${nextStatus}.`, order: appointment });
    }

    if (!ADMIN_ALLOWED_TRANSITIONS[current]?.includes(nextStatus)) {
      return res.status(400).json({
        success: false,
        message: `Cannot transition order from ${current} to ${nextStatus}.`,
      });
    }

    const now = new Date();
    appointment.status = nextStatus;

    if (nextStatus === "ACCEPTED") appointment.acceptedAt = now;
    if (nextStatus === "ASSIGNED") appointment.assignedAt = now;
    if (nextStatus === "IN_PROGRESS") appointment.inProgressAt = now;
    if (nextStatus === "COMPLETED") {
      appointment.completedAt = now;
      appointment.paymentStatus = "paid";
      const ptsRes = await awardPartnerPoints({
        partnerId: appointment.partnerId,
        appointmentId,
        type: "ORDER_COMPLETED",
        points: Number(settings.pointsOrderCompleted) || 10,
        description: `Completed appointment ${appointmentId} (marked by Super Admin)`,
      });
      if (ptsRes.awarded) appointment.pointsAwardedForCompletion = true;
      const saleRes = await recordCompletedSaleAndCheckCommission(appointment, settings);
      if (saleRes.recorded || saleRes.duplicate) appointment.salesRecorded = true;
    }
    if (nextStatus === "REJECTED") {
      appointment.rejectedAt = now;
      appointment.rejectionReason = reason;
      appointment.cancellationReason = reason;
      appointment.cancelledBy = "admin";
      await releaseSlotLocks(appointmentId);
    }
    if (nextStatus === "CANCELLED") {
      appointment.cancelledAt = now;
      appointment.cancellationReason = reason;
      appointment.cancelledBy = "admin";
      await releaseSlotLocks(appointmentId);
    }

    appointment.statusHistory.push({
      status: nextStatus,
      changedBy: adminName,
      role: "admin",
      action: "ADMIN_STATUS_CHANGE",
      reason: reason || `Status updated from ${current} to ${nextStatus} by Super Admin`,
      meta: { previousStatus: current },
      at: now,
    });

    await appointment.save();

    await Promise.all([
      createNotification({
        recipientRole: "customer",
        recipientId: appointment.customerId,
        title: `Order Status Updated: ${nextStatus.replace("_", " ")}`,
        message: `Your order (${appointmentId}) is now ${nextStatus.replace("_", " ")}.${reason ? ` Note: ${reason}` : ""}`,
        type: "booking",
        appointmentId,
        url: `/customer?appointmentId=${encodeURIComponent(appointmentId)}`,
        pushEventKey: `ADMIN_STATUS_CUST:${appointmentId}:${nextStatus}:${now.getTime()}`,
      }),
      createNotification({
        recipientRole: "partner",
        recipientId: appointment.partnerId,
        title: `Order Status Updated: ${nextStatus.replace("_", " ")}`,
        message: `Order ${appointmentId} was updated to ${nextStatus.replace("_", " ")} by Super Admin.${reason ? ` Note: ${reason}` : ""}`,
        type: "booking",
        appointmentId,
        url: `/partner/orders?appointmentId=${encodeURIComponent(appointmentId)}`,
        pushEventKey: `ADMIN_STATUS_PART:${appointmentId}:${nextStatus}:${now.getTime()}`,
      }),
    ]);

    return res.status(200).json({
      success: true,
      message: `Order status updated to ${nextStatus.replace("_", " ")}.`,
      order: appointment,
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

// 7.9 Payment Management
export const adminGetCommissionPayments = async (req, res) => {
  try {
    const { status, search } = req.query;
    const filter = {};
    if (status && status !== "ALL") filter.status = status.toUpperCase();
    if (search?.trim()) {
      const rx = new RegExp(search.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
      filter.$or = [{ paymentId: rx }, { partnerName: rx }, { partnerId: rx }];
    }

    const [payments, summaryAgg, revenueAgg] = await Promise.all([
      CommissionPayment.find(filter).sort({ createdAt: -1 }).lean(),
      CommissionPayment.aggregate([
        { $group: { _id: "$status", total: { $sum: "$amountDue" }, count: { $sum: 1 } } },
      ]),
      Appointment.aggregate([
        { $match: { status: "COMPLETED" } },
        { $group: { _id: null, markupRevenue: { $sum: "$markupAmount" } } },
      ]),
    ]);

    const summary = {
      paidTotal: 0,
      paidCount: 0,
      pendingTotal: 0,
      pendingCount: 0,
      failedCount: 0,
      markupRevenue: revenueAgg[0]?.markupRevenue || 0,
    };
    for (const s of summaryAgg) {
      if (s._id === "PAID") { summary.paidTotal = s.total; summary.paidCount = s.count; }
      if (s._id === "PENDING") { summary.pendingTotal = s.total; summary.pendingCount = s.count; }
      if (s._id === "FAILED") { summary.failedCount = s.count; }
    }
    summary.totalPlatformRevenue = Math.round((summary.paidTotal + summary.markupRevenue) * 100) / 100;

    return res.status(200).json({ success: true, payments, summary });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

export const adminMarkCommissionPaid = async (req, res) => {
  try {
    const { paymentId } = req.params;
    const { transactionReference = "" } = req.body;
    const payment = await CommissionPayment.findOne({ paymentId });
    if (!payment) return res.status(404).json({ success: false, message: "Commission record not found" });

    const result = await finalizeCommissionPayment({
      payment,
      gateway: "manual_admin",
      transactionReference: transactionReference || `ADMIN-VERIFIED-${Date.now()}`,
    });

    return res.status(200).json({
      success: true,
      message: "Commission marked as paid and partner unlocked",
      payment: result.payment,
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

// ======================================================
// PARTNER YOUTUBE VIDEO SHOWCASE (Super Admin Only, max 5)
// ======================================================

const MAX_YOUTUBE_VIDEOS = 5;

// POST /api/super-admin/partners/:sprovid/videos
export const adminAddPartnerVideo = async (req, res) => {
  try {
    const { sprovid } = req.params;
    const { url, title = "", description = "" } = req.body;
    const adminName = req.admin?.name || "Super Admin";

    const youtubeId = extractYouTubeVideoId(url);
    if (!youtubeId) {
      return res.status(400).json({
        success: false,
        message: "Please enter a valid YouTube video URL (watch, youtu.be, Shorts, Embed, or Live link).",
      });
    }

    const partner = await Sprovider.findOne({ sprovid });
    if (!partner) {
      return res.status(404).json({ success: false, message: "Partner not found" });
    }

    const existingVideos = Array.isArray(partner.youtubeVideos) ? partner.youtubeVideos : [];

    if (existingVideos.length >= MAX_YOUTUBE_VIDEOS) {
      return res.status(400).json({
        success: false,
        code: "MAX_VIDEOS_REACHED",
        message: `Maximum ${MAX_YOUTUBE_VIDEOS} YouTube videos allowed per partner. Delete an existing video to add a new one.`,
      });
    }

    if (existingVideos.some((v) => v.youtubeId === youtubeId)) {
      return res.status(409).json({
        success: false,
        message: "This YouTube video is already added for this partner.",
      });
    }

    const newVideo = {
      videoId: makeId("YT"),
      youtubeId,
      url: String(url).trim(),
      title: String(title || "").trim().slice(0, 120),
      description: String(description || "").trim().slice(0, 300),
      addedBy: adminName,
      addedAt: new Date(),
    };

    partner.youtubeVideos.push(newVideo);
    await partner.save();

    return res.status(201).json({
      success: true,
      message: "YouTube video added to partner showcase.",
      video: newVideo,
      youtubeVideos: partner.youtubeVideos,
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

// PUT /api/super-admin/partners/:sprovid/videos/:videoId
export const adminUpdatePartnerVideo = async (req, res) => {
  try {
    const { sprovid, videoId } = req.params;
    const { url, title, description } = req.body;

    const partner = await Sprovider.findOne({ sprovid });
    if (!partner) {
      return res.status(404).json({ success: false, message: "Partner not found" });
    }

    const idx = (partner.youtubeVideos || []).findIndex((v) => v.videoId === videoId);
    if (idx === -1) {
      return res.status(404).json({ success: false, message: "Video not found" });
    }

    if (url !== undefined) {
      const youtubeId = extractYouTubeVideoId(url);
      if (!youtubeId) {
        return res.status(400).json({
          success: false,
          message: "Please enter a valid YouTube video URL.",
        });
      }
      const duplicate = partner.youtubeVideos.some(
        (v, i) => i !== idx && v.youtubeId === youtubeId
      );
      if (duplicate) {
        return res.status(409).json({
          success: false,
          message: "Another entry already uses this YouTube video.",
        });
      }
      partner.youtubeVideos[idx].url = String(url).trim();
      partner.youtubeVideos[idx].youtubeId = youtubeId;
    }

    if (title !== undefined) {
      partner.youtubeVideos[idx].title = String(title).trim().slice(0, 120);
    }
    if (description !== undefined) {
      partner.youtubeVideos[idx].description = String(description).trim().slice(0, 300);
    }

    partner.markModified("youtubeVideos");
    await partner.save();

    return res.status(200).json({
      success: true,
      message: "YouTube video updated successfully.",
      video: partner.youtubeVideos[idx],
      youtubeVideos: partner.youtubeVideos,
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

// DELETE /api/super-admin/partners/:sprovid/videos/:videoId
export const adminDeletePartnerVideo = async (req, res) => {
  try {
    const { sprovid, videoId } = req.params;

    const partner = await Sprovider.findOne({ sprovid });
    if (!partner) {
      return res.status(404).json({ success: false, message: "Partner not found" });
    }

    const before = (partner.youtubeVideos || []).length;
    partner.youtubeVideos = (partner.youtubeVideos || []).filter((v) => v.videoId !== videoId);

    if (partner.youtubeVideos.length === before) {
      return res.status(404).json({ success: false, message: "Video not found" });
    }

    await partner.save();

    return res.status(200).json({
      success: true,
      message: "YouTube video deleted successfully.",
      youtubeVideos: partner.youtubeVideos,
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};
