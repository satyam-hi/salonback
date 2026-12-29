import express from "express";
import dotenv from "dotenv";
import cors from "cors";
import RouterMain from "../routes/route.js";
import connectDB from "../config/db.js";

dotenv.config();

const app = express();
const PORT = process.env.PORT || 5000;

app.use(express.json({ limit: "2mb" }));
app.use(
  cors({
    origin: [
      "http://localhost:3000",
      "http://localhost:8000",
      "http://127.0.0.1:3000",
      "http://localhost:3001",
      "https://back-nwex.onrender.com",
      "https://afront.onrender.com",
      "https://afrontself.vercel.app",
      "https://afrontselfbuty.vercel.app",
      "https://salonfront-flame.vercel.app",
    ],
    credentials: true,
  })
);

connectDB();

app.get("/test", (req, res) => {
  res.json({ success: true, sms: "Home Salon Marketplace API is running" });
});

app.use("/api", RouterMain);

// Global 404 for unknown API routes
app.use((req, res) => {
  res.status(404).json({ success: false, message: `Route not found: ${req.method} ${req.originalUrl}` });
});

// Global error handler
app.use((err, req, res, _next) => {
  console.error("Unhandled error:", err);
  res.status(err.status || 500).json({
    success: false,
    message: err.message || "Internal Server Error",
  });
});

app.listen(PORT, () => {
  console.log(`🚀 saty-salon Server running on port ${PORT}`);
});
