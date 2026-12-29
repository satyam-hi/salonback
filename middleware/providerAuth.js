import jwt from "jsonwebtoken";
import Sprovider from "../models/providerModel.js";

const JWT_SECRET = () => process.env.JWT_SECRET || "SECRET_KEY";

export const providerAuthMiddleware = async (req, res, next) => {
  try {
    const token = req.headers.authorization?.replace("Bearer ", "");

    if (!token) {
      return res.status(401).json({
        success: false,
        message: "No token provided",
      });
    }

    const decoded = jwt.verify(token, JWT_SECRET());
    const sprovid = decoded.id;

    const provider = await Sprovider.findOne({ sprovid });

    if (!provider || provider.accesstoken !== token) {
      return res.status(401).json({
        success: false,
        message: "Invalid or expired token",
      });
    }

    if (provider.isActive === false) {
      return res.status(403).json({
        success: false,
        message: "Your partner account has been deactivated. Contact admin.",
      });
    }

    req.provider = decoded;
    req.providerDoc = provider;
    next();
  } catch (error) {
    return res.status(401).json({
      success: false,
      message: "Unauthorized",
    });
  }
};
