import mongoose from "mongoose";

const citySchema = new mongoose.Schema(
  {
    sctyid: { type: String, required: true, unique: true },
    name: { type: String, required: true, unique: true, trim: true },
    isActive: { type: Boolean, default: true },
  },
  { timestamps: true }
);

const Scity = mongoose.model("Scity", citySchema);
export default Scity;
