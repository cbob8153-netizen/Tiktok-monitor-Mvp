const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const http = require("node:http");

const ROOT = __dirname;
const PUBLIC_DIR = path.join(ROOT, "public");
const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(ROOT, "data"));
const UPLOAD_DIR = path.join(DATA_DIR, "uploads");
const STORIES_FILE = path.join(DATA_DIR, "stories.json");
const TIKTOK_TOKEN_FILE = path.join(DATA_DIR, "tiktok-token.json");
const PORT = Number(process.env.PORT) || 3000;
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || "";
const MAX_UPLOAD_BYTES = 250 * 1024 * 1024;
const sessions = new Map();
const tiktokStates = new Map();

const MIME_TYPES = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".ico": "image/x-icon",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".mp3": "audio/mpeg",
  ".m4a": "audio/mp4",
  ".ogg": "audio/ogg",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".wav": "audio/wav",
  ".webm": "video/webm",
  ".mp4": "video/mp4",
  ".mov": "video/quicktime",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp"
};

function sendJson(res, status, value, headers = {}) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", ...headers });
  res.end(JSON.stringify(value));
}

function readStories() {
  try {
    const stories = JSON.parse(fs.readFileSync(STORIES_FILE, "utf8"));
    return Array.isArray(stories) ? stories : [];
  } catch (error) {
    console.error("Could not read stories:", error);
    throw new Error("Story storage is unavailable.");
  }
}

function saveStories(stories) {
  const temporary = `${STORIES_FILE}.tmp`;
  fs.writeFileSync(temporary, `${JSON.stringify(stories, null, 2)}\n`);
  fs.renameSync(temporary, STORIES_FILE);
}

function safeSlug(value) {
  return value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 70) || "news-story";
}

function readJson(req, limit = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let data = "";
    req.setEncoding("utf8");
    req.on("data", (chunk) => {
      data += chunk;
      if (Buffer.byteLength(data) > limit) {
        reject(Object.assign(new Error("Request is too large."), { status: 413 }));
        req.destroy();
      }
    });
    req.on("end", () => {
      try {
        resolve(JSON.parse(data || "{}"));
      } catch {
        reject(Object.assign(new Error("Send valid JSON."), { status: 400 }));
      }
    });
    req.on("error", reject);
  });
}

function isAdmin(req) {
  const token = (req.headers.cookie || "")
    .split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith("newsroom_session="))
    ?.slice("newsroom_session=".length);
  const expiresAt = token && sessions.get(token);
  if (!expiresAt || expiresAt < Date.now()) {
    if (token) sessions.delete(token);
    return false;
  }
  return true;
}

function requireAdmin(req, res) {
  if (isAdmin(req)) return true;
  sendJson(res, 401, { error: "Please sign in to manage stories." });
  return false;
}

function cleanStory(input, previous, stories) {
  const title = String(input.title || "").trim().slice(0, 180);
  const article = String(input.article || "").trim().slice(0, 100000);
  if (!title || !article) {
    throw Object.assign(new Error("A headline and article are required."), { status: 400 });
  }
  const id = previous?.id || crypto.randomUUID();
  const slugBase = safeSlug(input.slug || title);
  let slug = slugBase;
  let suffix = 2;
  while (stories.some((item) => item.id !== id && item.slug === slug)) slug = `${slugBase}-${suffix++}`;
  const published = Boolean(input.published);
  return {
    id,
    slug,
    title,
    summary: String(input.summary || "").trim().slice(0, 400),
    category: String(input.category || "Local news").trim().slice(0, 50),
    author: String(input.author || "").trim().slice(0, 80),
    script: String(input.script || "").trim().slice(0, 100000),
    article,
    presenter: input.presenter === "duo" ? "duo" : "solo",
    heroImage: String(input.heroImage || "").slice(0, 300),
    video: String(input.video || "").slice(0, 300),
    audio: String(input.audio || "").slice(0, 300),
    published,
    createdAt: previous?.createdAt || new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    publishedAt: published ? (previous?.publishedAt || new Date().toISOString()) : null
  };
}

function serveFile(res, filePath) {
  const extension = path.extname(filePath).toLowerCase();
  res.writeHead(200, {
    "Content-Type": MIME_TYPES[extension] || "application/octet-stream",
    "X-Content-Type-Options": "nosniff",
    "Cache-Control": extension === ".html" ? "no-cache" : "public, max-age=3600"
  });
  fs.createReadStream(filePath).pipe(res);
}

