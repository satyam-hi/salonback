import mongoose from "mongoose";

const salonReviewSchema = new mongoose.Schema(
  {
    reviewId: { type: String, required: true, unique: true },
    // Unique constraint guarantees each completed appointment can be reviewed ONLY once
    appointmentId: { type: String, required: true, unique: true, index: true },
    customerId: { type: String, required: true, index: true },
    customerName: { type: String, required: true },
    partnerId: { type: String, required: true, index: true },
    serviceName: { type: String, default: "" },
    rating: { type: Number, required: true, min: 1, max: 5 },
    comment: { type: String, default: "", trim: true, maxlength: 1000 },
    pointsAwarded: { type: Boolean, default: false },
  },
  { timestamps: true }
);

const SalonReview = mongoose.model("SalonReview", salonReviewSchema);
export default SalonReview;
