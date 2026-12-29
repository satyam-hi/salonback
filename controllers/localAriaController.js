import SlocalAria from "../models/localAriaModel.js";

export const getAllLocalAria = async (req, res) => {
  try {
    const { cityId, includeInactive } = req.query;
    const filter = includeInactive === "true" ? {} : { isActive: { $ne: false } };
    if (cityId) {
      filter.sctyid = cityId;
    }

    const localAreas = await SlocalAria.find(filter).sort({ name: 1 });
    return res.status(200).json({
      success: true,
      message: "Local areas fetched successfully",
      localAreas,
    });
  } catch (error) {
    console.error("Error fetching local areas:", error);
    return res.status(500).json({
      success: false,
      message: "Internal Server Error",
      error: error.message,
    });
  }
};

export const registerLocalAria = async (req, res) => {
  try {
    const { name, sctyid } = req.body;
    const cleanName = name?.trim();

    if (!cleanName || !sctyid) {
      return res.status(400).json({ success: false, message: "Name and city are required" });
    }

    const existing = await SlocalAria.findOne({
      sctyid,
      name: { $regex: `^${cleanName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, $options: "i" },
    });
    if (existing) {
      return res.status(409).json({ success: false, message: "Local area already exists in this city" });
    }

    const sloctyid = `SLOCALCITY-${Date.now()}`;
    const newArea = await SlocalAria.create({
      sloctyid,
      sctyid,
      name: cleanName,
      isActive: true,
    });

    return res.status(201).json({
      success: true,
      message: "Local area registered successfully",
      city: newArea.toObject(),
      localArea: newArea.toObject(),
    });
  } catch (error) {
    console.error("Error registering local area:", error);
    return res.status(500).json({
      success: false,
      message: "Internal Server Error",
      error: error.message,
    });
  }
};

export const updateLocalAria = async (req, res) => {
  try {
    const { sloctyid } = req.params;
    const { name, sctyid, isActive } = req.body;

    const area = await SlocalAria.findOne({ sloctyid });
    if (!area) {
      return res.status(404).json({ success: false, message: "Local area not found" });
    }

    if (sctyid) area.sctyid = sctyid;
    if (name !== undefined && name.trim()) area.name = name.trim();
    if (typeof isActive === "boolean") area.isActive = isActive;

    await area.save();
    return res.status(200).json({
      success: true,
      message: "Local area updated successfully",
      localArea: area,
    });
  } catch (error) {
    if (error.code === 11000) {
      return res.status(409).json({ success: false, message: "Local area already exists in this city" });
    }
    return res.status(500).json({ success: false, message: error.message });
  }
};

export const deleteLocalAria = async (req, res) => {
  try {
    const { sloctyid } = req.params;
    const deleted = await SlocalAria.findOneAndDelete({ sloctyid });
    if (!deleted) {
      return res.status(404).json({ success: false, message: "Local area not found" });
    }
    return res.status(200).json({ success: true, message: "Local area deleted successfully" });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};
