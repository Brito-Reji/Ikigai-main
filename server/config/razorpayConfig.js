import Razorpay from "razorpay";
import { AppError } from "../errors/AppError.js";
import { HTTP_STATUS } from "../utils/httpStatus.js";

const keyId = process.env.RAZORPAY_KEY_ID?.trim();
const keySecret = process.env.RAZORPAY_KEY_SECRET?.trim();
const razorpay = keyId && keySecret
  ? new Razorpay({ key_id: keyId, key_secret: keySecret })
  : null;

export const requireRazorpay = () => {
  if (!razorpay) {
    throw new AppError("Razorpay payments are currently unavailable", HTTP_STATUS.SERVICE_UNAVAILABLE);
  }
  return razorpay;
};
