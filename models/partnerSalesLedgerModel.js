import mongoose from "mongoose";

const partnerSalesLedgerSchema = new mongoose.Schema(
  {
    ledgerId: { type: String, required: true, unique: true },
    partnerId: { type: String, required: true, index: true },
    // Unique constraint guarantees each completed appointment is counted ONCE in sales
    appointmentId: { type: String, required: true, unique: true, index: true },
    serviceName: { type: String, default: "" },
    // Original partner service price (basis for partner sales threshold & commission)
    partnerSaleAmount: { type: Number, required: true },
    // Customer-facing markup snapshot (kept strictly separate from partner commission)
    markupPercent: { type: Number, required: true },
    markupAmount: { type: Number, required: true },
    finalAmount: { type: Number, required: true },
    commissionRateSnapshot: { type: Number, required: true },
    commissionSettled: { type: Boolean, default: false, index: true },
    commissionPaymentId: { type: String, default: null },
    recordedAt: { type: Date, default: Date.now },
  },
  { timestamps: true }
);

const PartnerSalesLedger = mongoose.model(
  "PartnerSalesLedger",
  partnerSalesLedgerSchema
);
export default PartnerSalesLedger;
