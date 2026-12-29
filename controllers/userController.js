import Suser from "../models/suserModel.js";
import jwt from "jsonwebtoken";
import { sendEmail } from "../utils/sendEmail.js";

const JWT_SECRET = () => process.env.JWT_SECRET || "SECRET_KEY";

export const getAllUsers = async (req, res) => {
  try {
    const users = await Suser.find({}, "-password -accesstoken -sessionAccesstoken -emailVerifyAccesstoken").sort({ createdAt: -1 });
    return res.status(200).json({
      success: true,
      message: "All users fetched successfully",
      users,
    });
  } catch (error) {
    console.error("Error fetching users:", error);
    return res.status(500).json({
      success: false,
      message: "Internal Server Error",
      error: error.message,
    });
  }
};

export const registerUser = async (req, res) => {
  try {
    const { name, email, mobile, password, address = "", cityId = null, localAreaId = null } = req.body;

    if (!name?.trim() || !email?.trim() || !mobile?.trim() || !password) {
      return res.status(400).json({
        success: false,
        message: "Name, email, mobile, and password are required",
      });
    }

    if (String(password).length < 6) {
      return res.status(400).json({
        success: false,
        message: "Password must be at least 6 characters",
      });
    }

    const cleanEmail = email.trim().toLowerCase();
    const existingUser = await Suser.findOne({ email: cleanEmail });
    if (existingUser) {
      return res.status(409).json({
        success: false,
        message: "Email is already registered",
      });
    }

    const suid = `SUSER-${Date.now()}`;
    const emailVerifyAccesstoken = `${Math.floor(100000 + Math.random() * 900000)}`;

    // Send OTP if SMTP is configured; gracefully auto-verify note if not in dev
    const emailSent = await sendEmail(
      cleanEmail,
      "Verify Your saty-salon Account",
      `Your verification code is: ${emailVerifyAccesstoken}`
    );

    const newUser = await Suser.create({
      suid,
      name: name.trim(),
      email: cleanEmail,
      mobile: String(mobile).trim(),
      password,
      address,
      cityId,
      localAreaId,
      isActive: true,
      accesstoken: "",
      sessionAccesstoken: "",
      emailVerifyAccesstoken,
      emailVerify: false,
    });

    const userResponse = newUser.toObject();
    delete userResponse.password;
    delete userResponse.emailVerifyAccesstoken;

    return res.status(201).json({
      success: true,
      message: emailSent
        ? "Registration successful! Check your email for the OTP to verify your account."
        : "Registration successful! Please verify your email OTP (check server logs if SMTP is unavailable).",
      user: userResponse,
      ...(process.env.NODE_ENV !== "production" && !emailSent ? { devOtp: emailVerifyAccesstoken } : {}),
    });
  } catch (error) {
    console.error("Error registering user:", error);
    return res.status(500).json({
      success: false,
      message: "Internal Server Error",
      error: error.message,
    });
  }
};

export const verifyEmail = async (req, res) => {
  try {
    const { email, password, otp } = req.body;

    if (!email || !otp) {
      return res.status(400).json({
        success: false,
        message: "Email and OTP are required",
      });
    }

    const user = await Suser.findOne({ email: email.trim().toLowerCase() });
    if (!user) {
      return res.status(404).json({
        success: false,
        message: "User not found",
      });
    }

    if (user.emailVerifyAccesstoken !== String(otp).trim()) {
      return res.status(400).json({
        success: false,
        message: "Invalid OTP",
      });
    }

    user.emailVerify = true;
    user.emailVerifyAccesstoken = "";
    if (password && String(password).length >= 6) {
      user.password = password;
    }
    await user.save();

    return res.status(200).json({
      success: true,
      message: "Email verified successfully. You can now log in.",
    });
  } catch (error) {
    console.error("Error verifying email:", error);
    return res.status(500).json({
      success: false,
      message: "Internal Server Error",
      error: error.message,
    });
  }
};

export const forgotPassword = async (req, res) => {
  try {
    const { email } = req.body;
    if (!email) {
      return res.status(400).json({ success: false, message: "Email is required" });
    }

    const user = await Suser.findOne({ email: email.trim().toLowerCase() });
    if (!user) {
      return res.status(404).json({ success: false, message: "User not found" });
    }

    const otp = `${Math.floor(100000 + Math.random() * 900000)}`;
    user.emailVerifyAccesstoken = otp;
    await user.save();

    const emailSent = await sendEmail(
      user.email,
      "Reset Your Password",
      `Your password reset OTP is: ${otp}`
    );

    return res.status(200).json({
      success: true,
      message: "OTP sent to your email",
      ...(process.env.NODE_ENV !== "production" && !emailSent ? { devOtp: otp } : {}),
    });
  } catch (error) {
    console.error("Forgot password error:", error);
    return res.status(500).json({
      success: false,
      message: "Internal Server Error",
      error: error.message,
    });
  }
};

