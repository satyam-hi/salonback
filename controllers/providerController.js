import Sprovider from "../models/providerModel.js";
import Ssuperadmin from "../models/superAminModel.js";
import Scity from "../models/cityModel.js";
import SlocalAria from "../models/localAriaModel.js";
import Sservices from "../models/servicesModel.js";
import SalonService from "../models/salonServiceModel.js";
import SalonReview from "../models/salonReviewModel.js";
import Appointment from "../models/appointmentModel.js";
import PartnerPointsTransaction from "../models/partnerPointsTransactionModel.js";
import PartnerSalesLedger from "../models/partnerSalesLedgerModel.js";
import CommissionPayment from "../models/commissionPaymentModel.js";
import Notification from "../models/notificationModel.js";
import jwt from "jsonwebtoken";
import { sendEmail } from "../utils/sendEmail.js";
import {
  getPlatformSettings,
  calculateServicePricing,
  getOrCreateAvailability,
} from "../utils/salonHelpers.js";

const JWT_SECRET = () => process.env.JWT_SECRET || "SECRET_KEY";

const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// Public search & discover salon partners with ranking priority
export const getAllProvider = async (req, res) => {
  try {
    const {
      cityId,
      localAreaId,
      serviceId,       // category ssrvcid
      categoryId,      // alias for serviceId
      serviceType,     // "home" | "shop"
      partnerType,     // "individual" | "salon"
      onlineOnly,      // "true"
      search,          // partner name, salon name, or service name
      sortBy = "rank", // "rank" | "rating" | "newest"
      includeAll,      // for admin only (not trusted unless explicitly querying marketplace)
      page = 1,
      limit = 12,
    } = req.query;

    const filter = {};

    // Public marketplace discovery shows only approved & active partners
    if (includeAll !== "true") {
      filter.approvalStatus = "approved";
      filter.isActive = true;
    }

    if (cityId) filter.cityId = cityId;

    if (localAreaId) {
      filter.$or = [
        { localAreaId },
        { coverageAreaIds: { $in: [localAreaId] } },
      ];
    }

    if (partnerType && ["individual", "salon"].includes(partnerType)) {
      filter.partnerType = partnerType;
    }

    if (onlineOnly === "true") {
      filter.isOnline = true;
    }

    if (serviceType === "home") {
      filter.offersHomeService = true;
    } else if (serviceType === "shop") {
      filter.offersShopService = true;
    }

    const activeCatId = categoryId || serviceId;
    let serviceMatchedPartnerIds = null;

    if (activeCatId) {
      const catServices = await SalonService.find({
        categoryId: activeCatId,
        isActive: true,
      }).distinct("sprovid");

      filter.$and = filter.$and || [];
      filter.$and.push({
        $or: [
          { serviceIds: { $in: [activeCatId] } },
          { sprovid: { $in: catServices } },
        ],
      });
    }

    if (search && search.trim()) {
      const rx = new RegExp(escapeRegex(search.trim()), "i");
      serviceMatchedPartnerIds = await SalonService.find({
        isActive: true,
        $or: [{ name: rx }, { description: rx }, { categoryName: rx }],
      }).distinct("sprovid");

      filter.$and = filter.$and || [];
      filter.$and.push({
        $or: [
          { name: rx },
          { salonName: rx },
          { address: rx },
          { sprovid: { $in: serviceMatchedPartnerIds } },
        ],
      });
    }

    const currentPage = Math.max(1, Number(page) || 1);
    const pageLimit = Math.min(50, Math.max(1, Number(limit) || 12));
    const skip = (currentPage - 1) * pageLimit;

    let sortObj = { isOnline: -1, rankingPoints: -1, averageRating: -1, createdAt: -1 };
    if (sortBy === "rating") {
      sortObj = { averageRating: -1, rankingPoints: -1, totalReviews: -1 };
    } else if (sortBy === "newest") {
      sortObj = { createdAt: -1 };
    } else if (sortBy === "points") {
      sortObj = { rankingPoints: -1, averageRating: -1 };
    }

    const [totalProviders, providers, settings, cities, areas, categories] = await Promise.all([
      Sprovider.countDocuments(filter),
      Sprovider.find(filter)
        .select("-password -accesstoken -sessionAccesstoken -emailVerifyAccesstoken -mobile")
        .sort(sortObj)
        .skip(skip)
        .limit(pageLimit)
        .lean(),
      getPlatformSettings(),
      Scity.find({}).lean(),
      SlocalAria.find({}).lean(),
      Sservices.find({}).lean(),
    ]);

    const cityMap = Object.fromEntries(cities.map((c) => [c.sctyid, c.name]));
    const areaMap = Object.fromEntries(areas.map((a) => [a.sloctyid, a.name]));
    const catMap = Object.fromEntries(categories.map((c) => [c.ssrvcid, c.name]));

    const partnerIds = providers.map((p) => p.sprovid);
    const servicesByPartner = await SalonService.find({
      sprovid: { $in: partnerIds },
      isActive: true,
    })
      .sort({ partnerPrice: 1 })
      .lean();

    const serviceMap = {};
    for (const s of servicesByPartner) {
      if (!serviceMap[s.sprovid]) serviceMap[s.sprovid] = [];
      const pricing = calculateServicePricing(s.partnerPrice, settings.customerMarkupPercent);
      serviceMap[s.sprovid].push({
        ...s,
        ...pricing,
      });
    }

    const enrichedProviders = providers.map((p) => {
      const pServices = serviceMap[p.sprovid] || [];
      const minFinalPrice = pServices.length
        ? Math.min(...pServices.map((s) => s.finalPrice))
        : null;
      return {
        ...p,
        cityName: cityMap[p.cityId] || "",
        localAreaName: areaMap[p.localAreaId] || "",
        categoryNames: (p.serviceIds || []).map((id) => catMap[id]).filter(Boolean),
        servicesCount: pServices.length,
        startingPrice: minFinalPrice,
        servicesPreview: pServices.slice(0, 4),
        offersHomeService: p.offersHomeService || pServices.some((s) => s.serviceType === "home" || s.serviceType === "both"),
        offersShopService: p.offersShopService || pServices.some((s) => s.serviceType === "shop" || s.serviceType === "both"),
      };
    });

    return res.status(200).json({
      success: true,
      message: "Providers fetched successfully",
      providers: enrichedProviders,
      markupPercent: settings.customerMarkupPercent,
      pagination: {
        total: totalProviders,
        page: currentPage,
        limit: pageLimit,
        totalPages: Math.max(1, Math.ceil(totalProviders / pageLimit)),
      },
    });
  } catch (error) {
    console.error("Error fetching provider:", error);
    return res.status(500).json({
      success: false,
      message: "Internal Server Error",
      error: error.message,
    });
  }
};

