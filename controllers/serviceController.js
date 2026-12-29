import Sservices from "../models/servicesModel.js";

export const getAllServices = async (req, res) => {
  try {
    const { includeInactive } = req.query;
    const filter = includeInactive === "true" ? {} : { isActive: { $ne: false } };
    const services = await Sservices.find(filter).sort({ name: 1 });
    return res.status(200).json({
      success: true,
      message: "All Services fetched successfully",
      services,
      categories: services,
    });
  } catch (error) {
    console.error("Error fetching Services:", error);
    return res.status(500).json({
      success: false,
      message: "Internal Server Error",
      error: error.message,
    });
  }
};

export const registerServices = async (req, res) => {
  try {
    const { name, description = "", icon = "✨", image = "" } = req.body;
    const cleanName = name?.trim();

    if (!cleanName) {
      return res.status(400).json({ success: false, message: "Category name is required" });
    }

    const existing = await Sservices.findOne({
      name: { $regex: `^${cleanName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, $options: "i" },
    });
    if (existing) {
      return res.status(409).json({ success: false, message: "Service category already exists" });
    }

    const ssrvcid = `SSERVICES-${Date.now()}`;
    const newCategory = await Sservices.create({
      ssrvcid,
      name: cleanName,
      description,
      icon,
      image,
      isActive: true,
    });

    return res.status(201).json({
      success: true,
      message: "Service category created successfully",
      Services: newCategory.toObject(),
      category: newCategory.toObject(),
    });
  } catch (error) {
    console.error("Error registering Service:", error);
    return res.status(500).json({
      success: false,
      message: "Internal Server Error",
      error: error.message,
    });
  }
};

export const updateServiceCategory = async (req, res) => {
  try {
    const { ssrvcid } = req.params;
    const { name, description, icon, image, isActive } = req.body;

    const category = await Sservices.findOne({ ssrvcid });
    if (!category) {
      return res.status(404).json({ success: false, message: "Category not found" });
    }

    if (name !== undefined && name.trim()) category.name = name.trim();
    if (description !== undefined) category.description = description;
    if (icon !== undefined) category.icon = icon;
    if (image !== undefined) category.image = image;
    if (typeof isActive === "boolean") category.isActive = isActive;

    await category.save();
    return res.status(200).json({
      success: true,
      message: "Category updated successfully",
      category,
    });
  } catch (error) {
    if (error.code === 11000) {
      return res.status(409).json({ success: false, message: "Category name already exists" });
    }
    return res.status(500).json({ success: false, message: error.message });
  }
};

export const deleteServiceCategory = async (req, res) => {
  try {
    const { ssrvcid } = req.params;
    const deleted = await Sservices.findOneAndDelete({ ssrvcid });
    if (!deleted) {
      return res.status(404).json({ success: false, message: "Category not found" });
    }
    return res.status(200).json({ success: true, message: "Category deleted successfully" });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};
