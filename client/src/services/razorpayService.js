import api from "@/api/axiosConfig";
import toast from "react-hot-toast";

const key = import.meta.env.VITE_RAZORPAY_KEY_ID?.trim();
let checkoutScript;

const loadRazorpay = async () => {
  if (!key) throw new Error("Checkout is currently unavailable");
  if (typeof window.Razorpay === "function") return window.Razorpay;

  checkoutScript ??= new Promise((resolve, reject) => {
    const script = document.createElement("script");
    const fail = () => {
      script.remove();
      reject(new Error("Could not load checkout. Please try again."));
    };
    script.src = "https://checkout.razorpay.com/v1/checkout.js";
    script.onload = () => {
      if (typeof window.Razorpay === "function") resolve(window.Razorpay);
      else fail();
    };
    script.onerror = fail;
    document.head.appendChild(script);
  }).catch(error => {
    checkoutScript = undefined;
    throw error;
  });

  return checkoutScript;
};

export const startRazorpayPayment = async (
  courseIds,
  navigate,
  verifyPaymentMutation,
  couponCode = null,
  useWallet = false
) => {
  const response = await api.post("/payments/create-order", {
    courseIds,
    couponCode,
    useWallet,
  });

  if (!response.data.success) {
    throw new Error("Order creation failed");
  }

  const order = response.data.data;

  // if paid in full with wallet - no razorpay needed

  if (order.paidInFull) {
    navigate("/payment/success", {
      replace: true,
      state: {
        paymentId: order.razorpayOrderId,
        enrolledDetails: order.enrolledDetails,
        walletPayment: true,
      },
    });
    return response;
  }

  const Razorpay = await loadRazorpay();
  const options = {
    key,
    amount: order.amount,
    currency: "INR",
    order_id: order.razorpayOrderId,

    handler: async function (response) {
      let paymentId;
      let enrolledDetails;

      try {
        const verifyResult = await verifyPaymentMutation.mutateAsync(response);

        paymentId = verifyResult.data.paymentId;
        enrolledDetails = verifyResult.data.enrolledDetails;

        navigate("/payment/success", {
          replace: true,
          state: { paymentId, enrolledDetails },
        });
      } catch (err) {
        console.error("Payment verification error:", err);
        if (err.response?.status === 503) {
          toast.error("Payment verification is currently unavailable. Check your purchase history before retrying.");
          return;
        }

        navigate("/payment/failed", {
          replace: true,
          state: { paymentId, enrolledDetails, orderId: order.orderId },
        });
      }
    },
    modal: {
      ondismiss: function () {
        console.log("Payment window closed by user");
      },
    },
  };

  const rzp = new Razorpay(options);

  rzp.on("payment.failed", function (response) {
    console.error("Payment failed:", response.error);
    navigate("/payment/failed", {
      replace: true,
      state: {
        error: response.error,
        enrolledDetails: order.enrolledDetails,
        orderId: order.orderId,
      },
    });
  });

  rzp.open();
  return response;
};

export const retryPayment = async (
  orderId,
  navigate,
  verifyPaymentMutation
) => {
  const response = await api.post("/payments/retry-order", {
    orderId,
  });

  if (!response.data.success) {
    throw new Error("Order retry failed");
  }

  const order = response.data.data;

  const Razorpay = await loadRazorpay();
  const options = {
    key,
    amount: order.amount,
    currency: "INR",
    order_id: order.razorpayOrderId,
    retry: {
      enabled: true,
    },

    handler: async function (response) {
      let paymentId;
      let enrolledDetails;

      try {
        const verifyResult = await verifyPaymentMutation.mutateAsync(response);

        paymentId = verifyResult.data.paymentId;
        enrolledDetails = verifyResult.data.enrolledDetails;

        navigate("/payment/success", {
          replace: true,
          state: { paymentId, enrolledDetails },
        });
      } catch (err) {
        console.error("Payment verification error:", err);
        if (err.response?.status === 503) {
          toast.error("Payment verification is currently unavailable. Check your purchase history before retrying.");
          return;
        }

        navigate("/payment/failed", {
          replace: true,
          state: { paymentId, enrolledDetails, orderId: order.orderId },
        });
      }
    },
    modal: {
      ondismiss: function () {
        console.log("Payment window closed by user");
      },
    },
  };

  const rzp = new Razorpay(options);

  rzp.on("payment.failed", function (response) {
    console.error("Payment failed:", response.error);
    navigate("/payment/failed", {
      replace: true,
      state: {
        error: response.error,
        enrolledDetails: order.enrolledDetails,
        orderId: order.orderId,
      },
    });
  });

  rzp.open();
  return response;
};
