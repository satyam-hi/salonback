import { Router } from "express";
import {
  getAllCity,
  registerCity,
  updateCity,
  deleteCity,
} from "../controllers/cityController.js";
import { SuperAdminAuthMiddleware } from "../middleware/superAdminAuth.js";

const cityRouter = Router();

cityRouter.get("/", getAllCity);
cityRouter.post("/register", SuperAdminAuthMiddleware, registerCity);
cityRouter.put("/:sctyid", SuperAdminAuthMiddleware, updateCity);
cityRouter.delete("/:sctyid", SuperAdminAuthMiddleware, deleteCity);

export default cityRouter;
