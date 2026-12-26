import asyncHandler from "express-async-handler";
import { videoDeliveryProvider } from "../../config/videoDelivery.js";
import { AppError } from "../../errors/AppError.js";
import { getVideoPlayback } from "../../services/videoPlaybackService.js";
import { getS3Manifest } from "../../utils/s3Hls.js";

export const getSecureStreamUrl = asyncHandler(async (req, res) => {
  const data = await getVideoPlayback(req.user, req.query.videoPath);
  res.set("Cache-Control", "private, no-store").json({
    success: true,
    message: "HLS access granted",
    data,
  });
});

export const getVideoManifest = asyncHandler(async (req, res) => {
  res.set({
    "Cache-Control": "private, no-store",
    "Referrer-Policy": "no-referrer",
  });
  if (videoDeliveryProvider !== "s3") throw new AppError("Video playlist not found", 404);

  const playlist = await getS3Manifest(req.query.ticket);
  res.type("application/vnd.apple.mpegurl").send(playlist);
});
