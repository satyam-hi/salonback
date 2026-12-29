import SalonService from "../models/salonServiceModel.js";
import Appointment from "../models/appointmentModel.js";
import Sprovider from "../models/providerModel.js";
import {
  getPlatformSettings,
  getOrCreateAvailability,
  getAllowedBookingDates,
  calculateAvailableSlots,
  timeToMinutes,
  formatDateKey,
} from "../utils/salonHelpers.js";

// Partner: get own availability settings
export const getMyAvailability = async (req, res) => {
  try {
    const sprovid = req.provider.id;
    const settings = await getPlatformSettings();
    const availability = await getOrCreateAvailability(sprovid, settings);
    return res.status(200).json({
      success: true,
      availability,
      platformMinAdvanceMinutes: settings.defaultMinAdvanceMinutes,
      bookingWindowDays: settings.bookingWindowDays,
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

// Partner: update availability settings
export const updateMyAvailability = async (req, res) => {
  try {
    const sprovid = req.provider.id;
    const settings = await getPlatformSettings();
    const availability = await getOrCreateAvailability(sprovid, settings);

    const {
      workingDays,
      openingTime,
      closingTime,
      slotIntervalMinutes,
      breakTimes,
      unavailableDates,
      minAdvanceMinutes,
      customSlots,
    } = req.body;

    if (openingTime !== undefined && closingTime !== undefined) {
      const o = timeToMinutes(openingTime);
      const c = timeToMinutes(closingTime);
      if (o === null || c === null || c <= o) {
        return res.status(400).json({
          success: false,
          message: "Opening time must be valid and earlier than closing time",
        });
      }
      availability.openingTime = openingTime;
      availability.closingTime = closingTime;
    }

    if (Array.isArray(workingDays)) {
      const validDays = [...new Set(workingDays.map(Number).filter((d) => d >= 0 && d <= 6))];
      if (validDays.length === 0) {
        return res.status(400).json({ success: false, message: "Select at least one working day" });
      }
      availability.workingDays = validDays;
    }

    if (slotIntervalMinutes !== undefined) {
      const iv = Number(slotIntervalMinutes);
      if (Number.isNaN(iv) || iv < 15 || iv > 120) {
        return res.status(400).json({
          success: false,
          message: "Slot interval must be between 15 and 120 minutes",
        });
      }
      availability.slotIntervalMinutes = iv;
    }

    if (Array.isArray(breakTimes)) {
      const validBreaks = breakTimes.filter((b) => {
        const s = timeToMinutes(b.start);
        const e = timeToMinutes(b.end);
        return s !== null && e !== null && e > s;
      });
      availability.breakTimes = validBreaks;
    }

    if (Array.isArray(unavailableDates)) {
      availability.unavailableDates = [...new Set(unavailableDates.filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)))];
    }

    if (minAdvanceMinutes !== undefined) {
      const platformFloor = Math.max(15, settings.defaultMinAdvanceMinutes || 15);
      const val = Number(minAdvanceMinutes);
      if (Number.isNaN(val) || val < platformFloor) {
        return res.status(400).json({
          success: false,
          message: `Minimum advance booking time must be at least ${platformFloor} minutes`,
        });
      }
      availability.minAdvanceMinutes = val;
    }

    if (Array.isArray(customSlots)) {
      availability.customSlots = [...new Set(customSlots.filter((t) => timeToMinutes(t) !== null))].sort();
    }

    await availability.save();

    return res.status(200).json({
      success: true,
      message: "Availability settings saved successfully",
      availability,
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

// Public: dynamic slot availability calculator supporting BOTH single serviceId and multiple serviceIds/quantities
export const getDynamicSlots = async (req, res) => {
  try {
    const { partnerId } = req.params;
    const { date, serviceId, serviceIds, durationMinutes } = req.query;

    const partner = await Sprovider.findOne({ sprovid: partnerId })
      .select("sprovid name salonName isOnline isActive approvalStatus")
      .lean();

    if (!partner) {
      return res.status(404).json({ success: false, message: "Partner not found" });
    }

    const settings = await getPlatformSettings();
    const allowedDates = getAllowedBookingDates(settings.bookingWindowDays);
    const targetDate = date || formatDateKey();

    if (partner.approvalStatus !== "approved" || partner.isActive === false) {
      return res.status(200).json({
        success: true,
        partnerOnline: false,
        canBook: false,
        allowedDates,
        date: targetDate,
        reason: "This partner is currently unavailable for booking.",
        slots: [],
      });
    }

    let duration = Number(durationMinutes) || 30;

    // Multi-service duration calculation: serviceIds="SVC-1:2,SVC-2:1" or "SVC-1,SVC-2"
    if (serviceIds && String(serviceIds).trim()) {
      const rawItems = String(serviceIds)
        .split(",")
        .map((part) => part.trim())
        .filter(Boolean)
        .map((part) => {
          const [id, qtyStr] = part.split(":");
          const qty = Math.min(10, Math.max(1, Number(qtyStr) || 1));
          return { id: id?.trim(), qty };
        })
        .filter((x) => x.id);

      const uniqueIds = [...new Set(rawItems.map((x) => x.id))];
      const svcs = await SalonService.find({
        sserviceid: { $in: uniqueIds },
        sprovid: partnerId,
        isActive: true,
      }).lean();

      if (svcs.length !== uniqueIds.length) {
        return res.status(400).json({
          success: false,
          message: "One or more selected services are unavailable or belong to a different partner.",
        });
      }

      const svcMap = Object.fromEntries(svcs.map((s) => [s.sserviceid, s]));
      duration = rawItems.reduce(
        (sum, item) => sum + Number(svcMap[item.id]?.durationMinutes || 30) * item.qty,
        0
      );
    } else if (serviceId) {
      const svc = await SalonService.findOne({ sserviceid: serviceId, sprovid: partnerId, isActive: true }).lean();
      if (!svc) {
        return res.status(404).json({ success: false, message: "Selected service not found or inactive" });
      }
      duration = svc.durationMinutes;
    }

    const [availability, existingAppointments] = await Promise.all([
      getOrCreateAvailability(partnerId, settings),
      Appointment.find({
        partnerId,
        appointmentDate: targetDate,
        status: { $in: ["PENDING", "ACCEPTED", "ASSIGNED", "IN_PROGRESS", "COMPLETED"] },
      }).lean(),
    ]);

    const result = calculateAvailableSlots({
      availability,
      serviceDurationMinutes: duration,
      dateKey: targetDate,
      existingAppointments,
      settings,
    });

    return res.status(200).json({
      success: true,
      partnerOnline: Boolean(partner.isOnline),
      canBook: Boolean(partner.isOnline) && result.isAvailableDay,
      serviceDurationMinutes: duration,
      ...result,
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};
