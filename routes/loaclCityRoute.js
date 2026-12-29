import { Router } from "express";
import {
  getAllLocalAria,
  registerLocalAria,
  updateLocalAria,
  deleteLocalAria,
} from "../controllers/localAriaController.js";
import { SuperAdminAuthMiddleware } from "../middleware/superAdminAuth.js";

const localAriaRouter = Router();

localAriaRouter.get("/", getAllLocalAria);
localAriaRouter.post("/register", SuperAdminAuthMiddleware, registerLocalAria);
localAriaRouter.put("/:sloctyid", SuperAdminAuthMiddleware, updateLocalAria);
localAriaRouter.delete("/:sloctyid", SuperAdminAuthMiddleware, deleteLocalAria);

export default localAriaRouter;
