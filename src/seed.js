import dotenv from "dotenv";
import mongoose from "mongoose";
import Ssuperadmin from "../models/superAminModel.js";
import Scity from "../models/cityModel.js";
import SlocalAria from "../models/localAriaModel.js";
import Sservices from "../models/servicesModel.js";
import PlatformSettings from "../models/platformSettingsModel.js";

dotenv.config();

const DEFAULT_CATEGORIES = [
  { name: "Haircut", icon: "✂️", description: "Classic, layered, and trendy haircuts for women & men" },
  { name: "Hair Styling", icon: "💇", description: "Blow-dry, curls, straightening, and event styling" },
  { name: "Facial", icon: "🧖", description: "Deep cleansing, glow, gold, and anti-aging facials" },
  { name: "Makeup", icon: "💄", description: "Party, HD, airbrush, and subtle glam makeup" },
  { name: "Hair Colour", icon: "🎨", description: "Root touch-up, global colour, balayage, and highlights" },
  { name: "Manicure", icon: "💅", description: "Classic, gel, French, and spa manicure treatments" },
  { name: "Pedicure", icon: "🦶", description: "Relaxing spa pedicure, callus care, and nail polish" },
  { name: "Waxing", icon: "🌸", description: "Hygienic honey, chocolate, and Rica waxing services" },
  { name: "Bridal Makeup", icon: "👰", description: "Complete bridal makeup, hair, and draping packages" },
  { name: "Skin Care", icon: "✨", description: "Detan, cleanup, threading, bleach, and skin therapy" },
];

const DEFAULT_CITIES = [
  { name: "Indore", areas: ["Vijay Nagar", "Bhawarkuan", "Palasia", "Khandwa Naka", "Rajwada"] },
  { name: "Mumbai", areas: ["Andheri West", "Bandra", "Powai", "Juhu", "Malad"] },
  { name: "Delhi", areas: ["Connaught Place", "Saket", "Lajpat Nagar", "Dwarka", "Rohini"] },
  { name: "Bangalore", areas: ["Koramangala", "Indiranagar", "HSR Layout", "Whitefield", "Jayanagar"] },
];

const seed = async () => {
  await mongoose.connect(process.env.MONGO_URI);
  console.log("✅ Connected to MongoDB for seeding...");

  // 1. Platform Settings
  await PlatformSettings.findOneAndUpdate(
    { key: "default" },
    { $setOnInsert: { key: "default" } },
    { upsert: true, new: true }
  );
  console.log("✔ Platform settings ready");

  // 2. Super Admin
  let admin = await Ssuperadmin.findOne({});
  if (!admin) {
    const code = process.env.DEFAULT_ADMIN_CODE || "GLOW-ADMIN-2026";
    admin = await Ssuperadmin.create({ name: "Super Admin", adminCode: code });
    console.log(`✔ Created default Super Admin (adminCode: ${admin.adminCode})`);
  } else {
    console.log(`✔ Super Admin already exists (name: ${admin.name})`);
  }

  // 3. Service Categories
  for (let i = 0; i < DEFAULT_CATEGORIES.length; i++) {
    const cat = DEFAULT_CATEGORIES[i];
    const exists = await Sservices.findOne({ name: cat.name });
    if (!exists) {
      await Sservices.create({
        ssrvcid: `SSERVICES-${Date.now()}-${i}`,
        name: cat.name,
        icon: cat.icon,
        description: cat.description,
        isActive: true,
      });
    }
  }
  console.log(`✔ Service categories ready (${DEFAULT_CATEGORIES.length} checked)`);

  // 4. Cities & Local Areas
  for (let c = 0; c < DEFAULT_CITIES.length; c++) {
    const cityData = DEFAULT_CITIES[c];
    let city = await Scity.findOne({ name: cityData.name });
    if (!city) {
      city = await Scity.create({
        sctyid: `SCITY-${Date.now()}-${c}`,
        name: cityData.name,
        isActive: true,
      });
    }
    for (let a = 0; a < cityData.areas.length; a++) {
      const areaName = cityData.areas[a];
      const existingArea = await SlocalAria.findOne({ sctyid: city.sctyid, name: areaName });
      if (!existingArea) {
        await SlocalAria.create({
          sloctyid: `SLOCALCITY-${Date.now()}-${c}-${a}`,
          sctyid: city.sctyid,
          name: areaName,
          isActive: true,
        });
      }
    }
  }
  console.log("✔ Cities and local areas ready");

  await mongoose.disconnect();
  console.log("🎉 Seeding completed!");
};

seed().catch((err) => {
  console.error("Seed failed:", err);
  process.exit(1);
});
