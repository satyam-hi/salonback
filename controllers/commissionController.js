import crypto from "crypto";
import CommissionPayment from "../models/commissionPaymentModel.js";
import PartnerSalesLedger from "../models/partnerSalesLedgerModel.js";
import Sprovider from "../models/providerModel.js";
import {
  getPlatformSettings,
  round2,
  createNotification,
} from "../utils/salonHelpers.js";

// Helper to settle commission record & unlock partner order acceptance atomically
export const finalizeCommissionPayment = async ({
  payment,
  gateway,
  razorpayOrderId = "",
  razorpayPaymentId = "",
  razorpaySignature = "",
  transactionReference = "",
}) => {
  if (payment.status === "PAID") {
    return { alreadyPaid: true, payment };
  }

  payment.status = "PAID";
  payment.paymentGateway = gateway;
  payment.razorpayOrderId = razorpayOrderId || payment.razorpayOrderId;
  payment.razorpayPaymentId = razorpayPaymentId || payment.razorpayPaymentId;
  payment.razorpaySignature = razorpaySignature || payment.razorpaySignature;
  payment.transactionReference = transactionReference || razorpayPaymentId || `TXN-${Date.now()}`;
  payment.failureReason = "";
  payment.paidAt = new Date();
  payment.attempts.push({
    status: "PAID",
    gateway,
    reference: payment.transactionReference,
    reason: "Commission payment verified successfully",
  });
  await payment.save();

  // Mark covered sales ledger rows settled (prevents double-charging commission)
  if (payment.ledgerIds?.length) {
    await PartnerSalesLedger.updateMany(
      { ledgerId: { $in: payment.ledgerIds } },
      { $set: { commissionSettled: true } }
    );
  }

  // Recompute remaining unsettled sales accurately
  const remainingUnsettled = await PartnerSalesLedger.aggregate([
    { $match: { partnerId: payment.partnerId, commissionSettled: false } },
    { $group: { _id: null, total: { $sum: "$partnerSaleAmount" } } },
  ]);
  const remainingSales = round2(remainingUnsettled[0]?.total || 0);

  const otherPending = await CommissionPayment.findOne({
    partnerId: payment.partnerId,
    status: "PENDING",
  });

  await Sprovider.updateOne(
    { sprovid: payment.partnerId },
    {
      $inc: { totalCommissionPaid: round2(payment.amountDue) },
      $set: {
        unpaidSalesAccumulated: remainingSales,
        commissionBlocked: Boolean(otherPending),
        commissionDueAmount: otherPending ? otherPending.amountDue : 0,
        payment_due: Boolean(otherPending),
        amount_due: otherPending ? otherPending.amountDue.toFixed(2) : "0.00",
      },
    }
  );

  await createNotification({
    recipientRole: "partner",
    recipientId: payment.partnerId,
    title: "Commission Payment Confirmed",
    message: `Your platform commission of ₹${payment.amountDue.toFixed(2)} is verified. You can now continue accepting appointments!`,
    type: "commission",
    url: "/partner/earnings",
    pushEventKey: `COMMISSION_PAID:${payment.paymentId}`,
  });

  return { alreadyPaid: false, payment };
};

// Partner: create Razorpay order for due commission
export const createCommissionRazorpayOrder = async (req, res) => {
  try {
    const partnerId = req.provider.id;
    const { paymentId } = req.body;

    const payment = await CommissionPayment.findOne({ paymentId, partnerId });
    if (!payment) {
      return res.status(404).json({ success: false, message: "Commission record not found" });
    }
    if (payment.status === "PAID") {
      return res.status(400).json({ success: false, message: "This commission is already paid" });
    }

    if (!process.env.RAZORPAY_KEY_ID || !process.env.RAZORPAY_KEY_SECRET) {
      return res.status(503).json({
        success: false,
        code: "RAZORPAY_NOT_CONFIGURED",
        message: "Live Razorpay gateway keys are not configured on the server.",
      });
    }

    const { default: razorpay } = await import("../config/razorpay.js");
    const order = await razorpay.orders.create({
      amount: Math.round(payment.amountDue * 100),
      currency: payment.currency || "INR",
      receipt: payment.paymentId,
    });

    payment.razorpayOrderId = order.id;
    await payment.save();

    return res.status(200).json({
      success: true,
      order,
      keyId: process.env.RAZORPAY_KEY_ID,
      paymentId: payment.paymentId,
    });
  } catch (error) {
    console.error("Razorpay commission order error:", error);
    return res.status(500).json({
      success: false,
      code: "RAZORPAY_ERROR",
      message: error.message || "Failed to initiate Razorpay order",
    });
  }
};