export const loginUser = async (req, res) => {
  try {
    const { email, password } = req.body;
    if (!email || !password) {
      return res.status(400).json({
        success: false,
        message: "Email and password are required",
      });
    }

    const user = await Suser.findOne({ email: email.trim().toLowerCase() });
    if (!user) {
      return res.status(404).json({ success: false, message: "User not found" });
    }

    if (user.isActive === false) {
      return res.status(403).json({
        success: false,
        message: "Your account has been deactivated by admin.",
      });
    }

    if (!user.emailVerify) {
      return res.status(401).json({
        success: false,
        message: "Please verify your email first",
      });
    }

    const isMatch = await user.comparePassword(password);
    if (!isMatch) {
      return res.status(400).json({ success: false, message: "Incorrect password" });
    }

    const token = jwt.sign(
      { id: user.suid, email: user.email, role: user.roll || "1" },
      JWT_SECRET(),
      { expiresIn: "7d" }
    );

    user.accesstoken = token;
    await user.save();

    const userData = user.toObject();
    delete userData.password;
    delete userData.emailVerifyAccesstoken;

    return res.status(200).json({
      success: true,
      message: "Login successful",
      token,
      user: userData,
    });
  } catch (error) {
    console.log("Login error:", error);
    return res.status(500).json({
      success: false,
      message: "Internal Server Error",
      error: error.message,
    });
  }
};

export const logoutUser = async (req, res) => {
  try {
    const suid = req.body?.suid || req.user?.id;
    if (!suid) {
      return res.status(200).json({ success: true, message: "Logged out" });
    }

    const user = await Suser.findOne({ suid });
    if (user) {
      user.accesstoken = "";
      await user.save();
    }

    return res.status(200).json({
      success: true,
      message: "Logout successful",
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: "Internal Server Error",
      error: error.message,
    });
  }
};

export const getUserBySuid = async (req, res) => {
  try {
    const { suid } = req.params;
    if (!suid) {
      return res.status(400).json({ success: false, message: "suid is required" });
    }

    const user = await Suser.findOne({ suid }).select(
      "-password -accesstoken -sessionAccesstoken -emailVerifyAccesstoken"
    );

    if (!user) {
      return res.status(404).json({ success: false, message: "User not found" });
    }

    return res.status(200).json({
      success: true,
      message: "User fetched successfully",
      user,
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: "Internal Server Error",
      error: error.message,
    });
  }
};

export const updateUserProfile = async (req, res) => {
  try {
    const suid = req.user.id;
    const user = await Suser.findOne({ suid });
    if (!user) {
      return res.status(404).json({ success: false, message: "User not found" });
    }

    const { name, mobile, address, cityId, localAreaId, profileImage } = req.body;
    if (name !== undefined && name.trim()) user.name = name.trim();
    if (mobile !== undefined && String(mobile).trim()) user.mobile = String(mobile).trim();
    if (address !== undefined) user.address = address.trim();
    if (cityId !== undefined) user.cityId = cityId || null;
    if (localAreaId !== undefined) user.localAreaId = localAreaId || null;
    if (profileImage !== undefined) user.profileImage = profileImage;

    await user.save();

    const safeUser = user.toObject();
    delete safeUser.password;
    delete safeUser.accesstoken;
    delete safeUser.emailVerifyAccesstoken;

    return res.status(200).json({
      success: true,
      message: "Profile updated successfully",
      user: safeUser,
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

export const verifyUserToken = async (req, res) => {
  const { token, id, role } = req.body;

  if (!token || !id || !role) {
    return res.status(400).json({
      success: false,
      valid: false,
      message: "Token, id and role are required",
    });
  }

  try {
    jwt.verify(token, JWT_SECRET());
    const user = await Suser.findOne({ suid: id, accesstoken: token });

    if (!user || user.isActive === false) {
      return res.json({
        success: false,
        valid: false,
        message: "Invalid token or account inactive",
      });
    }

    return res.json({ success: true, valid: true });
  } catch (err) {
    return res.json({
      success: false,
      valid: false,
      message: "Error verifying token",
    });
  }
};

export const updateProviderId = async (req, res) => {
  try {
    const { suid, sprovid } = req.body;
    if (!suid || !sprovid) {
      return res.status(400).json({ success: false, message: "suid and sprovid are required" });
    }
    const user = await Suser.findOne({ suid });
    if (!user) {
      return res.status(404).json({ success: false, message: "User not found" });
    }
    user.sprovid = sprovid;
    await user.save();
    return res.status(200).json({
      success: true,
      message: "Provider ID updated successfully",
      user,
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

export const getUsersByProviderId = async (req, res) => {
  try {
    const { sprovid } = req.params;
    if (!sprovid) {
      return res.status(400).json({ success: false, message: "Provider ID required" });
    }
    const users = await Suser.find({ sprovid }).select("-password -accesstoken -emailVerifyAccesstoken");
    return res.status(200).json({ success: true, users });
  } catch (error) {
    return res.status(500).json({ success: false, message: "Server Error" });
  }
};
