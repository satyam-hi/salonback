import mongoose from "mongoose";
import bcrypt from "bcrypt";

const youtubeVideoSchema = new mongoose.Schema(
  {
    videoId: { type: String, required: true },
    youtubeId: { type: String, required: true },
    url: { type: String, required: true, trim: true },
    title: { type: String, default: "", trim: true, maxlength: 120 },
    description: { type: String, default: "", trim: true, maxlength: 300 },
    addedBy: { type: String, default: "Super Admin" },
    addedAt: { type: Date, default: Date.now },
  },
  { _id: false }
);

const providerSchema = new mongoose.Schema(
  {
    sprovid: { type: String, unique: true, sparse: true },
    name: { type: String, required: true, trim: true },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    mobile: { type: String, required: true, trim: true },
    password: { type: String, required: true },
    roll: { type: String, default: "2" },

    // Partner profile & salon marketplace details
    partnerType: {
      type: String,
      enum: ["individual", "salon"],
      default: "individual",
    },
    salonName: { type: String, default: "", trim: true },
    address: { type: String, default: "", trim: true },
    bio: { type: String, default: "" },
    experienceYears: { type: Number, default: 0, min: 0 },
    profileImage: { type: String, default: "" },
    shopImages: [{ type: String }],
    youtubeVideos: {
      type: [youtubeVideoSchema],
      default: [],
      validate: {
        validator: (arr) => !Array.isArray(arr) || arr.length <= 5,
        message: "Maximum 5 YouTube videos are allowed per partner.",
      },
    },
    offersHomeService: { type: Boolean, default: true },
    offersShopService: { type: Boolean, default: false },

    cityId: {
      type: String,
      default: null,
      index: true,
    },
    localAreaId: {
      type: String,
      default: null,
      index: true,
    },
    coverageAreaIds: [{ type: String }],
    serviceIds: [{ type: String }],

    // Verification & availability
    approvalStatus: {
      type: String,
      enum: ["pending", "approved", "rejected"],
      default: "pending",
      index: true,
    },
    approvalNote: { type: String, default: "" },
    approvedAt: { type: Date, default: null },
    isActive: { type: Boolean, default: true, index: true },
    isOnline: { type: Boolean, default: false, index: true },

    // Ranking & reviews
    rankingPoints: { type: Number, default: 0, index: true },
    averageRating: { type: Number, default: 0 },
    totalReviews: { type: Number, default: 0 },
    totalCompletedOrders: { type: Number, default: 0 },

    // Sales & Commission tracking (independent from 10% customer markup)
    totalCompletedSales: { type: Number, default: 0 },
    unpaidSalesAccumulated: { type: Number, default: 0 },
    commissionDueAmount: { type: Number, default: 0 },
    commissionBlocked: { type: Boolean, default: false },
    totalCommissionPaid: { type: Number, default: 0 },

    // Legacy / compatibility fields
    payment_due: {
      type: Boolean,
      default: false,
    },
    amount_due: { type: String, default: "0.00" },
    subscription: {
      active: { type: Boolean, default: false },
      plan: { type: String, default: "free" },
      amount: { type: Number, default: 0 },
      currency: { type: String, default: "INR" },
      startDate: Date,
      nextBillingDate: Date,
      lastPaidDate: Date,
      status: {
        type: String,
        enum: ["inactive", "trial", "active", "cancelled"],
        default: "inactive",
      },
    },
    accesstoken: { type: String, default: "" },
    sessionAccesstoken: { type: String, default: "" },
    emailVerifyAccesstoken: { type: String, default: "" },
    additionalDetails: {
      type: mongoose.Schema.Types.Mixed,
      default: {},
    },
    businessDetails: {
      type: mongoose.Schema.Types.Mixed,
      default: {},
    },
    status: { type: String, default: "active" },
    emailVerify: {
      type: Boolean,
      default: false,
    },
  },
  { timestamps: true }
);

providerSchema.pre("save", async function (next) {
  if (!this.isModified("password")) return next();
  this.password = await bcrypt.hash(this.password, 10);
  next();
});

providerSchema.methods.comparePassword = async function (enteredPassword) {
  return await bcrypt.compare(enteredPassword, this.password);
};

export default mongoose.model("Sprovider", providerSchema);