// Partner: verify Razorpay payment signature on backend & unlock
export const verifyCommissionRazorpayPayment = async (req, res) => {
  try {
    const partnerId = req.provider.id;
    const {
      paymentId,
      razorpay_order_id,
      razorpay_payment_id,
      razorpay_signature,
    } = req.body;

    const payment = await CommissionPayment.findOne({ paymentId, partnerId });
    if (!payment) {
      return res.status(404).json({ success: false, message: "Commission record not found" });
    }
    if (payment.status === "PAID") {
      return res.status(200).json({ success: true, message: "Already verified & paid", payment });
    }

    const expectedSignature = crypto
      .createHmac("sha256", process.env.RAZORPAY_KEY_SECRET || "")
      .update(`${razorpay_order_id}|${razorpay_payment_id}`)
      .digest("hex");

    if (expectedSignature !== razorpay_signature) {
      payment.failureReason = "Invalid Razorpay signature verification";
      payment.attempts.push({
        status: "FAILED",
        gateway: "razorpay",
        reference: razorpay_payment_id || "",
        reason: payment.failureReason,
      });
      await payment.save();

      return res.status(400).json({
        success: false,
        message: "Payment verification failed: invalid signature",
      });
    }

    const result = await finalizeCommissionPayment({
      payment,
      gateway: "razorpay",
      razorpayOrderId: razorpay_order_id,
      razorpayPaymentId: razorpay_payment_id,
      razorpaySignature: razorpay_signature,
    });

    return res.status(200).json({
      success: true,
      message: "Commission payment verified successfully! You can now accept new orders.",
      payment: result.payment,
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

// Partner: Record payment failure attempt cleanly
export const recordCommissionPaymentFailure = async (req, res) => {
  try {
    const partnerId = req.provider.id;
    const { paymentId, reason = "Payment failed or cancelled by user" } = req.body;

    const payment = await CommissionPayment.findOne({ paymentId, partnerId });
    if (!payment) {
      return res.status(404).json({ success: false, message: "Commission record not found" });
    }
    if (payment.status === "PAID") {
      return res.status(400).json({ success: false, message: "Payment is already completed" });
    }

    payment.failureReason = reason;
    payment.attempts.push({
      status: "FAILED",
      gateway: "razorpay",
      reason,
    });
    await payment.save();

    return res.status(200).json({
      success: true,
      message: "Payment failure recorded. You can retry payment anytime.",
      payment,
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

// Partner: Verified Demo/Sandbox Commission Payment (only when enabled in PlatformSettings)
export const payCommissionDemoVerified = async (req, res) => {
  try {
    const partnerId = req.provider.id;
    const { paymentId, simulateFailure = false } = req.body;

    const [payment, settings] = await Promise.all([
      CommissionPayment.findOne({ paymentId, partnerId }),
      getPlatformSettings(),
    ]);

    if (!payment) {
      return res.status(404).json({ success: false, message: "Commission record not found" });
    }
    if (payment.status === "PAID") {
      return res.status(200).json({ success: true, message: "Already paid", payment });
    }

    if (!settings.allowDemoCommissionPayment) {
      return res.status(403).json({
        success: false,
        message: "Demo payment mode is disabled by Super Admin. Please use Razorpay.",
      });
    }

    if (simulateFailure) {
      payment.failureReason = "Simulated payment failure";
      payment.attempts.push({
        status: "FAILED",
        gateway: "demo_verified",
        reason: "Simulated payment failure",
      });
      await payment.save();
      return res.status(400).json({
        success: false,
        message: "Simulated payment failure recorded. Account remains locked until paid.",
        payment,
      });
    }

    const result = await finalizeCommissionPayment({
      payment,
      gateway: "demo_verified",
      transactionReference: `DEMO-VERIFIED-${Date.now()}`,
    });

    return res.status(200).json({
      success: true,
      message: "Commission payment verified (Demo Mode)! Order acceptance is unlocked.",
      payment: result.payment,
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};
