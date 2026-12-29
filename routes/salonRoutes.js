import { Router } from "express";
import { userAuthMiddleware } from "../middleware/userAuth.js";
import { providerAuthMiddleware } from "../middleware/providerAuth.js";
import {
  createSalonService,
  getMySalonServices,
  getPublicSalonServices,
  updateSalonService,
  deleteSalonService,
} from "../controllers/salonServiceController.js";
import {
  getMyAvailability,
  updateMyAvailability,
  getDynamicSlots,
} from "../controllers/availabilityController.js";
import {
  bookAppointment,
  getMyCustomerAppointments,
  cancelAppointmentByCustomer,
  getMyPartnerAppointments,
  updateAppointmentStatusByPartner,
  getAppointmentDetails,
} from "../controllers/appointmentController.js";
import {
  submitSalonReview,
  getPartnerReviews,
} from "../controllers/salonReviewController.js";
import {
  createCommissionRazorpayOrder,
  verifyCommissionRazorpayPayment,
  recordCommissionPaymentFailure,
  payCommissionDemoVerified,
} from "../controllers/commissionController.js";
import {
  getVapidPublicKey,
  subscribePush,
  unsubscribePush,
  getMyPushStatus,
  sendTestPush,
} from "../controllers/pushNotificationController.js";
import { getPlatformSettings } from "../utils/salonHelpers.js";

const salonRouter = Router();

// Public platform config (safe read-only subset for frontend display)
salonRouter.get("/public-settings", async (req, res) => {
  try {
    const s = await getPlatformSettings();
    return res.status(200).json({
      success: true,
      settings: {
        platformName: s.platformName,
        currency: s.currency,
        customerMarkupPercent: s.customerMarkupPercent,
        partnerCommissionPercent: s.partnerCommissionPercent,
        partnerSalesThreshold: s.partnerSalesThreshold,
        defaultMinAdvanceMinutes: s.defaultMinAdvanceMinutes,
        bookingWindowDays: s.bookingWindowDays,
        cancellationCutoffMinutes: s.cancellationCutoffMinutes,
        pointsOrderCompleted: s.pointsOrderCompleted,
        pointsPartnerCancelPenalty: s.pointsPartnerCancelPenalty,
        supportEmail: s.supportEmail,
        supportPhone: s.supportPhone,
      },
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// Services
salonRouter.get("/services", getPublicSalonServices);
salonRouter.get("/partner/services", providerAuthMiddleware, getMySalonServices);
salonRouter.post("/partner/services", providerAuthMiddleware, createSalonService);
salonRouter.put("/partner/services/:sserviceid", providerAuthMiddleware, updateSalonService);
salonRouter.delete("/partner/services/:sserviceid", providerAuthMiddleware, deleteSalonService);

// Availability & dynamic slots
salonRouter.get("/partner/availability", providerAuthMiddleware, getMyAvailability);
salonRouter.put("/partner/availability", providerAuthMiddleware, updateMyAvailability);
salonRouter.get("/slots/:partnerId", getDynamicSlots);

// Appointments (single & multi-service)
salonRouter.post("/appointments/book", userAuthMiddleware, bookAppointment);
salonRouter.get("/customer/appointments", userAuthMiddleware, getMyCustomerAppointments);
salonRouter.put("/customer/appointments/:appointmentId/cancel", userAuthMiddleware, cancelAppointmentByCustomer);
salonRouter.get("/partner/appointments", providerAuthMiddleware, getMyPartnerAppointments);
salonRouter.put("/partner/appointments/:appointmentId/status", providerAuthMiddleware, updateAppointmentStatusByPartner);
salonRouter.get("/appointments/:appointmentId", getAppointmentDetails);

// Reviews & Ratings
salonRouter.post("/reviews", userAuthMiddleware, submitSalonReview);
salonRouter.get("/reviews/:partnerId", getPartnerReviews);

// Commission payments (partner)
salonRouter.post("/partner/commission/create-order", providerAuthMiddleware, createCommissionRazorpayOrder);
salonRouter.post("/partner/commission/verify", providerAuthMiddleware, verifyCommissionRazorpayPayment);
salonRouter.post("/partner/commission/fail", providerAuthMiddleware, recordCommissionPaymentFailure);
salonRouter.post("/partner/commission/demo-pay", providerAuthMiddleware, payCommissionDemoVerified);

// Web Push Notifications (public key + role-authenticated subscription management)
salonRouter.get("/push/vapid-public-key", getVapidPublicKey);
salonRouter.get("/customer/push/status", userAuthMiddleware, getMyPushStatus);
salonRouter.post("/customer/push/subscribe", userAuthMiddleware, subscribePush);
salonRouter.delete("/customer/push/unsubscribe", userAuthMiddleware, unsubscribePush);
salonRouter.post("/customer/push/test", userAuthMiddleware, sendTestPush);

salonRouter.get("/partner/push/status", providerAuthMiddleware, getMyPushStatus);
salonRouter.post("/partner/push/subscribe", providerAuthMiddleware, subscribePush);
salonRouter.delete("/partner/push/unsubscribe", providerAuthMiddleware, unsubscribePush);
salonRouter.post("/partner/push/test", providerAuthMiddleware, sendTestPush);

export default salonRouter;
