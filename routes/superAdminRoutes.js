import express from "express";
import {
  getAllAdmin,
  registerAdmin,
  verifyAdmin,
} from "../controllers/superAdminController.js";
import {
  adminLogin,
  getAdminDashboardOverview,
  adminGetCustomers,
  adminToggleCustomerStatus,
  adminGetCustomerDetails,
  adminGetPartners,
  adminUpdatePartnerApproval,
  adminTogglePartnerActive,
  adminGetPartnerFullDetails,
  adminGetPlatformSettings,
  adminUpdatePlatformSettings,
  adminGetOrders,
  adminGetOrderDetails,
  adminGetEligiblePartnersForOrder,
  adminRejectOrder,
  adminCancelOrder,
  adminReassignOrderPartner,
  adminUpdateOrderStatus,
  adminGetCommissionPayments,
  adminMarkCommissionPaid,
  adminAddPartnerVideo,
  adminUpdatePartnerVideo,
  adminDeletePartnerVideo,
} from "../controllers/marketplaceAdminController.js";
import { SuperAdminAuthMiddleware } from "../middleware/superAdminAuth.js";

const SuperAdminRouter = express.Router();

// Auth
SuperAdminRouter.post("/login", adminLogin);
SuperAdminRouter.post("/verify", verifyAdmin);
SuperAdminRouter.get("/", SuperAdminAuthMiddleware, getAllAdmin);
SuperAdminRouter.post("/register", SuperAdminAuthMiddleware, registerAdmin);

// Protected Super Admin Marketplace APIs
SuperAdminRouter.get("/overview", SuperAdminAuthMiddleware, getAdminDashboardOverview);

SuperAdminRouter.get("/customers", SuperAdminAuthMiddleware, adminGetCustomers);
SuperAdminRouter.get("/customers/:suid", SuperAdminAuthMiddleware, adminGetCustomerDetails);
SuperAdminRouter.put("/customers/:suid/status", SuperAdminAuthMiddleware, adminToggleCustomerStatus);

SuperAdminRouter.get("/partners", SuperAdminAuthMiddleware, adminGetPartners);
SuperAdminRouter.get("/partners/:sprovid", SuperAdminAuthMiddleware, adminGetPartnerFullDetails);
SuperAdminRouter.put("/partners/:sprovid/approval", SuperAdminAuthMiddleware, adminUpdatePartnerApproval);
SuperAdminRouter.put("/partners/:sprovid/status", SuperAdminAuthMiddleware, adminTogglePartnerActive);
SuperAdminRouter.post("/partners/:sprovid/videos", SuperAdminAuthMiddleware, adminAddPartnerVideo);
SuperAdminRouter.put("/partners/:sprovid/videos/:videoId", SuperAdminAuthMiddleware, adminUpdatePartnerVideo);
SuperAdminRouter.delete("/partners/:sprovid/videos/:videoId", SuperAdminAuthMiddleware, adminDeletePartnerVideo);

SuperAdminRouter.get("/orders", SuperAdminAuthMiddleware, adminGetOrders);
SuperAdminRouter.get("/orders/:appointmentId", SuperAdminAuthMiddleware, adminGetOrderDetails);
SuperAdminRouter.get("/orders/:appointmentId/eligible-partners", SuperAdminAuthMiddleware, adminGetEligiblePartnersForOrder);
SuperAdminRouter.put("/orders/:appointmentId/reject", SuperAdminAuthMiddleware, adminRejectOrder);
SuperAdminRouter.put("/orders/:appointmentId/cancel", SuperAdminAuthMiddleware, adminCancelOrder);
SuperAdminRouter.put("/orders/:appointmentId/reassign", SuperAdminAuthMiddleware, adminReassignOrderPartner);
SuperAdminRouter.put("/orders/:appointmentId/status", SuperAdminAuthMiddleware, adminUpdateOrderStatus);

SuperAdminRouter.get("/payments", SuperAdminAuthMiddleware, adminGetCommissionPayments);
SuperAdminRouter.put("/payments/:paymentId/mark-paid", SuperAdminAuthMiddleware, adminMarkCommissionPaid);

SuperAdminRouter.get("/settings", SuperAdminAuthMiddleware, adminGetPlatformSettings);
SuperAdminRouter.put("/settings", SuperAdminAuthMiddleware, adminUpdatePlatformSettings);

export default SuperAdminRouter;
