import { Chapter } from "../models/Chapter.js";
import { Course } from "../models/Course.js";
import { Enrollment } from "../models/Enrollment.js";
import { Lesson } from "../models/Lesson.js";
import { AppError } from "../errors/AppError.js";
import { videoDeliveryProvider, videoUrlLifetime } from "../config/videoDelivery.js";
import { generateHlsSignedParams } from "../utils/cloudfrontSignedUrl.js";
import { createS3Playback } from "../utils/s3Hls.js";

const uploadPath = /^\/?(courses\/([a-f0-9]{24})\/chapters\/([a-f0-9]{24})\/[a-z0-9-]+\/[a-z0-9_.-]+\.m3u8)$/i;

export async function getVideoPlayback(user, videoPath) {
  if (!user?._id) throw new AppError("Authorization required", 401);

  const match = typeof videoPath === "string" && uploadPath.exec(videoPath);
  if (!match || match[0] !== videoPath) throw new AppError("Invalid lesson video path", 400);
  const [, key, courseId, chapterId] = match;
  const [course, chapter, lessons] = await Promise.all([
    Course.findById(courseId).select("instructor published blocked deleted").lean(),
    Chapter.exists({ _id: chapterId, course: courseId }),
    Lesson.find({ chapter: chapterId, videoUrl: { $in: [key, `/${key}`] } })
      .select("isFree").lean(),
  ]);

  if (!course || course.deleted || !chapter || !lessons.length) {
    throw new AppError("Lesson video not found", 404);
  }

  const managesCourse = user.role === "admin"
    || (user.role === "instructor" && String(course.instructor) === String(user._id));
  if (!managesCourse) {
    const student = user.role === "student" && !course.blocked;
    const preview = course.published && lessons.every(lesson => lesson.isFree);
    const enrolled = student && !preview && await Enrollment.exists({
      user: user._id,
      course: courseId,
      status: { $in: ["active", "completed"] },
    });
    if (!student || (!preview && !enrolled)) {
      throw new AppError("You do not have access to this lesson video", 403);
    }
  }

  const expiresAt = Math.floor(Date.now() / 1000) + videoUrlLifetime;
  const playback = videoDeliveryProvider === "s3"
    ? createS3Playback(key, expiresAt)
    : generateHlsSignedParams(key.slice(0, key.lastIndexOf("/")), key, videoUrlLifetime);
  return { ...playback, expiresAt };
}
