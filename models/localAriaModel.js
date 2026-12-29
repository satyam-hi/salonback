import mongoose from "mongoose";

const localAriaSchema = new mongoose.Schema(
  {
    sloctyid: { type: String, required: true, unique: true },
    sctyid: { type: String, required: true, index: true },
    name: { type: String, required: true, trim: true },
    isActive: { type: Boolean, default: true },
  },
  { timestamps: true }
);

localAriaSchema.index({ sctyid: 1, name: 1 }, { unique: true });

const SlocalAria = mongoose.model("SlocalAria", localAriaSchema);
export default SlocalAria;