function serveApp(res) {
  serveFile(res, path.join(PUBLIC_DIR, "index.html"));
}

function tiktokConfiguration() {
  const { TIKTOK_CLIENT_KEY, TIKTOK_CLIENT_SECRET, TIKTOK_REDIRECT_URI } = process.env;
  if (!TIKTOK_CLIENT_KEY || !TIKTOK_CLIENT_SECRET || !TIKTOK_REDIRECT_URI) {
    throw Object.assign(new Error("TikTok connection is not configured. Add the TikTok app credentials and callback URL in the hosting settings."), { status: 503 });
  }
  return { clientKey: TIKTOK_CLIENT_KEY, clientSecret: TIKTOK_CLIENT_SECRET, redirectUri: TIKTOK_REDIRECT_URI };
}

function readTikTokToken() {
  try {
    return JSON.parse(fs.readFileSync(TIKTOK_TOKEN_FILE, "utf8"));
  } catch (error) {
    if (error.code === "ENOENT") return null;
    console.error("Could not read TikTok credentials:", error.message);
    throw Object.assign(new Error("TikTok connection storage is unavailable."), { status: 500 });
  }
}

function saveTikTokToken(token) {
  const temporary = `${TIKTOK_TOKEN_FILE}.tmp`;
  fs.writeFileSync(temporary, `${JSON.stringify(token)}\n`, { mode: 0o600 });
  fs.renameSync(temporary, TIKTOK_TOKEN_FILE);
  fs.chmodSync(TIKTOK_TOKEN_FILE, 0o600);
}

async function tiktokJson(url, options = {}) {
  const response = await fetch(url, options);
  let data;
  try {
    data = await response.json();
  } catch {
    throw Object.assign(new Error("TikTok returned an unreadable response. Please try again."), { status: 502 });
  }
  if (!response.ok || (data.error && data.error.code !== "ok")) {
    const message = data.error?.message || data.message || "TikTok could not complete the request.";
    throw Object.assign(new Error(message), { status: 502 });
  }
  return data.data || data;
}

async function exchangeTikTokToken(parameters) {
  const config = tiktokConfiguration();
  const body = new URLSearchParams({
    client_key: config.clientKey,
    client_secret: config.clientSecret,
    ...parameters
  });
  const result = await tiktokJson("https://open.tiktokapis.com/v2/oauth/token/", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body
  });
  return {
    accessToken: result.access_token,
    refreshToken: result.refresh_token,
    openId: result.open_id,
    scope: result.scope,
    accessExpiresAt: Date.now() + Number(result.expires_in || 0) * 1000,
    refreshExpiresAt: Date.now() + Number(result.refresh_expires_in || 0) * 1000
  };
}

async function getTikTokAccessToken() {
  let token = readTikTokToken();
  if (!token?.accessToken) throw Object.assign(new Error("Connect your TikTok account first."), { status: 409 });
  if (token.accessExpiresAt > Date.now() + 60_000) return token.accessToken;
  if (!token.refreshToken || token.refreshExpiresAt <= Date.now()) {
    fs.rmSync(TIKTOK_TOKEN_FILE, { force: true });
    throw Object.assign(new Error("Your TikTok connection expired. Please connect your account again."), { status: 409 });
  }
  const config = tiktokConfiguration();
  const refreshed = await tiktokJson("https://open.tiktokapis.com/v2/oauth/token/", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_key: config.clientKey,
      client_secret: config.clientSecret,
      grant_type: "refresh_token",
      refresh_token: token.refreshToken
    })
  });
  token = {
    accessToken: refreshed.access_token,
    refreshToken: refreshed.refresh_token,
    openId: refreshed.open_id || token.openId,
    scope: refreshed.scope || token.scope,
    accessExpiresAt: Date.now() + Number(refreshed.expires_in || 0) * 1000,
    refreshExpiresAt: Date.now() + Number(refreshed.refresh_expires_in || 0) * 1000
  };
  saveTikTokToken(token);
  return token.accessToken;
}

