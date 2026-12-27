import { requireRazorpay } from "../../config/razorpayConfig.js";
import crypto from "crypto";
import { Course } from "../../models/Course.js";
import { Payment } from "../../models/Payment.js";
import { Order } from "../../models/Order.js";
import { Cart } from "../../models/Cart.js";
import { Wishlist } from "../../models/Wishlist.js";
import { Enrollment } from "../../models/Enrollment.js";
import {
  validateCouponService,
  incrementCouponUsageService,
} from "./couponService.js";
import { getWalletBalance, debitWallet } from "./walletService.js";
import { HTTP_STATUS } from "../../utils/httpStatus.js";
import { AppError } from "../../errors/AppError.js";
import { sendTelegram } from "../../utils/telegram.js";

const formatAmount = (paise = 0) => `₹${(Number(paise) / 100).toFixed(2)}`;

const notifyPurchase = (order) => {
  if (!order) return;

  const titles = (order.courseIds || [])
    .map((course) => course.title)
    .filter(Boolean)
    .join(", ") || "unknown";
  const paidPaise = (order.originalAmount || 0) - (order.discountAmount || 0);

  void sendTelegram(
    [
      "Successful purchase",
      `Courses: ${titles}`,
      `Amount: ${formatAmount(paidPaise)}`,
      `Method: ${order.paymentMethod || "razorpay"}`,
      `User ID: ${order.userId}`,
    ].join("\n")
  );
};

export const createOrderService = async ({
  courseIds,
  userId,
  couponCode,
  useWallet = false,
}) => {
  const razorpay = requireRazorpay();
  const courses = await Course.find({
    _id: { $in: courseIds },
    published: true,
  });

  if (courses.length !== courseIds.length) {
    throw new AppError("One or more courses are not published",HTTP_STATUS.BAD_REQUEST);
  }
  const blockedCourses = courses.filter(data => data.blocked);
  if (blockedCourses.length > 0) {
    const names = blockedCourses.map(c => c.title).join(", ");
    throw new AppError(
      `The following course(s) are currently unavailable: ${names}`,
      HTTP_STATUS.BAD_REQUEST
    );
  }
  const originalAmount = courses.reduce(
    (total, course) => total + course.price,
    0
  );

  // convert paise to rupees
  const originalAmountInRupees = originalAmount / 100;

  let couponId = null;
  let appliedCouponCode = null;
  let discountAmount = 0;

  // validate and apply coupon
  if (couponCode) {
    const couponData = await validateCouponService(
      couponCode,
      userId,
      originalAmountInRupees
    );

    // c convert to paise for payment math
    discountAmount = Math.round(couponData.discountAmount * 100);
    couponId = couponData.couponId;
    appliedCouponCode = couponData.code;
  }

  let finalAmount = originalAmount - discountAmount;
  let walletAmountUsed = 0;

  // apply wallet if requested
  if (useWallet && finalAmount > 0) {
    const walletBalance = await getWalletBalance(userId);
    walletAmountUsed = Math.min(walletBalance, finalAmount);
    finalAmount = finalAmount - walletAmountUsed;
  }
  // if entire amount covered by wallet
  if (finalAmount <= 0) {
    return await processWalletOnlyPayment({
      userId,
      courseIds,
      courses,
      originalAmount,
      discountAmount,
      walletAmountUsed: originalAmount - discountAmount,
      couponId,
      appliedCouponCode,
    });
  }

  const options = {
    amount: finalAmount,
    currency: "INR",
    receipt: `receipt_${Date.now()}`,
  };

  let razorpayOrder;
  try {
    razorpayOrder = await razorpay.orders.create(options);
  } catch (err) {
    console.error("Razorpay order creation failed:", err);
    throw new AppError(
      err?.error?.description || "Failed to create Razorpay order",
      HTTP_STATUS.BAD_REQUEST
    );
  }

  if (!razorpayOrder || !razorpayOrder.id) {
    throw new AppError("Invalid response from Razorpay",HTTP_STATUS.BAD_REQUEST);
  }

  const newOrder = await Order.create({
    userId,
    courseIds: courseIds,
    razorpayOrderId: razorpayOrder.id,
    amount: finalAmount,
    originalAmount,
    discountAmount,
    walletAmountUsed,
    couponCode: appliedCouponCode,
    couponId,
    status: "CREATED",
    paymentMethod: walletAmountUsed > 0 ? "mixed" : "razorpay",
  });

  const populatedOrder = await Order.findById(newOrder._id)
    .populate({
      path: "courseIds",
      select: "title price thumbnail instructor",
      populate: {
        path: "instructor",
        select: "firstName lastName",
      },
    })
    .populate({
      path: "couponId",
      select: "code discountValue discountType maxDiscount",
    });
  let paymentsData;
  let productRatio = [];
  let productDiscount = [];
  if (
    populatedOrder.couponId &&
    (populatedOrder.couponId.discountType === "fixed" ||
      (populatedOrder.amount > populatedOrder.couponId.maxDiscount &&
        populatedOrder.couponId.discountType === "percentage"))
  ) {
    productRatio = populatedOrder.courseIds.map(course => ({
      courseId: course._id,
      ratio: course.price / populatedOrder.originalAmount,
    }));

    productDiscount = productRatio.map(ratio => ({
      courseId: ratio.courseId,
      discountAmount: ratio.ratio * populatedOrder.discountAmount,
    }));

    paymentsData = courses.map(course => {
      const discount = productDiscount.find(
        item => item.courseId.toString() === course._id.toString()
      );
      return {
        courseId: course._id,
        userId,
        razorpayOrderId: razorpayOrder.id,
        amount: course.price - (discount?.discountAmount || 0),
        status: "CREATED",
      };
    });
  } else {
    paymentsData = courses.map(course => ({
      courseId: course._id,
      userId,
      razorpayOrderId: razorpayOrder.id,
      amount: course.price,
      status: "CREATED",
    }));
  }

  await Payment.insertMany(paymentsData);

  return {
    orderId: newOrder._id,
    razorpayOrderId: razorpayOrder.id,
    amount: finalAmount,
    originalAmount,
    discountAmount,
    walletAmountUsed,
    couponCode: appliedCouponCode,
    currency: "INR",
    paymentMethod: "razorpay",
    enrolledDetails: populatedOrder,
    message: "Order created successfully",
  };
};

