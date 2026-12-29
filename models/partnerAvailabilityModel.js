import mongoose from "mongoose";

const breakTimeSchema = new mongoose.Schema(
  {
    start: { type: String, required: true }, // "HH:mm"
    end: { type: String, required: true },   // "HH:mm"
    label: { type: String, default: "Break" },
  },
  { _id: false }
);

const partnerAvailabilitySchema = new mongoose.Schema(
  {
    sprovid: { type: String, required: true, unique: true, index: true },
    // 0 = Sunday, 1 = Monday, ..., 6 = Saturday
    workingDays: {
      type: [Number],
      default: [1, 2, 3, 4, 5, 6],
    },
    openingTime: { type: String, default: "09:00" },
    closingTime: { type: String, default: "20:00" },
    slotIntervalMinutes: { type: Number, default: 30, min: 15, max: 120 },
    breakTimes: { type: [breakTimeSchema], default: [] },
    unavailableDates: { type: [String], default: [] }, // "YYYY-MM-DD"
    // Minimum advance booking time in minutes (never less than platform default, default 15)
    minAdvanceMinutes: { type: Number, default: 15, min: 15, max: 1440 },
    // Optional explicit slot start times ("HH:mm"); if empty, slots are generated from opening/closing
    customSlots: { type: [String], default: [] },
  },
  { timestamps: true }
);

const PartnerAvailability = mongoose.model(
  "PartnerAvailability",
  partnerAvailabilitySchema
);
export default PartnerAvailability;
