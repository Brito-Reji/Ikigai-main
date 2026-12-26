import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { generateKeyPairSync } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import test from "node:test";
import { fileURLToPath } from "node:url";
import jwt from "jsonwebtoken";
import request from "supertest";

Object.assign(process.env, {
  VIDEO_DELIVERY_PROVIDER: "s3",
  AWS_REGION: "ap-south-1",
  AWS_ACCESS_KEY: "EXAMPLE_ACCESS_KEY",
  AWS_SECRET_KEY: "example-secret-for-local-tests",
  S3_BUCKET: "ikigai-test-videos",
  JWT_ACCESS_SECRET: "example-test-only-jwt-secret",
  RAZORPAY_KEY_ID: "rzp_test_example",
  RAZORPAY_KEY_SECRET: "example",
  GEMINI_API_KEY: "example",
  NODE_ENV: "test",
});
delete process.env.CF_DOMAIN;
delete process.env.CF_KEY_PAIR_ID;
delete process.env.CF_PRIVATE_KEY_PATH;

const { default: app } = await import("../app.js");
const { cloudfrontConfig } = await import("../config/cloudfront.js");
const { videoManifestPath, videoRequestLogPath } = await import("../config/videoDelivery.js");
const { s3 } = await import("../config/s3Client.js");
const { createS3Playback, rewriteManifest } = await import("../utils/s3Hls.js");
const { User } = await import("../models/User.js");
const { Instructor } = await import("../models/Instructor.js");
const { Admin } = await import("../models/Admin.js");
const { Chapter } = await import("../models/Chapter.js");
const { Course } = await import("../models/Course.js");
const { Enrollment } = await import("../models/Enrollment.js");
const { Lesson } = await import("../models/Lesson.js");

const courseId = "a".repeat(24);
const chapterId = "b".repeat(24);
const directory = `courses/${courseId}/chapters/${chapterId}/1234-demo`;
const key = `${directory}/playlist.m3u8`;
const streamPath = "/api/public/stream-video";
const now = () => Math.floor(Date.now() / 1000);
const auth = (id, role) => `Bearer ${jwt.sign({ id, role }, process.env.JWT_ACCESS_SECRET)}`;

test("S3 app starts and serves HTTP with no CloudFront settings", async () => {
  assert.equal(cloudfrontConfig, null);
  await request(app).get("/").expect(200, { success: true, message: "Server is running" });
});

test("both signing endpoints authorize against the saved lesson, course, and enrollment", async t => {
  let course = { instructor: "owner", published: true };
  let lessons = [{ isFree: false }];
  let status = "active";

  for (const model of [User, Instructor, Admin]) {
    t.mock.method(model, "findById", id => ({ select: async () => ({ _id: id }) }));
  }
  t.mock.method(Course, "findById", id => {
    assert.equal(id, courseId);
    return { select: () => ({ lean: async () => course }) };
  });
  t.mock.method(Chapter, "exists", async filter => {
    assert.deepEqual(filter, { _id: chapterId, course: courseId });
    return true;
  });
  t.mock.method(Lesson, "find", filter => {
    assert.deepEqual(filter, { chapter: chapterId, videoUrl: { $in: [key, `/${key}`] } });
    return { select: () => ({ lean: async () => lessons }) };
  });
  t.mock.method(Enrollment, "exists", async filter => {
    assert.equal(filter.course, courseId);
    return filter.user === "enrolled" && filter.status.$in.includes(status);
  });

  const play = (role, id, route = streamPath, videoPath = `/${key}`) => {
    const response = request(app).get(route).query({ videoPath });
    return role ? response.set("Authorization", auth(id, role)) : response;
  };

  await play().expect(401);
  await play("student", "unenrolled").expect(403);
  const authorized = await play("student", "enrolled").expect(200);
  assert.match(authorized.body.data.url, /\/api\/public\/video-manifest\.m3u8\?ticket=/);
  assert.equal(authorized.headers["cache-control"], "private, no-store");
  status = "completed";
  await play("student", "enrolled").expect(200);
  status = "refunded";
  await play("student", "enrolled").expect(403);
  await play("admin", "moderator").expect(200);
  const instructorPath = "/api/instructor/video-url";
  await play("instructor", "other", instructorPath).expect(403);
  await play("instructor", "owner", instructorPath).expect(200);
  await play("admin", "moderator", streamPath, "../../elsewhere.m3u8").expect(400);

  lessons = [{ isFree: true }];
  await play("student", "unenrolled").expect(200);
  course = { ...course, published: false };
  await play("student", "unenrolled").expect(403);
  await play("instructor", "owner").expect(200);
  lessons = [];
  await play("admin", "moderator").expect(404);
});

