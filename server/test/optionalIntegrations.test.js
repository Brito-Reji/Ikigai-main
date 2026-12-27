import assert from "node:assert/strict";
import { IncomingMessage, ServerResponse } from "node:http";
import { Socket } from "node:net";
import test from "node:test";
import jwt from "jsonwebtoken";

Object.assign(process.env, {
  VIDEO_DELIVERY_PROVIDER: "s3",
  AWS_REGION: "ap-south-1",
  S3_BUCKET: "ikigai-test-videos",
  JWT_ACCESS_SECRET: "optional-integrations-test-secret",
  RAZORPAY_KEY_ID: "   ",
  RAZORPAY_KEY_SECRET: "",
  GEMINI_API_KEY: "",
  NODE_ENV: "test",
});
const { default: app } = await import("../app.js");
const { initChatSocket } = await import("../socket/chatSocket.js");
const { Course } = await import("../models/Course.js");
const { CourseRoom } = await import("../models/CourseRoom.js");
const { Message } = await import("../models/Message.js");
const { Order } = await import("../models/Order.js");
const { Payment } = await import("../models/Payment.js");
const { User } = await import("../models/User.js");
const { updatePaymentStatusService } = await import("../services/student/paymentService.js");

const studentId = "a".repeat(24);
const token = jwt.sign({ id: studentId, role: "student" }, process.env.JWT_ACCESS_SECRET);

// Exercise the Express middleware and routes without binding a TCP listener.
const status = (url, body, accessToken) => new Promise(resolve => {
  const req = new IncomingMessage(new Socket());
  req.url = url;
  req.method = body ? "POST" : "GET";
  if (accessToken) req.headers.authorization = `Bearer ${accessToken}`;
  if (body) {
    const json = JSON.stringify(body);
    req.headers["content-type"] = "application/json";
    req.headers["content-length"] = String(Buffer.byteLength(json));
    req.push(json);
  }
  req.push(null);

  const res = new ServerResponse(req);
  res.end = () => resolve(res.statusCode);
  app(req, res);
});

test("core HTTP works and disabled checkout cannot reach payment or enrollment writes", async t => {
  t.mock.method(User, "findById", () => ({
    select: async () => ({ _id: studentId }),
  }));
  const findCourses = t.mock.method(Course, "find");
  const findOrder = t.mock.method(Order, "findOne");
  const paymentStatus = (path, body, accessToken) =>
    status(`/api/payments/${path}`, body, accessToken);
  const order = { courseIds: ["b".repeat(24)], useWallet: true, couponCode: "FULL" };
  const verification = {
    razorpay_order_id: "order_test",
    razorpay_payment_id: "pay_test",
    razorpay_signature: "test",
  };

  assert.equal(await status("/"), 200);
  assert.equal(await paymentStatus("create-order", order), 401);
  assert.equal(await paymentStatus("create-order", order, token), 503);
  assert.equal(await paymentStatus("verify-payment", verification, token), 503);
  assert.equal(await paymentStatus("retry-order", { orderId: "order_test" }, token), 503);
  await assert.rejects(updatePaymentStatusService(verification), { statusCode: 503 });
  assert.equal(findCourses.mock.callCount(), 0);
  assert.equal(findOrder.mock.callCount(), 0);
});

test("full and partial Razorpay refunds return 503 before changing payment state", async t => {
  const courseId = "b".repeat(24);
  const body = { razorpayOrderId: "order_test", refundMethod: "bank" };
  const saveOrder = t.mock.fn();
  const savePayment = t.mock.fn();
  const updatePayments = t.mock.method(Payment, "updateMany");
  const payment = { courseId, amount: 1000, status: "PAID", save: savePayment };

  t.mock.method(User, "findById", () => ({
    select: async () => ({ _id: studentId }),
  }));
  t.mock.method(Order, "findOne", async () => ({
    amount: 1000, status: "PAID", paymentMethod: "razorpay", save: saveOrder,
  }));
  t.mock.method(Payment, "find", async () => [payment]);
  t.mock.method(Payment, "findOne", async () => payment);

  assert.equal(await status("/api/student/refund/full", body, token), 503);
  assert.equal(await status("/api/student/refund/partial", { ...body, courseId }, token), 503);
  assert.equal(saveOrder.mock.callCount(), 0);
  assert.equal(savePayment.mock.callCount(), 0);
  assert.equal(updatePayments.mock.callCount(), 0);
});

test("course chat posts regular messages and reports disabled Gemini only to the requester", async t => {
  const roomId = "room";
  const socket = {
    handshake: { auth: { token } },
    emit: t.mock.fn(),
    on: t.mock.fn(),
    join: t.mock.fn(),
  };
  const broadcast = t.mock.fn();
  const io = {
    use: t.mock.fn(),
    on: t.mock.fn(),
    emit: t.mock.fn(),
    to: () => ({ emit: broadcast }),
  };
  t.mock.method(User, "findById", () => ({
    select: async () => ({ username: "Student" }),
  }));
  const createMessage = t.mock.method(Message, "create", async message => message);
  t.mock.method(CourseRoom, "findByIdAndUpdate", async () => {});
  const getCourseContext = t.mock.method(CourseRoom, "findById");

  initChatSocket(io);
  const authenticate = io.use.mock.calls[0].arguments[0];
  await authenticate(socket, error => assert.ifError(error));
  const connect = io.on.mock.calls[0].arguments[1];
  connect(socket);
  const [, sendRoomMessage] = socket.on.mock.calls
    .find(call => call.arguments[0] === "room:message").arguments;

  await sendRoomMessage({ roomId, content: "Hello" });
  assert.equal(socket.emit.mock.callCount(), 0);
  await sendRoomMessage({ roomId, content: "@AI test" });
  assert.equal(createMessage.mock.callCount(), 2);
  assert.equal(broadcast.mock.callCount(), 2);
  assert.equal(getCourseContext.mock.callCount(), 0);
  assert.deepEqual(socket.emit.mock.calls[0].arguments, ["room:ai-unavailable", {
    status: 503,
    message: "The AI assistant is currently unavailable",
  }]);
});

test("a partial Razorpay configuration stays disabled and complete credentials enable both SDKs", async () => {
  process.env.RAZORPAY_KEY_ID = "rzp_test_example";
  delete process.env.RAZORPAY_KEY_SECRET;
  const { requireRazorpay: requirePartial } = await import("../config/razorpayConfig.js?partial");
  assert.throws(requirePartial, { statusCode: 503 });

  process.env.RAZORPAY_KEY_SECRET = "example";
  process.env.GEMINI_API_KEY = "example";
  const { requireRazorpay } = await import("../config/razorpayConfig.js?configured");
  const { isGeminiAvailable } = await import("../socket/Gemini.js?configured");
  assert.equal(typeof requireRazorpay().orders.create, "function");
  assert.equal(isGeminiAvailable, true);
});
