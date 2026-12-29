import jwt from "jsonwebtoken";
import Suser from "../models/suserModel.js";

const JWT_SECRET = () => process.env.JWT_SECRET || "SECRET_KEY";

export const userAuthMiddleware = async (req, res, next) => {
  try {
    const token = req.headers.authorization?.replace("Bearer ", "");

    if (!token) {
      return res.status(401).json({
        success: false,
        message: "No token provided",
      });
    }

    const decoded = jwt.verify(token, JWT_SECRET());
    const suid = decoded.id;

    const user = await Suser.findOne({ suid });

    if (!user || user.accesstoken !== token) {
      return res.status(401).json({
        success: false,
        message: "Invalid or expired token",
      });
    }

    if (user.isActive === false) {
      return res.status(403).json({
        success: false,
        message: "Your customer account has been deactivated. Contact support.",
      });
    }

    req.user = decoded;
    req.userDoc = user;
    next();
  } catch (error) {
    return res.status(401).json({
      success: false,
      message: "Unauthorized",
    });
  }
};
