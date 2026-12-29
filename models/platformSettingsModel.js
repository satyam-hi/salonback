import mongoose from "mongoose";

const platformSettingsSchema = new mongoose.Schema(
  {
    key: { type: String, required: true, unique: true, default: "default" },
    platformName: { type: String, default: "saty-salon" },
    currency: { type: String, default: "INR" },
    // Customer-facing service price markup (Rule 4.6)
    customerMarkupPercent: { type: Number, default: 10, min: 0, max: 100 },
    // Partner sales commission (Rule 6 - completely independent from markup)
    partnerCommissionPercent: { type: Number, default: 10, min: 0, max: 100 },
    partnerSalesThreshold: { type: Number, default: 5000, min: 1 },
    // Booking rules (Rule 3.4 & 4.7)
    defaultMinAdvanceMinutes: { type: Number, default: 15, min: 15, max: 1440 },
    // 1 means same day (offset 0) and next day (offset 1) only
    bookingWindowDays: { type: Number, default: 1, min: 0, max: 30 },
    cancellationCutoffMinutes: { type: Number, default: 30, min: 0, max: 1440 },
    // Points rules (Rule 5)
    pointsOrderCompleted: { type: Number, default: 10 },
    pointsPartnerCancelPenalty: { type: Number, default: -5 },
    // Payment settings
    onlinePaymentsEnabled: { type: Boolean, default: true },
    allowDemoCommissionPayment: { type: Boolean, default: true },
    supportEmail: { type: String, default: "support@saty-salon.com" },
    supportPhone: { type: String, default: "+91 9000000000" },
  },
  { timestamps: true }
);

const PlatformSettings = mongoose.model(
  "PlatformSettings",
  platformSettingsSchema
);
export default PlatformSettings;
