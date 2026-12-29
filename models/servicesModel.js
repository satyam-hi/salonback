import mongoose from "mongoose";

const servicesSchema = new mongoose.Schema(
  {
    ssrvcid: { type: String, required: true, unique: true },
    name: { type: String, required: true, unique: true, trim: true },
    description: { type: String, default: "" },
    icon: { type: String, default: "✨" },
    image: { type: String, default: "" },
    isActive: { type: Boolean, default: true },
  },
  { timestamps: true }
);

const Sservices = mongoose.model("Sservices", servicesSchema);
export default Sservices;