export const registerProvider = async (req, res) => {
  try {
    const {
      name,
      email,
      password,
      mobile,
      partnerType = "individual",
      salonName = "",
      cityId,
      localAreaId,
      address = "",
      coverageAreaIds = [],
      serviceIds = [],
      bio = "",
      experienceYears = 0,
      offersHomeService = true,
      offersShopService = false,
      profileImage = "",
      shopImages = [],
      businessDetails = {},
    } = req.body;

    if (!name?.trim() || !email?.trim() || !password || !mobile?.trim()) {
      return res.status(400).json({
        success: false,
        message: "Full name, email, mobile number, and password are required",
      });
    }

    if (String(password).length < 6) {
      return res.status(400).json({
        success: false,
        message: "Password must be at least 6 characters",
      });
    }

    if (partnerType === "salon" && !salonName?.trim()) {
      return res.status(400).json({
        success: false,
        message: "Salon/Shop name is required for Salon Owner accounts",
      });
    }

    const cleanEmail = email.trim().toLowerCase();
    const existingProvider = await Sprovider.findOne({ email: cleanEmail });
    if (existingProvider) {
      return res.status(409).json({
        success: false,
        message: "Email is already registered",
      });
    }

    const sprovid = `SPROVIDER-${Date.now()}`;
    const emailVerifyAccesstoken = `${Math.floor(100000 + Math.random() * 900000)}`;

    const newProvider = await Sprovider.create({
      sprovid,
      name: name.trim(),
      email: cleanEmail,
      mobile: String(mobile).trim(),
      password,
      partnerType: partnerType === "salon" ? "salon" : "individual",
      salonName: salonName.trim(),
      address: address.trim(),
      bio: bio.trim(),
      experienceYears: Math.max(0, Number(experienceYears) || 0),
      profileImage,
      shopImages: Array.isArray(shopImages) ? shopImages.filter(Boolean) : [],
      offersHomeService: Boolean(offersHomeService),
      offersShopService: partnerType === "salon" ? true : Boolean(offersShopService),
      cityId: cityId || null,
      localAreaId: localAreaId || null,
      coverageAreaIds: Array.isArray(coverageAreaIds) ? coverageAreaIds : [],
      serviceIds: Array.isArray(serviceIds) ? serviceIds : [],
      businessDetails,
      approvalStatus: "pending",
      isActive: true,
      isOnline: false,
      status: "active",
      amount_due: "0.00",
      emailVerifyAccesstoken,
      emailVerify: false,
      subscription: {
        active: true,
        plan: "commission",
        amount: 0,
        currency: "INR",
        startDate: new Date(),
        status: "active",
      },
    });

    await getOrCreateAvailability(sprovid);

    const emailSent = await sendEmail(
      cleanEmail,
      "Verify Your saty-salon Partner Account",
      `Your verification OTP is: ${emailVerifyAccesstoken}`
    );

    const providerResponse = newProvider.toObject();
    delete providerResponse.password;
    delete providerResponse.emailVerifyAccesstoken;

    return res.status(201).json({
      success: true,
      message: emailSent
        ? "Registration successful! Check your email for OTP. Admin approval is required before going live."
        : "Registration successful! Verify your OTP and wait for Super Admin approval.",
      provider: providerResponse,
      ...(process.env.NODE_ENV !== "production" && !emailSent ? { devOtp: emailVerifyAccesstoken } : {}),
    });
  } catch (error) {
    console.error("Error registering provider:", error);
    return res.status(500).json({
      success: false,
      message: "Internal Server Error",
      error: error.message,
    });
  }
};

