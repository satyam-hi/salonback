import mongoose from "mongoose";

// Atomic bucket-lock collection to prevent double-booking races on ANY MongoDB topology
// Each active appointment acquires 5-minute bucket locks covering [startMinutes, endMinutes)
const slotLockSchema = new mongoose.Schema(
  {
    partnerId: { type: String, required: true },
    appointmentDate: { type: String, required: true }, // "YYYY-MM-DD"
    bucketMinute: { type: Number, required: true }, // minutes from midnight in 5-min steps
    appointmentId: { type: String, required: true, index: true },
  },
  { timestamps: true }
);

slotLockSchema.index(
  { partnerId: 1, appointmentDate: 1, bucketMinute: 1 },
  { unique: true }
);

const SlotLock = mongoose.model("SlotLock", slotLockSchema);
export default SlotLock;
