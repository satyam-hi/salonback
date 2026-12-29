import mongoose from "mongoose";
import bcrypt from "bcrypt";

const SuserSchema = new mongoose.Schema(
  {
    suid: { type: String, unique: true, sparse: true },
    sprovid: String,
    name: { type: String, required: true, trim: true },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    mobile: { type: String, required: true, trim: true },
    password: { type: String, required: true },
    roll: { type: String, default: "1" },
    address: { type: String, default: "" },
    cityId: { type: String, default: null },
    localAreaId: { type: String, default: null },
    profileImage: { type: String, default: "" },
    isActive: { type: Boolean, default: true },
    accesstoken: { type: String, default: "" },
    sessionAccesstoken: { type: String, default: "" },
    emailVerifyAccesstoken: { type: String, default: "" },
    emailVerify: { type: Boolean, default: false },
  },
  { timestamps: true }
);

SuserSchema.pre("save", async function (next) {
  if (!this.isModified("password")) return next();
  this.password = await bcrypt.hash(this.password, 10);
  next();
});

SuserSchema.methods.comparePassword = async function (enteredPassword) {
  return await bcrypt.compare(enteredPassword, this.password);
};

export default mongoose.model("Suser", SuserSchema);
