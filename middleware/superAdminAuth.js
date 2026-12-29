import Ssuperadmin from "../models/superAminModel.js";

export const SuperAdminAuthMiddleware = async (req, res, next) => {
  try {
    const raw = req.headers.authorization;
    const adminCode = raw?.startsWith("Bearer ") ? raw.replace("Bearer ", "").trim() : raw?.trim();

    if (!adminCode) {
      return res.status(401).json({
        success: false,
        message: "Super Admin authorization required",
      });
    }

    const admin = await Ssuperadmin.findOne({ adminCode });
    if (!admin) {
      return res.status(401).json({
        success: false,
        message: "Invalid adminCode",
      });
    }

    req.admin = admin;
    next();
  } catch (error) {
    console.log("admin Auth middleware error:", error);
    return res.status(500).json({
      success: false,
      message: "Server error",
    });
  }
};
