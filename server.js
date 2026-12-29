const express = require("express");
const multer = require("multer");
const path = require("path");
const fs = require("fs");
const os = require("os");
const { spawn } = require("child_process");
const crypto = require("crypto");

const app = express();
const PORT = process.env.PORT || 3000;
const MAX_MB = Math.max(1, Number(process.env.MAX_UPLOAD_MB || 500));
const JOIN_URL = process.env.TELEGRAM_JOIN_URL || "https://t.me/+tDlA9p7mZiAyNjk1";
const uploadDir = path.join(os.tmpdir(), "imran-transcode-uploads");
const outputDir = path.join(os.tmpdir(), "imran-transcode-output");
fs.mkdirSync(uploadDir, { recursive: true });
fs.mkdirSync(outputDir, { recursive: true });

app.use(express.json());
app.use(express.static(path.join(__dirname, "public")));

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, uploadDir),
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase() || ".mp4";
    cb(null, `${crypto.randomUUID()}${ext}`);
  }
});
const upload = multer({
  storage,
  limits: { fileSize: MAX_MB * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const allowed = new Set([".mp4", ".mov", ".m4v", ".mkv", ".webm"]);
    const ext = path.extname(file.originalname).toLowerCase();
    if (!allowed.has(ext)) return cb(new Error("এই ভিডিও ফরম্যাটটি সমর্থিত নয়। MP4, MOV, M4V, MKV বা WEBM দিন।"));
    cb(null, true);
  }
});

function telegramConfigReady() {
  return process.env.TELEGRAM_BOT_TOKEN &&
    process.env.TELEGRAM_BOT_TOKEN !== "PASTE_BOT_TOKEN_HERE" &&
    process.env.TELEGRAM_CHANNEL_ID &&
    process.env.TELEGRAM_CHANNEL_ID !== "PASTE_NUMERIC_CHANNEL_ID_HERE";
}

app.get("/api/config", (_req, res) => {
  res.json({ joinUrl: JOIN_URL, maxUploadMb: MAX_MB });
});

app.post("/api/check-membership", async (req, res) => {
  const userId = String(req.body?.userId || "").trim();
  if (!/^\d{5,15}$/.test(userId)) {
    return res.status(400).json({ ok: false, message: "সঠিক Telegram numeric user ID দিন।" });
  }
  if (!telegramConfigReady()) {
    return res.status(503).json({
      ok: false,
      setupRequired: true,
      message: "Telegram যাচাই এখনো সেটআপ করা হয়নি। সাইটের মালিককে Bot Token ও Channel ID যোগ করতে হবে।"
    });
  }

  try {
    const url = `https://api.telegram.org/bot${process.env.TELEGRAM_BOT_TOKEN}/getChatMember`;
    const response = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        chat_id: process.env.TELEGRAM_CHANNEL_ID,
        user_id: Number(userId)
      })
    });
    const data = await response.json();
    if (!response.ok || !data.ok) {
      return res.status(502).json({
        ok: false,
        message: "Telegram থেকে সদস্যপদ যাচাই করা যায়নি। Channel ID ও Bot Admin Permission পরীক্ষা করুন।"
      });
    }
    const status = data.result?.status;
    const member = ["creator", "administrator", "member"].includes(status) ||
      (status === "restricted" && data.result?.is_member === true);
    return res.json({ ok: member, message: member ? "সদস্যপদ যাচাই হয়েছে।" : "প্রথমে Telegram চ্যানেলে যুক্ত হন, তারপর আবার যাচাই করুন।" });
  } catch (_err) {
    return res.status(502).json({ ok: false, message: "Telegram যাচাই সার্ভারে সংযোগ করা যায়নি।" });
  }
});

function runFfmpeg(input, output, mode, custom) {
  return new Promise((resolve, reject) => {
    // Keep source dimensions and frame rate; do not invent detail or upscale.
    const args = ["-y", "-i", input, "-map", "0:v:0", "-map", "0:a?", "-c:v", "libx264"];
    if (mode === "enhanced") {
      args.push("-preset", "veryfast", "-crf", "23");
    } else if (mode === "custom") {
      const crf = Math.min(30, Math.max(18, Number(custom?.crf || 21)));
      const presetOptions = ["ultrafast", "veryfast", "faster", "fast", "medium", "slow"];
      const preset = presetOptions.includes(custom?.preset) ? custom.preset : "medium";
      args.push("-preset", preset, "-crf", String(crf));
    } else {
      args.push("-preset", "slow", "-crf", "20");
    }
    args.push("-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "192k",
      "-movflags", "+faststart", "-f", "mp4", output);

    const proc = spawn("ffmpeg", args, { stdio: ["ignore", "ignore", "pipe"] });
    let errorText = "";
    proc.stderr.on("data", chunk => { errorText += chunk.toString(); });
    proc.on("error", () => reject(new Error("সার্ভারে FFmpeg ইনস্টল করা নেই।")));
    proc.on("close", code => {
      if (code === 0 && fs.existsSync(output)) resolve();
      else reject(new Error("ভিডিও প্রসেস করা যায়নি। ফাইলটি সঠিক কি না পরীক্ষা করুন।"));
    });
  });
}

app.post("/api/transcode", upload.single("video"), async (req, res) => {
  if (!req.file) return res.status(400).json({ message: "আগে একটি ভিডিও নির্বাচন করুন।" });
  const mode = ["hq", "enhanced", "custom"].includes(req.body.mode) ? req.body.mode : "hq";
  const outputName = `${crypto.randomUUID()}.mp4`;
  const outputPath = path.join(outputDir, outputName);

  try {
    await runFfmpeg(req.file.path, outputPath, mode, {
      crf: req.body.crf,
      preset: req.body.preset
    });
    res.download(outputPath, "imran-transcode.mp4", () => {
      fs.rm(req.file.path, { force: true }, () => {});
      fs.rm(outputPath, { force: true }, () => {});
    });
  } catch (err) {
    fs.rm(req.file.path, { force: true }, () => {});
    fs.rm(outputPath, { force: true }, () => {});
    res.status(500).json({ message: err.message || "প্রসেসিং ব্যর্থ হয়েছে।" });
  }
});

app.use((err, _req, res, _next) => {
  if (err instanceof multer.MulterError && err.code === "LIMIT_FILE_SIZE") {
    return res.status(413).json({ message: `সর্বোচ্চ ${MAX_MB}MB ভিডিও আপলোড করা যাবে।` });
  }
  res.status(400).json({ message: err.message || "অনুরোধটি সম্পন্ন করা যায়নি।" });
});

app.listen(PORT, () => console.log(`IMRAN TRANSCODE running on port ${PORT}`));
