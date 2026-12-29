import SalonService from "../models/salonServiceModel.js";
import Sservices from "../models/servicesModel.js";
import Sprovider from "../models/providerModel.js";
import {
  makeId,
  getPlatformSettings,
  calculateServicePricing,
  round2,
} from "../utils/salonHelpers.js";

// Partner: create new salon service (stores original partnerPrice untouched)
export const createSalonService = async (req, res) => {
  try {
    const sprovid = req.provider.id;
    const {
      name,
      description = "",
      categoryId,
      durationMinutes,
      partnerPrice,
      serviceType = "both",
      image = "",
      isActive = true,
    } = req.body;

    if (!name?.trim() || !categoryId || !partnerPrice || !durationMinutes) {
      return res.status(400).json({
        success: false,
        message: "Service name, category, duration, and price are required",
      });
    }

    const numPrice = round2(Number(partnerPrice));
    const numDuration = Number(durationMinutes);

    if (Number.isNaN(numPrice) || numPrice <= 0) {
      return res.status(400).json({ success: false, message: "Price must be greater than 0" });
    }
    if (Number.isNaN(numDuration) || numDuration < 5 || numDuration > 600) {
      return res.status(400).json({
        success: false,
        message: "Duration must be between 5 and 600 minutes",
      });
    }
    if (!["home", "shop", "both"].includes(serviceType)) {
      return res.status(400).json({ success: false, message: "Invalid service type" });
    }

    const category = await Sservices.findOne({ ssrvcid: categoryId });
    if (!category) {
      return res.status(404).json({ success: false, message: "Service category not found" });
    }

    const sserviceid = makeId("SVC");
    const service = await SalonService.create({
      sserviceid,
      sprovid,
      categoryId,
      categoryName: category.name,
      name: name.trim(),
      description: description.trim(),
      durationMinutes: numDuration,
      partnerPrice: numPrice,
      serviceType,
      image,
      isActive: Boolean(isActive),
    });

    // Keep partner's serviceIds category index synced for fast filtering
    await Sprovider.updateOne(
      { sprovid },
      {
        $addToSet: { serviceIds: categoryId },
        ...(serviceType === "home" || serviceType === "both" ? { $set: { offersHomeService: true } } : {}),
      }
    );
    if (serviceType === "shop" || serviceType === "both") {
      await Sprovider.updateOne({ sprovid }, { $set: { offersShopService: true } });
    }

    const settings = await getPlatformSettings();
    const pricing = calculateServicePricing(service.partnerPrice, settings.customerMarkupPercent);

    return res.status(201).json({
      success: true,
      message: "Service added successfully",
      service: { ...service.toObject(), ...pricing },
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

// Partner: list ALL own services (active & inactive)
export const getMySalonServices = async (req, res) => {
  try {
    const sprovid = req.provider.id;
    const [services, settings] = await Promise.all([
      SalonService.find({ sprovid }).sort({ createdAt: -1 }).lean(),
      getPlatformSettings(),
    ]);

    const enriched = services.map((s) => ({
      ...s,
      ...calculateServicePricing(s.partnerPrice, settings.customerMarkupPercent),
    }));

    return res.status(200).json({
      success: true,
      services: enriched,
      markupPercent: settings.customerMarkupPercent,
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

// Public: list active services (optionally by partnerId, categoryId, serviceType, search)
export const getPublicSalonServices = async (req, res) => {
  try {
    const { partnerId, categoryId, serviceType, search } = req.query;
    const filter = { isActive: true };
    if (partnerId) filter.sprovid = partnerId;
    if (categoryId) filter.categoryId = categoryId;
    if (serviceType && ["home", "shop"].includes(serviceType)) {
      filter.serviceType = { $in: [serviceType, "both"] };
    }
    if (search?.trim()) {
      filter.name = { $regex: search.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), $options: "i" };
    }

    const [services, settings] = await Promise.all([
      SalonService.find(filter).sort({ createdAt: -1 }).lean(),
      getPlatformSettings(),
    ]);

    const enriched = services.map((s) => ({
      ...s,
      ...calculateServicePricing(s.partnerPrice, settings.customerMarkupPercent),
    }));

    return res.status(200).json({
      success: true,
      services: enriched,
      markupPercent: settings.customerMarkupPercent,
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

// Partner: update own service (markup NEVER stored back into partnerPrice)
export const updateSalonService = async (req, res) => {
  try {
    const sprovid = req.provider.id;
    const { sserviceid } = req.params;
    const service = await SalonService.findOne({ sserviceid, sprovid });

    if (!service) {
      return res.status(404).json({ success: false, message: "Service not found" });
    }

    const {
      name,
      description,
      categoryId,
      durationMinutes,
      partnerPrice,
      serviceType,
      image,
      isActive,
    } = req.body;

    if (name !== undefined && name.trim()) service.name = name.trim();
    if (description !== undefined) service.description = description.trim();
    if (categoryId !== undefined && categoryId !== service.categoryId) {
      const cat = await Sservices.findOne({ ssrvcid: categoryId });
      if (!cat) return res.status(404).json({ success: false, message: "Category not found" });
      service.categoryId = categoryId;
      service.categoryName = cat.name;
    }
    if (durationMinutes !== undefined) {
      const d = Number(durationMinutes);
      if (Number.isNaN(d) || d < 5 || d > 600) {
        return res.status(400).json({ success: false, message: "Duration must be 5–600 minutes" });
      }
      service.durationMinutes = d;
    }
    if (partnerPrice !== undefined) {
      const p = round2(Number(partnerPrice));
      if (Number.isNaN(p) || p <= 0) {
        return res.status(400).json({ success: false, message: "Price must be greater than 0" });
      }
      service.partnerPrice = p;
    }
    if (serviceType !== undefined) {
      if (!["home", "shop", "both"].includes(serviceType)) {
        return res.status(400).json({ success: false, message: "Invalid service type" });
      }
      service.serviceType = serviceType;
    }
    if (image !== undefined) service.image = image;
    if (typeof isActive === "boolean") service.isActive = isActive;

    await service.save();

    // Re-sync partner category & serviceType flags from active services
    const activeServices = await SalonService.find({ sprovid, isActive: true }).lean();
    await Sprovider.updateOne(
      { sprovid },
      {
        $set: {
          serviceIds: [...new Set(activeServices.map((s) => s.categoryId))],
          offersHomeService: activeServices.some((s) => s.serviceType === "home" || s.serviceType === "both"),
          offersShopService: activeServices.some((s) => s.serviceType === "shop" || s.serviceType === "both"),
        },
      }
    );

    const settings = await getPlatformSettings();
    const pricing = calculateServicePricing(service.partnerPrice, settings.customerMarkupPercent);

    return res.status(200).json({
      success: true,
      message: "Service updated successfully",
      service: { ...service.toObject(), ...pricing },
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

// Partner: delete own service
export const deleteSalonService = async (req, res) => {
  try {
    const sprovid = req.provider.id;
    const { sserviceid } = req.params;
    const deleted = await SalonService.findOneAndDelete({ sserviceid, sprovid });

    if (!deleted) {
      return res.status(404).json({ success: false, message: "Service not found" });
    }

    const activeServices = await SalonService.find({ sprovid, isActive: true }).lean();
    await Sprovider.updateOne(
      { sprovid },
      {
        $set: {
          serviceIds: [...new Set(activeServices.map((s) => s.categoryId))],
        },
      }
    );

    return res.status(200).json({
      success: true,
      message: "Service deleted successfully",
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};
