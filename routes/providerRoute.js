import { Router } from "express";
import {
  getAllProvider,
  registerProvider,
  verifyProviderEmail,
  providerForgotPassword,
  loginProvider,
  logoutProvider,
  getProviderById,
  verifyProviderToken,
  providerPaymentComplete,
  providerPaymentDue,
  subscribeProvider,
  renewProviderSubscription,
  cancelProviderSubscription,
  getProviderSubscription,
  updateProviderProfile,
  toggleOnlineStatus,
  getPartnerDashboard,
  getPartnerPointsHistory,
  getPartnerSalesAndCommission,
  markNotificationsRead,
} from "../controllers/providerController.js";
import { providerAuthMiddleware } from "../middleware/providerAuth.js";

const providerRouter = Router();

providerRouter.get("/providers", getAllProvider);
providerRouter.post("/register", registerProvider);
providerRouter.post("/verify-email", verifyProviderEmail);
providerRouter.post("/forgot-password", providerForgotPassword);
providerRouter.post("/login", loginProvider);
providerRouter.post("/logout", logoutProvider);
providerRouter.get("/provider/:sprovid", getProviderById);
providerRouter.post("/verify-token", verifyProviderToken);

// Authenticated partner routes
providerRouter.get("/me/dashboard", providerAuthMiddleware, getPartnerDashboard);
providerRouter.put("/me/online-status", providerAuthMiddleware, toggleOnlineStatus);
providerRouter.get("/me/points", providerAuthMiddleware, getPartnerPointsHistory);
providerRouter.get("/me/earnings", providerAuthMiddleware, getPartnerSalesAndCommission);
providerRouter.put("/me/notifications/read", providerAuthMiddleware, markNotificationsRead);

// Profile update & legacy endpoints
providerRouter.put("/update-profile/:sprovid", providerAuthMiddleware, updateProviderProfile);
providerRouter.put("/payment-due/:sprovid", providerPaymentDue);
providerRouter.put("/payment-complete/:sprovid", providerPaymentComplete);
providerRouter.put("/subscribe/:sprovid", subscribeProvider);
providerRouter.put("/renew-subscription/:sprovid", renewProviderSubscription);
providerRouter.put("/cancel-subscription/:sprovid", cancelProviderSubscription);
providerRouter.get("/subscription/:sprovid", getProviderSubscription);

export default providerRouter;
