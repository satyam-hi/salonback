import { Router } from "express";
import {
  getAllUsers,
  registerUser,
  verifyEmail,
  forgotPassword,
  loginUser,
  logoutUser,
  getUserBySuid,
  updateUserProfile,
  verifyUserToken,
  updateProviderId,
  getUsersByProviderId,
} from "../controllers/userController.js";
import { userAuthMiddleware } from "../middleware/userAuth.js";
import { SuperAdminAuthMiddleware } from "../middleware/superAdminAuth.js";

const userRouter = Router();

userRouter.get("/users", SuperAdminAuthMiddleware, getAllUsers);
userRouter.post("/register", registerUser);
userRouter.post("/verify-email", verifyEmail);
userRouter.post("/forgot-password", forgotPassword);
userRouter.post("/login", loginUser);
userRouter.post("/logout", logoutUser);
userRouter.get("/user/:suid", getUserBySuid);
userRouter.put("/profile", userAuthMiddleware, updateUserProfile);
userRouter.post("/verify-token", verifyUserToken);
userRouter.put("/update-provider-id", updateProviderId);
userRouter.get("/provider-users/:sprovid", getUsersByProviderId);

export default userRouter;
