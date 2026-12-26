import { videoDeliveryProvider } from "./videoDelivery.js";

export const cloudfrontConfig = videoDeliveryProvider === "cloudfront" ? {
    domain: process.env.CF_DOMAIN,
    keyPairId: process.env.CF_KEY_PAIR_ID,
    privateKeyPath: process.env.CF_PRIVATE_KEY_PATH,
} : null;

