import Scity from "../models/cityModel.js";

export const getAllCity = async (req, res) => {
  try {
    const { includeInactive } = req.query;
    const filter = includeInactive === "true" ? {} : { isActive: { $ne: false } };
    const citys = await Scity.find(filter).sort({ name: 1 });
    return res.status(200).json({
      success: true,
      message: "All city fetched successfully",
      citys,
      cities: citys,
    });
  } catch (error) {
    console.error("Error fetching City:", error);
    return res.status(500).json({
      success: false,
      message: "Internal Server Error",
      error: error.message,
    });
  }
};

export const registerCity = async (req, res) => {
  try {
    const { name } = req.body;
    const cleanName = name?.trim();

    if (!cleanName) {
      return res.status(400).json({ success: false, message: "City name is required" });
    }

    const existingCity = await Scity.findOne({
      name: { $regex: `^${cleanName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, $options: "i" },
    });
    if (existingCity) {
      return res.status(409).json({ success: false, message: "City is already registered" });
    }

    const sctyid = `SCITY-${Date.now()}`;
    const newCity = await Scity.create({ sctyid, name: cleanName, isActive: true });

    return res.status(201).json({
      success: true,
      message: "City registered successfully",
      city: newCity.toObject(),
    });
  } catch (error) {
    console.error("Error registering city:", error);
    return res.status(500).json({
      success: false,
      message: "Internal Server Error",
      error: error.message,
    });
  }
};

export const updateCity = async (req, res) => {
  try {
    const { sctyid } = req.params;
    const { name, isActive } = req.body;

    const city = await Scity.findOne({ sctyid });
    if (!city) {
      return res.status(404).json({ success: false, message: "City not found" });
    }

    if (name !== undefined && name.trim()) {
      const cleanName = name.trim();
      const dup = await Scity.findOne({
        sctyid: { $ne: sctyid },
        name: { $regex: `^${cleanName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, $options: "i" },
      });
      if (dup) {
        return res.status(409).json({ success: false, message: "City name already exists" });
      }
      city.name = cleanName;
    }

    if (typeof isActive === "boolean") {
      city.isActive = isActive;
    }

    await city.save();
    return res.status(200).json({
      success: true,
      message: "City updated successfully",
      city,
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

export const deleteCity = async (req, res) => {
  try {
    const { sctyid } = req.params;
    const deleted = await Scity.findOneAndDelete({ sctyid });
    if (!deleted) {
      return res.status(404).json({ success: false, message: "City not found" });
    }
    return res.status(200).json({ success: true, message: "City deleted successfully" });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};
