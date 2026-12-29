import mongoose from "mongoose";

const statusHistorySchema = new mongoose.Schema(
  {
    status: { type: String, required: true },
    changedBy: { type: String, required: true },
    role: { type: String, default: "system" },
    reason: { type: String, default: "" },
    action: { type: String, default: "" },
    meta: { type: mongoose.Schema.Types.Mixed, default: null },
    at: { type: Date, default: Date.now },
  },
  { _id: false }
);

const reassignmentHistorySchema = new mongoose.Schema(
  {
    fromPartnerId: { type: String, required: true },
    fromPartnerName: { type: String, default: "" },
    toPartnerId: { type: String, required: true },
    toPartnerName: { type: String, default: "" },
    previousStatus: { type: String, default: "" },
    newStatus: { type: String, default: "" },
    changedBy: { type: String, required: true },
    reason: { type: String, default: "" },
    at: { type: Date, default: Date.now },
  },
  { _id: false }
);

const appointmentServiceItemSchema = new mongoose.Schema(
  {
    serviceId: { type: String, required: true },
    serviceName: { type: String, required: true },
    categoryId: { type: String, default: "" },
    categoryName: { type: String, default: "" },
    durationMinutes: { type: Number, required: true, min: 5 },
    quantity: { type: Number, default: 1, min: 1, max: 10 },
    serviceType: { type: String, enum: ["home", "shop", "both"], default: "both" },
    variant: { type: String, default: "" },
    // Snapshot prices (computed strictly on backend from DB partnerPrice)
    unitPartnerPrice: { type: Number, required: true },
    unitMarkupAmount: { type: Number, required: true },
    unitFinalPrice: { type: Number, required: true },
    linePartnerPrice: { type: Number, required: true },
    lineMarkupAmount: { type: Number, required: true },
    lineFinalPrice: { type: Number, required: true },
    lineDurationMinutes: { type: Number, required: true },
  },
  { _id: false }
);

const appointmentSchema = new mongoose.Schema(
  {
    appointmentId: { type: String, required: true, unique: true, index: true },
    idempotencyKey: { type: String, unique: true, sparse: true },

    // Customer snapshot
    customerId: { type: String, required: true, index: true },
    customerName: { type: String, required: true },
    customerMobile: { type: String, required: true },
    customerEmail: { type: String, default: "" },

    // Partner snapshot (all services in this order MUST belong to this single partner)
    partnerId: { type: String, required: true, index: true },
    partnerName: { type: String, required: true },
    salonName: { type: String, default: "" },
    partnerType: { type: String, enum: ["individual", "salon"], default: "individual" },

    // Multi-service line items (new orders always populate this array)
    services: { type: [appointmentServiceItemSchema], default: [] },
    serviceCount: { type: Number, default: 1 },
    totalQuantity: { type: Number, default: 1 },

    // Backward-compatible primary/summary service fields (populated for both single & multi-service orders)
    serviceId: { type: String, required: true },
    serviceName: { type: String, required: true },
    categoryId: { type: String, default: "" },
    categoryName: { type: String, default: "" },
    serviceDurationMinutes: { type: Number, required: true },
    serviceType: { type: String, enum: ["home", "shop"], required: true },

    // Slot details
    appointmentDate: { type: String, required: true, index: true }, // "YYYY-MM-DD"
    startTime: { type: String, required: true }, // "HH:mm"
    endTime: { type: String, required: true },   // "HH:mm"
    startDateTime: { type: Date, required: true, index: true },
    endDateTime: { type: Date, required: true },

    // Order totals snapshot at booking time (markup applied ONCE, partnerPrice untouched)
    partnerPrice: { type: Number, required: true }, // Subtotal before markup (partner earning)
    markupPercent: { type: Number, required: true },
    markupAmount: { type: Number, required: true }, // Total platform markup
    finalPrice: { type: Number, required: true },   // Grand total payable by customer

    // Address (required for home service)
    customerAddress: { type: String, default: "" },
    notes: { type: String, default: "" },

    // Order lifecycle
    status: {
      type: String,
      enum: ["PENDING", "ACCEPTED", "ASSIGNED", "IN_PROGRESS", "COMPLETED", "REJECTED", "CANCELLED"],
      default: "PENDING",
      index: true,
    },
    wasAcceptedBeforeReject: { type: Boolean, default: false },
    cancelledBy: {
      type: String,
      enum: ["customer", "partner", "admin", "system", null],
      default: null,
    },
    cancellationReason: { type: String, default: "" },
    rejectionReason: { type: String, default: "" },
    assignedAt: { type: Date, default: null },
    inProgressAt: { type: Date, default: null },
    acceptedAt: { type: Date, default: null },
    completedAt: { type: Date, default: null },
    rejectedAt: { type: Date, default: null },
    cancelledAt: { type: Date, default: null },

    // Partner reassignment tracking
    previousPartnerId: { type: String, default: null },
    previousPartnerName: { type: String, default: "" },
    reassignedAt: { type: Date, default: null },
    reassignedBy: { type: String, default: "" },
    reassignmentHistory: { type: [reassignmentHistorySchema], default: [] },

    // Idempotency flags
    isReviewed: { type: Boolean, default: false },
    pointsAwardedForCompletion: { type: Boolean, default: false },
    pointsDeductedForCancel: { type: Boolean, default: false },
    salesRecorded: { type: Boolean, default: false },

    // Payment metadata
    paymentMethod: {
      type: String,
      enum: ["pay_at_service", "online"],
      default: "pay_at_service",
    },
    paymentStatus: {
      type: String,
      enum: ["unpaid", "paid"],
      default: "unpaid",
    },

    statusHistory: { type: [statusHistorySchema], default: [] },
  },
  { timestamps: true }
);

appointmentSchema.index({ partnerId: 1, appointmentDate: 1, status: 1 });
appointmentSchema.index({ customerId: 1, createdAt: -1 });

const Appointment = mongoose.model("Appointment", appointmentSchema);
export default Appointment;
