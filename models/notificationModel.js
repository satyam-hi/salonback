import mongoose from "mongoose";

const notificationSchema = new mongoose.Schema(
  {
    notificationId: { type: String, required: true, unique: true },
    // Unique event key guarantees no duplicate notification or duplicate push for the same event
    pushEventKey: { type: String, unique: true, sparse: true },
    recipientRole: {
      type: String,
      enum: ["customer", "partner", "admin"],
      required: true,
      index: true,
    },
    recipientId: { type: String, required: true, index: true },
    title: { type: String, required: true },
    message: { type: String, required: true },
    type: { type: String, default: "booking" },
    appointmentId: { type: String, default: null },
    url: { type: String, default: "" },
    isRead: { type: Boolean, default: false },
    pushSent: { type: Boolean, default: false },
    pushSentCount: { type: Number, default: 0 },
    pushFailedCount: { type: Number, default: 0 },
    pushError: { type: String, default: "" },
  },
  { timestamps: true }
);

notificationSchema.index({ recipientRole: 1, recipientId: 1, createdAt: -1 });

const Notification = mongoose.model("Notification", notificationSchema);
export default Notification;
