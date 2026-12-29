import { Router } from "express";
import {
  getAllServices,
  registerServices,
  updateServiceCategory,
  deleteServiceCategory,
} from "../controllers/serviceController.js";
import { SuperAdminAuthMiddleware } from "../middleware/superAdminAuth.js";

const servicesRouter = Router();

servicesRouter.get("/", getAllServices);
servicesRouter.post("/register", SuperAdminAuthMiddleware, registerServices);
servicesRouter.put("/:ssrvcid", SuperAdminAuthMiddleware, updateServiceCategory);
servicesRouter.delete("/:ssrvcid", SuperAdminAuthMiddleware, deleteServiceCategory);

export default servicesRouter;