test("rewrites nested playlists and signs segments, maps, and keys directly against S3", async t => {
  const master = [
    "#EXTM3U",
    '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",NAME="English, URI=untouched",URI="audio/index"',
    '#EXT-X-STREAM-INF:BANDWIDTH=500000,AUDIO="audio"',
    "video/index.m3u8",
  ].join("\n");
  const rendition = [
    "#EXTM3U",
    '#EXT-X-MAP:URI="init.mp4",BYTERANGE="512@0"',
    '#EXT-X-KEY:METHOD=AES-128,URI="../keys/video.key"',
    "#EXTINF:10,",
    "segment%20001.m4s",
    "#EXT-X-ENDLIST",
  ].join("\n");
  const reads = t.mock.method(s3, "send", async command => {
    const { Bucket, Key } = command.input;
    assert.equal(Bucket, "ikigai-test-videos");
    assert.ok([key, `${directory}/video/index.m3u8`].includes(Key));
    return { Body: Readable.from([Buffer.from(Key === key ? master : rendition)]) };
  });

  const { url } = createS3Playback(key, now() + 3600);
  const playlist = await request(app).get(url)
    .expect("Content-Type", /application\/vnd\.apple\.mpegurl/)
    .expect("Cache-Control", "private, no-store")
    .expect(200);
  assert.match(playlist.text, /NAME="English, URI=untouched",URI="\/api\/public\/video-manifest/);
  const variantUrl = playlist.text.split("\n").at(-1);
  const variant = await request(app).get(variantUrl).expect(200);
  const links = [...variant.text.matchAll(/https:\/\/[^"\s]+/g)].map(match => new URL(match[0]));
  assert.equal(links.length, 3);
  for (const link of links) {
    assert.equal(link.hostname, "ikigai-test-videos.s3.ap-south-1.amazonaws.com");
    assert.ok(link.searchParams.has("X-Amz-Signature"));
    assert.ok(Number(link.searchParams.get("X-Amz-Expires")) > 3500);
  }
  assert.deepEqual(links.map(link => decodeURIComponent(link.pathname)), [
    `/${directory}/video/init.mp4`,
    `/${directory}/keys/video.key`,
    `/${directory}/video/segment 001.m4s`,
  ]);
  assert.equal(reads.mock.callCount(), 2);
});

test("invalid or expired manifest tickets never reach S3", async t => {
  const reads = t.mock.method(s3, "send", async () => assert.fail("Unexpected S3 read"));
  const expired = createS3Playback(key, now() - 1);
  await request(app).get(expired.url).expect(401);
  await request(app).get(videoManifestPath).query({ ticket: "invalid" }).expect(401);
  await request(app).get(videoManifestPath).query({ ticket: jwt.sign({ key }, process.env.JWT_ACCESS_SECRET) }).expect(401);
  assert.equal(videoRequestLogPath({ originalUrl: expired.url }), videoManifestPath);
  assert.equal(reads.mock.callCount(), 0);
});

test("playlist references cannot escape the saved upload directory", async () => {
  for (const reference of [
    "../../another-upload/video.ts",
    "%2e%2e/other/segment.ts",
    "nested%2fsegment.ts",
    "/unrelated/object.ts",
    "//example.com/object.ts",
    "https://example.com/object.ts",
  ]) {
    await assert.rejects(
      rewriteManifest(`#EXTM3U\n${reference}`, key, directory, () => assert.fail("Unexpected signature")),
      { statusCode: 502 },
    );
  }
});

test("default and explicitly configured CloudFront still issue signed HLS URLs", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "ikigai-cloudfront-"));
  try {
    const privateKeyPath = path.join(dir, "private.pem");
    const { privateKey } = generateKeyPairSync("rsa", {
      modulusLength: 2048,
      privateKeyEncoding: { type: "pkcs8", format: "pem" },
    });
    writeFileSync(privateKeyPath, privateKey, { mode: 0o600 });
    const env = {
      ...process.env,
      CF_DOMAIN: "dexample.cloudfront.net",
      CF_KEY_PAIR_ID: "EXAMPLEPUBLICKEY",
      CF_PRIVATE_KEY_PATH: privateKeyPath,
      OPENSSL_CONF: fileURLToPath(new URL("../openssl-legacy.cnf", import.meta.url)),
    };
    for (const provider of [undefined, "cloudfront"]) {
      if (provider) env.VIDEO_DELIVERY_PROVIDER = provider;
      else delete env.VIDEO_DELIVERY_PROVIDER;

      const result = JSON.parse(execFileSync(process.execPath, ["--input-type=module", "-e", `
        import { generateHlsSignedParams } from "./utils/cloudfrontSignedUrl.js";
        console.log(JSON.stringify(generateHlsSignedParams(${JSON.stringify(directory)}, ${JSON.stringify(key)})));
      `], { cwd: new URL("../", import.meta.url), env, encoding: "utf8" }));
      assert.equal(new URL(result.url).hostname, env.CF_DOMAIN);
      assert.equal(result.signingParams["Key-Pair-Id"], env.CF_KEY_PAIR_ID);
      assert.ok(result.signingParams.Policy && result.signingParams.Signature);
    }
  } finally {
    rmSync(dir, { recursive: true });
  }
});
