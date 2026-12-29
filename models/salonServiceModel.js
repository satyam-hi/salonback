import mongoose from "mongoose";

const salonServiceSchema = new mongoose.Schema(
  {
    sserviceid: { type: String, required: true, unique: true },
    sprovid: { type: String, required: true, index: true },
    categoryId: { type: String, required: true, index: true },
    categoryName: { type: String, default: "" },
    name: { type: String, required: true, trim: true },
    description: { type: String, default: "", trim: true },
    durationMinutes: { type: Number, required: true, min: 5, max: 600, default: 30 },
    // Original price entered by partner — NEVER modified when applying customer markup
    partnerPrice: { type: Number, required: true, min: 1 },
    serviceType: {
      type: String,
      enum: ["home", "shop", "both"],
      default: "both",
    },
    image: { type: String, default: "" },
    isActive: { type: Boolean, default: true, index: true },
  },
  { timestamps: true }
);

const SalonService = mongoose.model("SalonService", salonServiceSchema);
export default SalonService;