export const verifyProviderEmail = async (req, res) => {
  try {
    const { email, password, otp } = req.body;

    if (!email || !otp) {
      return res.status(400).json({
        success: false,
        message: "Email and OTP are required",
      });
    }

    const provider = await Sprovider.findOne({ email: email.trim().toLowerCase() });
    if (!provider) {
      return res.status(404).json({ success: false, message: "Provider not found" });
    }

    if (provider.emailVerifyAccesstoken !== String(otp).trim()) {
      return res.status(400).json({ success: false, message: "Invalid OTP" });
    }

    provider.emailVerify = true;
    provider.emailVerifyAccesstoken = "";
    if (password && String(password).length >= 6) {
      provider.password = password;
    }
    await provider.save();

    return res.status(200).json({
      success: true,
      message: "Email verified successfully. You can now log in.",
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

export const providerForgotPassword = async (req, res) => {
  try {
    const { email } = req.body;
    if (!email) {
      return res.status(400).json({ success: false, message: "Email is required" });
    }

    const provider = await Sprovider.findOne({ email: email.trim().toLowerCase() });
    if (!provider) {
      return res.status(404).json({ success: false, message: "Provider not found" });
    }

    const otp = `${Math.floor(100000 + Math.random() * 900000)}`;
    provider.emailVerifyAccesstoken = otp;
    await provider.save();

    const emailSent = await sendEmail(
      provider.email,
      "Reset Your Partner Password",
      `Your password reset OTP is: ${otp}`
    );

    return res.status(200).json({
      success: true,
      message: "OTP sent to your email",
      ...(process.env.NODE_ENV !== "production" && !emailSent ? { devOtp: otp } : {}),
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

export const loginProvider = async (req, res) => {
  try {
    const { email, password } = req.body;
    if (!email || !password) {
      return res.status(400).json({
        success: false,
        message: "Email and password are required",
      });
    }

    const provider = await Sprovider.findOne({ email: email.trim().toLowerCase() });
    if (!provider) {
      return res.status(404).json({ success: false, message: "Partner account not found" });
    }

    if (provider.isActive === false) {
      return res.status(403).json({
        success: false,
        message: "Your partner account has been deactivated by admin.",
      });
    }

    if (!provider.emailVerify) {
      return res.status(401).json({
        success: false,
        message: "Please verify your email first",
      });
    }

    const isMatch = await provider.comparePassword(password);
    if (!isMatch) {
      return res.status(400).json({ success: false, message: "Incorrect password" });
    }

    const token = jwt.sign(
      { id: provider.sprovid, email: provider.email, role: provider.roll || "2" },
      JWT_SECRET(),
      { expiresIn: "7d" }
    );

    provider.accesstoken = token;
    await provider.save();

    const providerData = provider.toObject();
    delete providerData.password;
    delete providerData.emailVerifyAccesstoken;

    return res.status(200).json({
      success: true,
      message: "Login successful",
      token,
      provider: providerData,
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

export const logoutProvider = async (req, res) => {
  try {
    const sprovid = req.body?.sprovid || req.provider?.id;
    if (sprovid) {
      const provider = await Sprovider.findOne({ sprovid });
      if (provider) {
        provider.accesstoken = "";
        await provider.save();
      }
    }
    return res.status(200).json({
      success: true,
      message: "Logout successful",
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

// Public single partner profile with active services, reviews, location names & markup prices
// Partner's mobile number is hidden publicly and only returned to the partner themselves or Super Admin
export const getProviderById = async (req, res) => {
  try {
    const { sprovid } = req.params;

    // Determine if caller is the partner owner or a verified Super Admin
    let canViewPrivateContact = false;
    const rawAuth = req.headers.authorization || "";
    const bearerToken = rawAuth.startsWith("Bearer ") ? rawAuth.replace("Bearer ", "").trim() : "";
    const rawCode = rawAuth.startsWith("Bearer ") ? bearerToken : rawAuth.trim();

    if (bearerToken) {
      try {
        const decoded = jwt.verify(bearerToken, JWT_SECRET());
        if (decoded?.id === sprovid) {
          const ownCheck = await Sprovider.findOne({ sprovid, accesstoken: bearerToken }).select("_id").lean();
          if (ownCheck) canViewPrivateContact = true;
        }
      } catch {
        // Not a valid partner JWT — keep private contact hidden
      }
    }
    if (!canViewPrivateContact && rawCode) {
      const admin = await Ssuperadmin.findOne({ adminCode: rawCode }).select("_id").lean();
      if (admin) canViewPrivateContact = true;
    }

    const selectFields = canViewPrivateContact
      ? "-password -accesstoken -sessionAccesstoken -emailVerifyAccesstoken"
      : "-password -accesstoken -sessionAccesstoken -emailVerifyAccesstoken -mobile";

    const provider = await Sprovider.findOne({ sprovid })
      .select(selectFields)
      .lean();

    if (!provider) {
      return res.status(404).json({ success: false, message: "Partner not found" });
    }

    const [settings, services, reviews, city, area, coverageAreas, availability] =
      await Promise.all([
        getPlatformSettings(),
        SalonService.find({ sprovid, isActive: true }).sort({ categoryName: 1, partnerPrice: 1 }).lean(),
        SalonReview.find({ partnerId: sprovid }).sort({ createdAt: -1 }).limit(50).lean(),
        provider.cityId ? Scity.findOne({ sctyid: provider.cityId }).lean() : null,
        provider.localAreaId ? SlocalAria.findOne({ sloctyid: provider.localAreaId }).lean() : null,
        provider.coverageAreaIds?.length
          ? SlocalAria.find({ sloctyid: { $in: provider.coverageAreaIds } }).lean()
          : [],
        getOrCreateAvailability(sprovid),
      ]);

    const enrichedServices = services.map((s) => ({
      ...s,
      ...calculateServicePricing(s.partnerPrice, settings.customerMarkupPercent),
    }));

    return res.status(200).json({
      success: true,
      message: "Partner fetched successfully",
      provider: {
        ...provider,
        cityName: city?.name || "",
        localAreaName: area?.name || "",
        coverageAreas: coverageAreas.map((a) => ({ sloctyid: a.sloctyid, name: a.name })),
      },
      services: enrichedServices,
      reviews,
      availability,
      markupPercent: settings.customerMarkupPercent,
      bookingWindowDays: settings.bookingWindowDays,
    });
  } catch (error) {
    console.error("Error fetching partner:", error);
    return res.status(500).json({ success: false, message: error.message });
  }
};

export const verifyProviderToken = async (req, res) => {
  const { token, id, role } = req.body;
  if (!token || !id || !role) {
    return res.status(400).json({
      success: false,
      valid: false,
      message: "Token, id and role are required",
    });
  }

  try {
    jwt.verify(token, JWT_SECRET());
    const user = await Sprovider.findOne({ sprovid: id, accesstoken: token });
    if (!user || user.isActive === false) {
      return res.json({
        success: false,
        valid: false,
        message: "Invalid token or partner inactive",
      });
    }
    return res.json({ success: true, valid: true });
  } catch (err) {
    return res.json({
      success: false,
      valid: false,
      message: "Error verifying token",
    });
  }
};

export const updateProviderProfile = async (req, res) => {
  try {
    const { sprovid } = req.params;
    if (req.provider?.id && req.provider.id !== sprovid) {
      return res.status(403).json({
        success: false,
        message: "You can only update your own partner profile",
      });
    }
    const provider = await Sprovider.findOne({ sprovid });

    if (!provider) {
      return res.status(404).json({ success: false, message: "Partner not found" });
    }

    const {
      name,
      mobile,
      partnerType,
      salonName,
      address,
      bio,
      experienceYears,
      profileImage,
      shopImages,
      offersHomeService,
      offersShopService,
      cityId,
      localAreaId,
      coverageAreaIds,
      serviceIds,
      businessDetails,
      additionalDetails,
    } = req.body;

    if (name !== undefined && name.trim()) provider.name = name.trim();
    if (mobile !== undefined && String(mobile).trim()) provider.mobile = String(mobile).trim();
    if (partnerType && ["individual", "salon"].includes(partnerType)) provider.partnerType = partnerType;
    if (salonName !== undefined) provider.salonName = salonName.trim();
    if (address !== undefined) provider.address = address.trim();
    if (bio !== undefined) provider.bio = bio;
    if (experienceYears !== undefined) provider.experienceYears = Math.max(0, Number(experienceYears) || 0);
    if (profileImage !== undefined) provider.profileImage = profileImage;
    if (Array.isArray(shopImages)) provider.shopImages = shopImages.filter(Boolean);
    if (typeof offersHomeService === "boolean") provider.offersHomeService = offersHomeService;
    if (typeof offersShopService === "boolean") provider.offersShopService = offersShopService;
    if (cityId !== undefined) provider.cityId = cityId || null;
    if (localAreaId !== undefined) provider.localAreaId = localAreaId || null;
    if (Array.isArray(coverageAreaIds)) provider.coverageAreaIds = coverageAreaIds;
    if (Array.isArray(serviceIds)) provider.serviceIds = serviceIds;
    if (businessDetails && typeof businessDetails === "object") {
      provider.businessDetails = { ...(provider.businessDetails || {}), ...businessDetails };
    }
    if (additionalDetails && typeof additionalDetails === "object") {
      provider.additionalDetails = { ...(provider.additionalDetails || {}), ...additionalDetails };
    }

    await provider.save();

    const safe = provider.toObject();
    delete safe.password;
    delete safe.accesstoken;
    delete safe.emailVerifyAccesstoken;

    return res.status(200).json({
      success: true,
      message: "Profile updated successfully",
      provider: safe,
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

// Online / Offline status toggle (authenticated partner)
export const toggleOnlineStatus = async (req, res) => {
  try {
    const sprovid = req.provider.id;
    const { isOnline } = req.body;

    const provider = await Sprovider.findOne({ sprovid });
    if (!provider) {
      return res.status(404).json({ success: false, message: "Partner not found" });
    }

    if (isOnline && provider.approvalStatus !== "approved") {
      return res.status(403).json({
        success: false,
        message: "Your account must be approved by Super Admin before going online.",
      });
    }

    provider.isOnline = typeof isOnline === "boolean" ? isOnline : !provider.isOnline;
    await provider.save();

    return res.status(200).json({
      success: true,
      message: provider.isOnline ? "You are now ONLINE and accepting bookings" : "You are now OFFLINE",
      isOnline: provider.isOnline,
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

// Partner Dashboard Overview (authenticated partner)
export const getPartnerDashboard = async (req, res) => {
  try {
    const sprovid = req.provider.id;
    const [provider, settings, statusCounts, notifications, recentAppointments, pendingCommission] =
      await Promise.all([
        Sprovider.findOne({ sprovid })
          .select("-password -accesstoken -sessionAccesstoken -emailVerifyAccesstoken")
          .lean(),
        getPlatformSettings(),
        Appointment.aggregate([
          { $match: { partnerId: sprovid } },
          { $group: { _id: "$status", count: { $sum: 1 } } },
        ]),
        Notification.find({ recipientRole: "partner", recipientId: sprovid })
          .sort({ createdAt: -1 })
          .limit(15)
          .lean(),
        Appointment.find({ partnerId: sprovid })
          .sort({ createdAt: -1 })
          .limit(5)
          .lean(),
        CommissionPayment.findOne({ partnerId: sprovid, status: "PENDING" }).lean(),
      ]);

    if (!provider) {
      return res.status(404).json({ success: false, message: "Partner not found" });
    }

    const counts = {
      total: 0,
      PENDING: 0,
      ACCEPTED: 0,
      COMPLETED: 0,
      REJECTED: 0,
      CANCELLED: 0,
    };
    for (const row of statusCounts) {
      counts[row._id] = row.count;
      counts.total += row.count;
    }

    const activeServicesCount = await SalonService.countDocuments({ sprovid, isActive: true });

    return res.status(200).json({
      success: true,
      partner: provider,
      stats: {
        totalAppointments: counts.total,
        pendingOrders: counts.PENDING,
        acceptedOrders: counts.ACCEPTED,
        completedOrders: counts.COMPLETED,
        rejectedOrders: counts.REJECTED,
        cancelledOrders: counts.CANCELLED,
        activeServicesCount,
        totalSales: provider.totalCompletedSales || 0,
        unpaidSalesAccumulated: provider.unpaidSalesAccumulated || 0,
        salesThreshold: settings.partnerSalesThreshold,
        commissionPercent: settings.partnerCommissionPercent,
        commissionDueAmount: pendingCommission ? pendingCommission.amountDue : 0,
        commissionBlocked: Boolean(pendingCommission || provider.commissionBlocked),
        totalCommissionPaid: provider.totalCommissionPaid || 0,
        rankingPoints: provider.rankingPoints || 0,
        averageRating: provider.averageRating || 0,
        totalReviews: provider.totalReviews || 0,
        isOnline: Boolean(provider.isOnline),
      },
      pendingCommission,
      recentAppointments,
      notifications,
      markupPercent: settings.customerMarkupPercent,
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

export const getPartnerPointsHistory = async (req, res) => {
  try {
    const sprovid = req.provider.id;
    const [transactions, provider] = await Promise.all([
      PartnerPointsTransaction.find({ partnerId: sprovid }).sort({ createdAt: -1 }).limit(100).lean(),
      Sprovider.findOne({ sprovid }).select("rankingPoints averageRating totalReviews").lean(),
    ]);
    return res.status(200).json({
      success: true,
      rankingPoints: provider?.rankingPoints || 0,
      averageRating: provider?.averageRating || 0,
      totalReviews: provider?.totalReviews || 0,
      transactions,
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

export const getPartnerSalesAndCommission = async (req, res) => {
  try {
    const sprovid = req.provider.id;
    const [provider, settings, ledger, payments] = await Promise.all([
      Sprovider.findOne({ sprovid })
        .select(
          "totalCompletedSales unpaidSalesAccumulated commissionDueAmount commissionBlocked totalCommissionPaid totalCompletedOrders"
        )
        .lean(),
      getPlatformSettings(),
      PartnerSalesLedger.find({ partnerId: sprovid }).sort({ recordedAt: -1 }).limit(100).lean(),
      CommissionPayment.find({ partnerId: sprovid }).sort({ createdAt: -1 }).limit(50).lean(),
    ]);

    const pendingPayment = payments.find((p) => p.status === "PENDING") || null;

    return res.status(200).json({
      success: true,
      summary: {
        totalCompletedSales: provider?.totalCompletedSales || 0,
        unpaidSalesAccumulated: provider?.unpaidSalesAccumulated || 0,
        salesThreshold: settings.partnerSalesThreshold,
        commissionPercent: settings.partnerCommissionPercent,
        commissionDueAmount: pendingPayment ? pendingPayment.amountDue : 0,
        commissionBlocked: Boolean(pendingPayment || provider?.commissionBlocked),
        totalCommissionPaid: provider?.totalCommissionPaid || 0,
        allowDemoPayment: Boolean(settings.allowDemoCommissionPayment),
      },
      pendingPayment,
      ledger,
      payments,
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

export const markNotificationsRead = async (req, res) => {
  try {
    const recipientId = req.provider?.id || req.user?.id;
    const recipientRole = req.provider ? "partner" : "customer";
    await Notification.updateMany(
      { recipientRole, recipientId, isRead: false },
      { $set: { isRead: true } }
    );
    return res.status(200).json({ success: true, message: "Notifications marked as read" });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

// Legacy payment/subscription endpoints kept for backward compatibility
export const providerPaymentComplete = async (req, res) => {
  try {
    const { sprovid } = req.params;
    const provider = await Sprovider.findOne({ sprovid });
    if (!provider) return res.status(404).json({ success: false, message: "Provider not found" });
    provider.payment_due = false;
    provider.amount_due = "00.00";
    await provider.save();
    return res.status(200).json({ success: true, message: "Payment marked as completed", provider });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

export const providerPaymentDue = async (req, res) => {
  try {
    const { sprovid } = req.params;
    const { amount } = req.query;
    const provider = await Sprovider.findOne({ sprovid });
    if (!provider) return res.status(404).json({ success: false, message: "Provider not found" });
    provider.payment_due = true;
    provider.amount_due = amount || "0.00";
    await provider.save();
    return res.status(200).json({ success: true, message: "Payment due updated successfully", provider });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

export const subscribeProvider = async (req, res) => {
  try {
    const { sprovid } = req.params;
    const { plan = "monthly", amount = 0, currency = "INR" } = req.body;
    const provider = await Sprovider.findOne({ sprovid });
    if (!provider) return res.status(404).json({ success: false, message: "Provider not found" });
    const now = new Date();
    const next = new Date(now);
    next.setMonth(next.getMonth() + 1);
    provider.subscription = {
      active: true,
      plan,
      amount: Number(amount),
      currency,
      startDate: now,
      lastPaidDate: now,
      nextBillingDate: next,
      status: "active",
    };
    await provider.save();
    return res.status(200).json({ success: true, message: "Subscribed successfully", provider });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

export const renewProviderSubscription = async (req, res) => {
  try {
    const { sprovid } = req.params;
    const provider = await Sprovider.findOne({ sprovid });
    if (!provider) return res.status(404).json({ success: false, message: "Provider not found" });
    const now = new Date();
    const next = new Date(now);
    next.setMonth(next.getMonth() + 1);
    provider.subscription.lastPaidDate = now;
    provider.subscription.nextBillingDate = next;
    provider.subscription.status = "active";
    await provider.save();
    return res.status(200).json({ success: true, message: "Renewed successfully", provider });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

export const cancelProviderSubscription = async (req, res) => {
  try {
    const { sprovid } = req.params;
    const provider = await Sprovider.findOne({ sprovid });
    if (!provider) return res.status(404).json({ success: false, message: "Provider not found" });
    provider.subscription.active = false;
    provider.subscription.status = "cancelled";
    await provider.save();
    return res.status(200).json({ success: true, message: "Cancelled successfully", provider });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

export const getProviderSubscription = async (req, res) => {
  try {
    const { sprovid } = req.params;
    const provider = await Sprovider.findOne({ sprovid }).select(
      "subscription payment_due amount_due sprovid name email status commissionBlocked commissionDueAmount"
    );
    if (!provider) return res.status(404).json({ success: false, message: "Provider not found" });
    return res.status(200).json({
      success: true,
      subscription: provider.subscription,
      payment_due: provider.payment_due,
      amount_due: provider.amount_due,
      commissionBlocked: provider.commissionBlocked,
      commissionDueAmount: provider.commissionDueAmount,
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};
