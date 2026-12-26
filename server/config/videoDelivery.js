export const videoDeliveryProvider = process.env.VIDEO_DELIVERY_PROVIDER ?? "cloudfront";
export const videoUrlLifetime = 3600;
export const videoManifestPath = "/api/public/video-manifest.m3u8";

export function videoRequestLogPath(req) {
  const path = req.originalUrl.split("?", 1)[0];
  return path.toLowerCase().replace(/\/$/, "") === videoManifestPath ? path : req.originalUrl;
}

if (!["s3", "cloudfront"].includes(videoDeliveryProvider)) {
  throw new Error("VIDEO_DELIVERY_PROVIDER must be s3 or cloudfront.");
}