// full wallet payment - no razorpay needed
const processWalletOnlyPayment = async ({
  userId,
  courseIds,
  courses,
  originalAmount,
  discountAmount,
  walletAmountUsed,
  couponId,
  appliedCouponCode,
}) => {
  const walletOrderId = `wallet_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;

  const order = await Order.create({
    userId,
    courseIds,
    razorpayOrderId: walletOrderId,
    amount: 0,
    originalAmount,
    discountAmount,
    walletAmountUsed,
    couponCode: appliedCouponCode,
    couponId,
    status: "PAID",
    paymentMethod: "wallet",
  });

  // debit wallet
  await debitWallet({
    userId,
    amount: walletAmountUsed,
    reason: `Payment for ${courses.length} course(s)`,
    relatedOrderId: order._id,
  });

  // increment coupon usage
  if (couponId) {
    await incrementCouponUsageService(couponId, userId);
  }

  // create payments
  const paymentsData = courses.map(course => ({
    courseId: course._id,
    userId,
    razorpayOrderId: walletOrderId,
    amount: course.price,
    status: "PAID",
    releaseDate: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
    releaseStatus: "HELD",
  }));

  await Payment.insertMany(paymentsData);

  // create or reactivate enrollments
  const payments = await Payment.find({ razorpayOrderId: walletOrderId });
  for (const p of payments) {
    await Enrollment.findOneAndUpdate(
      { user: userId, course: p.courseId },
      { $set: { payment: p._id, status: "active" } },
      { upsert: true, new: true }
    );
  }

  // clear cart and wishlist
  await Cart.updateMany(
    { userId, courses: { $in: courseIds } },
    { $pull: { courses: { $in: courseIds } } }
  );
  await Wishlist.updateMany(
    { userId, courses: { $in: courseIds } },
    { $pull: { courses: { $in: courseIds } } }
  );

  // populate course details for response
  const populatedOrder = await Order.findById(order._id).populate({
    path: "courseIds",
    select: "title price thumbnail instructor",
    populate: {
      path: "instructor",
      select: "firstName lastName",
    },
  });

  notifyPurchase(populatedOrder);

  return {
    razorpayOrderId: walletOrderId,
    amount: 0,
    originalAmount,
    discountAmount,
    walletAmountUsed,
    couponCode: appliedCouponCode,
    currency: "INR",
    paymentMethod: "wallet",
    paidInFull: true,
    enrolledDetails: populatedOrder,
    message: "Payment completed using wallet",
  };
};

export const verifyPaymentService = ({
  razorpay_payment_id,
  razorpay_order_id,
  razorpay_signature,
}) => {
  const expectedSignature = crypto
    .createHmac("sha256", requireRazorpay().key_secret)
    .update(`${razorpay_order_id}|${razorpay_payment_id}`)
    .digest("hex");

  if (expectedSignature !== razorpay_signature) {
    throw new AppError("Invalid payment signature",HTTP_STATUS.BAD_REQUEST);
  }

  return true;
};

export const updatePaymentStatusService = async ({
  razorpay_order_id,
  razorpay_payment_id,
  razorpay_signature,
}) => {
  requireRazorpay();
  const order = await Order.findOne({ razorpayOrderId: razorpay_order_id });

  if (!order) {
    throw new AppError("Order not found",HTTP_STATUS.NOT_FOUND);
  }

  order.status = "PAID";
  await order.save();

  // debit wallet for mixed payments
  if (order.walletAmountUsed > 0) {
    await debitWallet({
      userId: order.userId,
      amount: order.walletAmountUsed,
      reason: `Payment for ${order.courseIds.length} course(s)`,
      relatedOrderId: order._id,
    });
  }

  // increment coupon usage
  if (order.couponId) {
    await incrementCouponUsageService(order.couponId, order.userId);
  }

  await Payment.updateMany(
    { razorpayOrderId: razorpay_order_id },
    {
      status: "PAID",
      razorpayPaymentId: razorpay_payment_id,
      razorpaySignature: razorpay_signature,
      releaseDate: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000), // 7 days
      releaseStatus: "HELD",
    }
  );
  // create or reactivate enrollments
  const payments = await Payment.find({ razorpayOrderId: razorpay_order_id });
  for (const p of payments) {
    await Enrollment.findOneAndUpdate(
      { user: order.userId, course: p.courseId },
      { $set: { payment: p._id, status: "active" } },
      { upsert: true, new: true }
    );
  }

  await Cart.updateMany(
    { userId: order.userId, courses: { $in: order.courseIds } },
    { $pull: { courses: { $in: order.courseIds } } }
  );
  await Wishlist.updateMany(
    { userId: order.userId, courses: { $in: order.courseIds } },
    { $pull: { courses: { $in: order.courseIds } } }
  );
  let enrolledDetails = await Order.findOne({
    razorpayOrderId: razorpay_order_id,
  }).populate({
    path: "courseIds",
    select: "title price thumbnail instructor",
    populate: {
      path: "instructor",
      select: "firstName lastName",
    },
  });

  notifyPurchase(enrolledDetails);

  return { paymentId: razorpay_payment_id, enrolledDetails };
};

export const getOrderHistoryService = async userId => {
  const orders = await Order.find({
    userId,
    status: { $in: ["PAID", "REFUNDED"] },
  })
    .populate({
      path: "courseIds",
      select: "title price thumbnail",
    })
    .populate({
      path: "couponId",
      select: "code discountType discountValue",
    })
    .sort({ createdAt: -1 });

  // get payment details for each order

  const ordersWithPayments = await Promise.all(
    orders.map(async order => {
      const payments = await Payment.find({
        razorpayOrderId: order.razorpayOrderId,
        userId,
      }).select("courseId status amount refundAmount refundedAt");

      return {
        ...order.toObject(),
        payments,
      };
    })
  );

  return ordersWithPayments;
};
export const retryOrderService = async ({ orderId, userId }) => {
  requireRazorpay();
  const order = await Order.findOne({ _id: orderId, userId });

  if (!order) {
    throw new AppError("Order not found",HTTP_STATUS.NOT_FOUND);
  }

  if (order.status === "PAID") {
    throw new AppError("Order is already paid",HTTP_STATUS.BAD_REQUEST);
  }

  if (order.status === "REFUNDED") {
    throw new AppError("Order is already refunded",HTTP_STATUS.BAD_REQUEST);
  }

  const populatedOrder = await Order.findById(order._id).populate({
    path: "courseIds",
    select: "title price thumbnail instructor",
    populate: {
      path: "instructor",
      select: "firstName lastName",
    },
  });

  return {
    orderId: order._id,
    razorpayOrderId: order.razorpayOrderId,
    amount: order.amount,
    currency: "INR",
    enrolledDetails: populatedOrder,
    message: "Order retry successful",
  };
};

export const getPendingPaymentService = async userId => {
  const order = await Order.findOne({ userId, status: "CREATED" });
  if (!order) {
    return;
  }
  const populatedOrder = await Order.findById(order._id).populate({
    path: "courseIds",
    select: "title price thumbnail instructor",
    populate: {
      path: "instructor",
      select: "firstName lastName",
    },
  });
  return {
    orderId: order._id,
    razorpayOrderId: order.razorpayOrderId,
    amount: order.amount,
    currency: "INR",
    enrolledDetails: populatedOrder,
    message: "Pending payment found",
  };
};

// cancel a CREATED order
export const cancelOrderService = async ({ orderId, userId }) => {
  const order = await Order.findOne({ _id: orderId, userId });

  if (!order) throw new AppError("Order not found",HTTP_STATUS.NOT_FOUND);
  if (order.status !== "CREATED")
    throw new AppError("Only pending orders can be cancelled",HTTP_STATUS.BAD_REQUEST);

  order.status = "CANCELLED";
  await order.save();

  return { orderId: order._id, status: "CANCELLED" };
};
