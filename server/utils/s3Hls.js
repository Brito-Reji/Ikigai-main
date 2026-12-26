import path from "node:path";
import jwt from "jsonwebtoken";
import { GetObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { s3 } from "../config/s3Client.js";
import { videoManifestPath } from "../config/videoDelivery.js";
import { AppError } from "../errors/AppError.js";

const audience = "ikigai-video-manifest";
const maxManifestBytes = 1024 * 1024;
const playlistTags = /^(#EXT-X-(?:MEDIA|I-FRAME-STREAM-INF|IMAGE-STREAM-INF|RENDITION-REPORT)):/;

const invalidManifest = () => new AppError("Invalid or unsupported video playlist", 502);

function manifestUrl(claims) {
  const ticket = jwt.sign(claims, process.env.JWT_ACCESS_SECRET, {
    algorithm: "HS256",
    audience,
  });
  return `${videoManifestPath}?ticket=${ticket}`;
}

export const createS3Playback = (key, expiresAt) => ({
  url: manifestUrl({ key, directory: path.posix.dirname(key), exp: expiresAt }),
});

function resolveReference(reference, playlistKey, directory) {
  // Resolve relative paths inside the video upload, including sibling rendition folders.
  if (/%(?:2f|5c)/i.test(reference)) throw invalidManifest();
  let decoded;
  try {
    decoded = decodeURIComponent(reference);
  } catch {
    throw invalidManifest();
  }
  if (!/^[a-zA-Z0-9._~ /-]+$/.test(decoded) || decoded.startsWith("//")) {
    throw invalidManifest();
  }
  const key = path.posix.resolve("/", path.posix.dirname(playlistKey), decoded).slice(1);
  if (!key.startsWith(`${directory}/`) || decoded.endsWith("/")) throw invalidManifest();
  return key;
}

export async function rewriteManifest(source, playlistKey, directory, getUrl) {
  if (source.split(/\r?\n/, 1)[0] !== "#EXTM3U") throw invalidManifest();

  const urls = new Map();
  async function rewrite(reference, playlist = false) {
    const key = resolveReference(reference, playlistKey, directory);
    const isPlaylist = playlist || /\.m3u8?$/i.test(key);
    const cacheKey = `${isPlaylist}:${key}`;
    if (!urls.has(cacheKey)) urls.set(cacheKey, await getUrl(key, isPlaylist));
    return urls.get(cacheKey);
  }

  const output = [];
  let nextIsPlaylist = false;
  for (const line of source.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) {
      output.push(line);
    } else if (!trimmed.startsWith("#")) {
      output.push(await rewrite(trimmed, nextIsPlaylist));
      nextIsPlaylist = false;
    } else {
      if (trimmed.startsWith("#EXT-X-CONTENT-STEERING:")) throw invalidManifest();
      if (trimmed.startsWith("#EXT-X-STREAM-INF:")) nextIsPlaylist = true;
      // Match whole attributes so a quoted value containing ",URI=" stays intact.
      const attributes = /(?:^|[,:])([A-Z0-9-]+)=("[^"]*"|[^,]*)/g;
      let rewritten = "";
      let offset = 0;
      for (const match of trimmed.matchAll(attributes)) {
        if (match[1] !== "URI") continue;
        if (!/^"[^"]+"$/.test(match[2])) throw invalidManifest();
        const start = match.index + match[0].length - match[2].length;
        rewritten += trimmed.slice(offset, start);
        rewritten += `"${await rewrite(match[2].slice(1, -1), playlistTags.test(trimmed))}"`;
        offset = start + match[2].length;
      }
      output.push(rewritten + trimmed.slice(offset));
    }
  }
  return output.join("\n");
}

export async function getS3Manifest(ticket) {
  let claims;
  try {
    claims = jwt.verify(ticket, process.env.JWT_ACCESS_SECRET, {
      algorithms: ["HS256"],
      audience,
    });
  } catch {
    throw new AppError("Video playback link is invalid or expired", 401);
  }

  const { key, directory, exp } = claims;
  const Bucket = process.env.S3_BUCKET;
  let source;
  try {
    const { Body } = await s3.send(new GetObjectCommand({ Bucket, Key: key }));
    const chunks = [];
    let bytes = 0;
    for await (const chunk of Body) {
      bytes += chunk.length;
      if (bytes > maxManifestBytes) throw invalidManifest();
      chunks.push(chunk);
    }
    source = Buffer.concat(chunks).toString("utf8");
  } catch (error) {
    if (error instanceof AppError) throw error;
    if (error.name === "NoSuchKey" || error.$metadata?.httpStatusCode === 404) {
      throw new AppError("Video playlist not found", 404);
    }
    throw new AppError("Video storage is unavailable", 502);
  }

  return rewriteManifest(source, key, directory, (target, playlist) => {
    const signingDate = new Date();
    const expiresIn = exp - Math.floor(signingDate.getTime() / 1000);
    if (expiresIn <= 0) throw new AppError("Video playback link expired", 401);
    if (playlist) return manifestUrl({ key: target, directory, exp });
    return getSignedUrl(s3, new GetObjectCommand({ Bucket, Key: target }), {
      expiresIn,
      signingDate,
    });
  });
}
