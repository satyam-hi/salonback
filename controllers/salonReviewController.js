import SalonReview from "../models/salonReviewModel.js";
import Appointment from "../models/appointmentModel.js";
import Sprovider from "../models/providerModel.js";
import { makeId, awardPartnerPoints, createNotification } from "../utils/salonHelpers.js";

// Customer: submit rating (1-5) & written review for a COMPLETED appointment (only once!)
export const submitSalonReview = async (req, res) => {
  try {
    const customerId = req.user.id;
    const { appointmentId, rating, comment = "" } = req.body;

    const numRating = Number(rating);
    if (!appointmentId || Number.isNaN(numRating) || numRating < 1 || numRating > 5) {
      return res.status(400).json({
        success: false,
        message: "Valid appointment ID and rating between 1 and 5 stars are required",
      });
    }

    const appointment = await Appointment.findOne({ appointmentId, customerId });
    if (!appointment) {
      return res.status(404).json({ success: false, message: "Appointment not found" });
    }

    if (appointment.status !== "COMPLETED") {
      return res.status(400).json({
        success: false,
        message: "Only completed appointments can be reviewed",
      });
    }

    const existing = await SalonReview.findOne({ appointmentId });
    if (existing || appointment.isReviewed) {
      return res.status(409).json({
        success: false,
        message: "You have already submitted a review for this appointment",
      });
    }

    const roundedRating = Math.round(numRating);
    const reviewId = makeId("REV");

    const review = await SalonReview.create({
      reviewId,
      appointmentId,
      customerId,
      customerName: appointment.customerName,
      partnerId: appointment.partnerId,
      serviceName: appointment.serviceName,
      rating: roundedRating,
      comment: comment.trim(),
      pointsAwarded: false,
    });

    appointment.isReviewed = true;
    await appointment.save();

    // Rating points: 1★=+1, 2★=+2, 3★=+3, 4★=+4, 5★=+5 (idempotent)
    const ptsRes = await awardPartnerPoints({
      partnerId: appointment.partnerId,
      appointmentId,
      reviewId,
      type: "CUSTOMER_RATING",
      points: roundedRating,
      description: `${roundedRating}-star review from ${appointment.customerName} on ${appointmentId}`,
    });

    if (ptsRes.awarded) {
      review.pointsAwarded = true;
      await review.save();
    }

    // Recompute partner average rating & review count accurately from DB
    const stats = await SalonReview.aggregate([
      { $match: { partnerId: appointment.partnerId } },
      { $group: { _id: null, avg: { $avg: "$rating" }, count: { $sum: 1 } } },
    ]);

    if (stats.length > 0) {
      await Sprovider.updateOne(
        { sprovid: appointment.partnerId },
        {
          $set: {
            averageRating: Math.round(stats[0].avg * 10) / 10,
            totalReviews: stats[0].count,
          },
        }
      );
    }

    await createNotification({
      recipientRole: "partner",
      recipientId: appointment.partnerId,
      title: `New ${roundedRating}★ Review Received!`,
      message: `${appointment.customerName} rated "${appointment.serviceName}" ${roundedRating}/5 stars (+${roundedRating} ranking pts).`,
      type: "review",
      appointmentId,
      pushEventKey: `REVIEW_RECEIVED:${reviewId}`,
    });

    return res.status(201).json({
      success: true,
      message: "Thank you for your review!",
      review,
    });
  } catch (error) {
    if (error.code === 11000) {
      return res.status(409).json({
        success: false,
        message: "This appointment has already been reviewed",
      });
    }
    return res.status(500).json({ success: false, message: error.message });
  }
};

// Public: get all reviews for a partner
export const getPartnerReviews = async (req, res) => {
  try {
    const { partnerId } = req.params;
    const [reviews, provider] = await Promise.all([
      SalonReview.find({ partnerId }).sort({ createdAt: -1 }).lean(),
      Sprovider.findOne({ sprovid: partnerId }).select("averageRating totalReviews").lean(),
    ]);

    return res.status(200).json({
      success: true,
      averageRating: provider?.averageRating || 0,
      totalReviews: provider?.totalReviews || 0,
      reviews,
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};
