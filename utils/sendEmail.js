import nodemailer from "nodemailer";

export const sendEmail = async (to, subject, text) => {
  const user = process.env.EMAIL_USER;
  const pass = process.env.EMAIL_PASS;

  if (!user || !pass) {
    console.warn(`[EMAIL SKIPPED - SMTP not configured] To: ${to} | Subject: ${subject} | Body: ${text}`);
    return true;
  }

  try {
    const transporter = nodemailer.createTransport({
      host: process.env.EMAIL_HOST || "smtp.gmail.com",
      port: Number(process.env.EMAIL_PORT) || 587,
      secure: Number(process.env.EMAIL_PORT) === 465,
      auth: {
        user,
        pass,
      },
    });

    await transporter.sendMail({
      from: process.env.EMAIL_FROM || user,
      to,
      subject,
      text,
    });

    return true;
  } catch (error) {
    console.error(`[EMAIL ERROR] To: ${to} | ${error.message}`);
    // Log OTP safely in non-production environments so local testing is not blocked
    if (process.env.NODE_ENV !== "production") {
      console.warn(`[DEV EMAIL FALLBACK] To: ${to} | Subject: ${subject} | Body: ${text}`);
    }
    return false;
  }
};