async function tiktokApi(pathname, accessToken, body) {
  return tiktokJson(`https://open.tiktokapis.com${pathname}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json; charset=UTF-8" },
    body: JSON.stringify(body)
  });
}

async function publishTikTokVideo(story, input) {
  const accessToken = await getTikTokAccessToken();
  const creatorInfo = await tiktokApi("/v2/post/publish/creator_info/query/", accessToken, {});
  const privacyLevel = String(input.privacyLevel || "");
  const privacyOptions = creatorInfo.privacy_level_options || [];
  if (!privacyOptions.includes(privacyLevel)) {
    throw Object.assign(new Error("Choose a privacy setting allowed for your TikTok account."), { status: 400 });
  }
  const mediaPath = path.basename(story.video);
  const mediaFile = path.join(UPLOAD_DIR, mediaPath);
  if (!story.video.startsWith("/uploads/") || !fs.existsSync(mediaFile)) {
    throw Object.assign(new Error("Upload a video to this story before publishing it to TikTok."), { status: 400 });
  }
  const { size } = fs.statSync(mediaFile);
  const maximumDuration = Number(creatorInfo.max_video_post_duration_sec || 0);
  if (!size) throw Object.assign(new Error("The selected video file is empty."), { status: 400 });
  const title = String(input.title || story.title).trim().slice(0, 2200);
  const initResult = await tiktokApi("/v2/post/publish/video/init/", accessToken, {
    post_info: {
      title,
      privacy_level: privacyLevel,
      disable_duet: Boolean(input.disableDuet),
      disable_comment: Boolean(input.disableComment),
      disable_stitch: Boolean(input.disableStitch),
      video_cover_timestamp_ms: 0
    },
    source_info: {
      source: "FILE_UPLOAD",
      video_size: size,
      chunk_size: size < 5 * 1024 * 1024 ? size : Math.min(size, 32 * 1024 * 1024),
      total_chunk_count: Math.ceil(size / (size < 5 * 1024 * 1024 ? size : Math.min(size, 32 * 1024 * 1024)))
    }
  });
  const { upload_url: uploadUrl, publish_id: publishId } = initResult;
  if (!uploadUrl || !publishId) throw Object.assign(new Error("TikTok did not provide an upload session."), { status: 502 });
  const chunkSize = size < 5 * 1024 * 1024 ? size : Math.min(size, 32 * 1024 * 1024);
  const file = fs.openSync(mediaFile, "r");
  try {
    for (let start = 0; start < size; start += chunkSize) {
      const length = Math.min(chunkSize, size - start);
      const buffer = Buffer.alloc(length);
      fs.readSync(file, buffer, 0, length, start);
      const response = await fetch(uploadUrl, {
        method: "PUT",
        headers: {
          "Content-Type": MIME_TYPES[path.extname(mediaFile).toLowerCase()] || "video/mp4",
          "Content-Length": String(length),
          "Content-Range": `bytes ${start}-${start + length - 1}/${size}`
        },
        body: buffer,
        signal: AbortSignal.timeout(120_000)
      });
      if (!response.ok) {
        throw Object.assign(new Error("TikTok could not receive the video. Check the file format and try again."), { status: 502 });
      }
    }
  } finally {
    fs.closeSync(file);
  }
  return { publishId, maximumDuration };
}

async function handle(req, res) {
  const url = new URL(req.url, `http://${req.headers.host || "localhost"}`);
  const pathname = decodeURIComponent(url.pathname);

  if (req.method === "GET" && pathname.startsWith("/uploads/")) {
    const name = path.basename(pathname.slice("/uploads/".length));
    const file = path.join(UPLOAD_DIR, name);
    if (!name || !fs.existsSync(file)) return sendJson(res, 404, { error: "Media not found." });
    return serveFile(res, file);
  }

  if (req.method === "POST" && pathname === "/api/login") {
    const body = await readJson(req);
    const provided = Buffer.from(String(body.password || ""));
    const expected = Buffer.from(ADMIN_PASSWORD);
    const matches = provided.length === expected.length && crypto.timingSafeEqual(provided, expected);
    if (!matches) return sendJson(res, 401, { error: "That password did not match." });
    const token = crypto.randomBytes(32).toString("base64url");
    sessions.set(token, Date.now() + 7 * 24 * 60 * 60 * 1000);
    const secure = req.headers["x-forwarded-proto"] === "https" ? "; Secure" : "";
    return sendJson(res, 200, { ok: true }, {
      "Set-Cookie": `newsroom_session=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=604800${secure}`
    });
  }

  if (req.method === "POST" && pathname === "/api/logout") {
    const token = (req.headers.cookie || "")
      .split(";")
      .map((part) => part.trim())
      .find((part) => part.startsWith("newsroom_session="))
      ?.slice("newsroom_session=".length);
    if (token) sessions.delete(token);
    return sendJson(res, 200, { ok: true }, {
      "Set-Cookie": "newsroom_session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0"
    });
  }

  if (req.method === "GET" && pathname === "/api/stories") {
    const stories = readStories()
      .filter((story) => story.published)
      .sort((a, b) => b.publishedAt.localeCompare(a.publishedAt));
    return sendJson(res, 200, stories);
  }

  if (pathname.startsWith("/api/admin/") && !requireAdmin(req, res)) return;

  if (req.method === "GET" && pathname === "/api/admin/stories") {
    return sendJson(res, 200, readStories().sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)));
  }

  if (req.method === "GET" && pathname === "/api/admin/storage") {
    let appBytes = 0;
    function measureDirectory(directory) {
      for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
        const entryPath = path.join(directory, entry.name);
        if (entry.isDirectory()) measureDirectory(entryPath);
        else if (entry.isFile()) appBytes += fs.statSync(entryPath).size;
      }
    }
    measureDirectory(DATA_DIR);
    const disk = fs.statfsSync(DATA_DIR);
    const totalBytes = disk.bsize * disk.blocks;
    const availableBytes = disk.bsize * disk.bavail;
    return sendJson(res, 200, { appBytes, totalBytes, availableBytes });
  }

  if (req.method === "GET" && pathname === "/api/admin/tiktok/status") {
    return sendJson(res, 200, {
      configured: Boolean(process.env.TIKTOK_CLIENT_KEY && process.env.TIKTOK_CLIENT_SECRET && process.env.TIKTOK_REDIRECT_URI),
      connected: Boolean(readTikTokToken()?.accessToken)
    });
  }

  if (req.method === "GET" && pathname === "/api/admin/tiktok/creator-info") {
    const accessToken = await getTikTokAccessToken();
    const creatorInfo = await tiktokApi("/v2/post/publish/creator_info/query/", accessToken, {});
    return sendJson(res, 200, {
      privacyOptions: creatorInfo.privacy_level_options || [],
      maxVideoDurationSeconds: creatorInfo.max_video_post_duration_sec || null
    });
  }

  if (req.method === "POST" && pathname === "/api/admin/tiktok/connect") {
    const config = tiktokConfiguration();
    const state = crypto.randomBytes(32).toString("base64url");
    tiktokStates.set(state, Date.now() + 10 * 60 * 1000);
    const authorize = new URL("https://www.tiktok.com/v2/auth/authorize/");
    authorize.search = new URLSearchParams({
      client_key: config.clientKey,
      scope: "video.publish",
      response_type: "code",
      redirect_uri: config.redirectUri,
      state
    }).toString();
    return sendJson(res, 200, { url: authorize.toString() });
  }

  if (req.method === "GET" && pathname === "/api/tiktok/callback") {
    const { code, state, error, error_description: errorDescription } = Object.fromEntries(url.searchParams);
    const expiresAt = tiktokStates.get(state);
    tiktokStates.delete(state);
    if (error) return sendJson(res, 400, { error: errorDescription || "TikTok authorization was cancelled." });
    if (!state || !expiresAt || expiresAt < Date.now() || !code) {
      return sendJson(res, 400, { error: "TikTok authorization expired. Start the connection again." });
    }
    const token = await exchangeTikTokToken({ code, grant_type: "authorization_code", redirect_uri: tiktokConfiguration().redirectUri });
    saveTikTokToken(token);
    res.writeHead(302, { Location: "/edit?tiktok=connected", "Cache-Control": "no-store" });
    return res.end();
  }

  if (req.method === "POST" && pathname === "/api/admin/tiktok/disconnect") {
    fs.rmSync(TIKTOK_TOKEN_FILE, { force: true });
    return sendJson(res, 200, { ok: true });
  }

  if (req.method === "POST" && pathname === "/api/admin/tiktok/publish") {
    const input = await readJson(req);
    const story = readStories().find((item) => item.id === input.storyId);
    if (!story) return sendJson(res, 404, { error: "Save this story before sending it to TikTok." });
    const result = await publishTikTokVideo(story, input);
    return sendJson(res, 200, result);
  }

  if (req.method === "POST" && pathname === "/api/admin/upload") {
    const requestedType = String(req.headers["x-media-type"] || "");
    const extensions = { image: [".jpg", ".jpeg", ".png", ".webp"], video: [".mp4", ".mov", ".webm"], audio: [".mp3", ".m4a", ".wav", ".ogg"] };
    const extension = path.extname(String(req.headers["x-file-name"] || "")).toLowerCase();
    if (!extensions[requestedType]?.includes(extension)) {
      return sendJson(res, 400, { error: "Choose an image, video, or audio file in a supported format." });
    }
    const id = crypto.randomUUID();
    const destination = path.join(UPLOAD_DIR, `${id}${extension}`);
    const output = fs.createWriteStream(destination, { flags: "wx" });
    let size = 0;
    await new Promise((resolve, reject) => {
      req.on("data", (chunk) => {
        size += chunk.length;
        if (size > MAX_UPLOAD_BYTES) {
          req.destroy(Object.assign(new Error("Files must be 250 MB or smaller."), { status: 413 }));
        }
      });
      req.on("error", reject);
      output.on("error", reject);
      output.on("finish", resolve);
      req.pipe(output);
    }).catch((error) => {
      output.destroy();
      if (fs.existsSync(destination)) fs.unlinkSync(destination);
      throw error;
    });
    return sendJson(res, 201, { url: `/uploads/${id}${extension}` });
  }

  if (req.method === "POST" && pathname === "/api/admin/stories") {
    const input = await readJson(req);
    const stories = readStories();
    const previous = stories.find((story) => story.id === input.id);
    const story = cleanStory(input, previous, stories);
    const index = stories.findIndex((item) => item.id === story.id);
    if (index >= 0) stories[index] = story;
    else stories.unshift(story);
    saveStories(stories);
    return sendJson(res, 201, story);
  }

  if (req.method === "DELETE" && pathname.startsWith("/api/admin/stories/")) {
    const id = pathname.slice("/api/admin/stories/".length);
    const stories = readStories();
    const story = stories.find((item) => item.id === id);
    if (!story) return sendJson(res, 404, { error: "Story not found." });
    saveStories(stories.filter((item) => item.id !== id));
    return sendJson(res, 200, { ok: true });
  }

  if (req.method === "GET" && pathname.startsWith("/api/story/")) {
    const slug = pathname.slice("/api/story/".length);
    const story = readStories().find((item) => item.slug === slug && item.published);
    if (!story) return sendJson(res, 404, { error: "Story not found." });
    return sendJson(res, 200, story);
  }

  if (req.method === "GET" && (pathname === "/" || pathname.startsWith("/story/") || pathname === "/manifest.webmanifest" || pathname === "/sw.js")) {
    if (pathname !== "/" && !pathname.startsWith("/story/")) {
      const file = path.join(PUBLIC_DIR, pathname.slice(1));
      if (fs.existsSync(file) && fs.statSync(file).isFile()) return serveFile(res, file);
    }
    return serveApp(res);
  }

  const publicFile = path.resolve(PUBLIC_DIR, `.${pathname}`);
  if (publicFile.startsWith(`${PUBLIC_DIR}${path.sep}`) && fs.existsSync(publicFile) && fs.statSync(publicFile).isFile()) {
    return serveFile(res, publicFile);
  }
  return sendJson(res, 404, { error: "Not found." });
}

function startServer() {
  if (ADMIN_PASSWORD.length < 12) {
    console.error("Set ADMIN_PASSWORD to a password of at least 12 characters.");
    process.exit(1);
  }
  fs.mkdirSync(UPLOAD_DIR, { recursive: true });
  if (!fs.existsSync(STORIES_FILE)) fs.writeFileSync(STORIES_FILE, "[]\n");

  http.createServer((req, res) => {
    Promise.resolve(handle(req, res)).catch((error) => {
      if (res.headersSent || res.destroyed) return;
      const status = error.status || 500;
      if (status >= 500) console.error(error);
      sendJson(res, status, { error: status === 500 ? "Something went wrong. Please try again." : error.message });
    });
  }).listen(PORT, "0.0.0.0", () => {
    console.log(`Newsroom Studio is listening on port ${PORT}`);
  });
}

module.exports = { safeSlug, cleanStory };
if (require.main === module) startServer();
