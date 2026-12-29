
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

const JOIN_URL =
  process.env.TELEGRAM_JOIN_URL ||
  "https://t.me/+tDlA9p7mZiAyNjk1";

const uploadDir = path.join(os.tmpdir(), "imran-transcode-uploads");
const outputDir = path.join(os.tmpdir(), "imran-transcode-output");

fs.mkdirSync(uploadDir, { recursive: true });
fs.mkdirSync(outputDir, { recursive: true });

app.use(express.json());

// GitHub Pages থেকে API ব্যবহারের জন্য CORS
app.use((req, res, next) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");

  if (req.method === "OPTIONS") {
    return res.sendStatus(204);
  }

  next();
});

app.use(express.static(path.join(__dirname, "public")));

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, uploadDir),

  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase() || ".mp4";
    cb(null, crypto.randomUUID() + ext);
  }
});

const upload = multer({
  storage,
  limits: { fileSize: MAX_MB * 1024 * 1024 },

  fileFilter: (_req, file, cb) => {
    const allowed = new Set([
      ".mp4",
      ".mov",
      ".m4v",
      ".mkv",
      ".webm"
    ]);

    const ext = path.extname(file.originalname).toLowerCase();

    if (!allowed.has(ext)) {
      return cb(
        new Error("MP4, MOV, M4V, MKV অথবা WEBM ভিডিও দিন।")
      );
    }

    cb(null, true);
  }
});

app.get("/api/config", (_req, res) => {
  res.json({
    joinUrl: JOIN_URL,
    maxUploadMb: MAX_MB
  });
});

app.get("/api/health", (_req, res) => {
  res.json({
    ok: true,
    service: "IMRAN TRANSCODE"
  });
});

// FFmpeg প্রসেসিং
function runFfmpeg(input, output, mode, custom = {}) {
  return new Promise((resolve, reject) => {
    let args = ["-y", "-i", input];

    if (mode === "instant") {
      // Instant: কোনো পুনরায় ভিডিও এনকোড নয়
      args.push(
        "-map", "0:v:0",
        "-map", "0:a?",
        "-map_metadata", "0",
        "-c", "copy",
        "-movflags", "+faststart",
        "-f", "mp4",
        output
      );

    } else if (mode === "premium") {
      // Premium: উচ্চমানের H.264 encoding
      args.push(
        "-map", "0:v:0",
        "-map", "0:a?",
        "-map_metadata", "0",
        "-c:v", "libx264",
        "-preset", "slow",
        "-crf", "18",
        "-pix_fmt", "yuv420p",
        "-c:a", "aac",
        "-b:a", "192k",
        "-movflags", "+faststart",
        "-f", "mp4",
        output
      );

    } else {
      // HD: নিয়ন্ত্রিত উচ্চমানের encoding
      args.push(
        "-map", "0:v:0",
        "-map", "0:a?",
        "-map_metadata", "0",
        "-c:v", "libx264",
        "-preset", "slow",
        "-crf", "20",
        "-pix_fmt", "yuv420p",
        "-c:a", "aac",
        "-b:a", "192k",
        "-movflags", "+faststart",
        "-f", "mp4",
        output
      );
    }

    const proc = spawn("ffmpeg", args, {
      stdio: ["ignore", "ignore", "pipe"]
    });

    let errorText = "";

    proc.stderr.on("data", chunk => {
      errorText += chunk.toString();
      if (errorText.length > 12000) {
        errorText = errorText.slice(-12000);
      }
    });

    proc.on("error", () => {
      reject(new Error(
        "সার্ভারে FFmpeg পাওয়া যায়নি। Hosting-এ FFmpeg ইনস্টল করতে হবে।"
      ));
    });

    proc.on("close", code => {
      if (code === 0 && fs.existsSync(output)) {
        resolve();
      } else if (mode === "instant") {
        reject(new Error(
          "Instant Remux সম্ভব হয়নি। এই ভিডিওর Codec MP4-এর সঙ্গে সামঞ্জস্যপূর্ণ নাও হতে পারে। মূল ভিডিওটি অপরিবর্তিত আছে। HD মোড চেষ্টা করতে পারেন।"
        ));
      } else {
        reject(new Error(
          "ভিডিও প্রসেস করা যায়নি। অন্য ভিডিও দিয়ে চেষ্টা করুন।"
        ));
      }
    });
  });
}

app.post(
  "/api/transcode",
  upload.single("video"),
  async (req, res) => {
    if (!req.file) {
      return res.status(400).json({
        message: "আগে একটি ভিডিও নির্বাচন করুন।"
      });
    }

    const requestedMode = String(req.body.mode || "hd").toLowerCase();

    const allowedModes = ["hd", "instant", "premium"];

    const mode = allowedModes.includes(requestedMode)
      ? requestedMode
      : "hd";

    const outputName = crypto.randomUUID() + ".mp4";
    const outputPath = path.join(outputDir, outputName);

    try {
      await runFfmpeg(req.file.path, outputPath, mode);

      res.download(
        outputPath,
        "imran-transcode.mp4",
        err => {
          fs.rm(req.file.path, { force: true }, () => {});
          fs.rm(outputPath, { force: true }, () => {});

          if (err && !res.headersSent) {
            res.status(500).json({
              message: "ডাউনলোড সম্পন্ন হয়নি।"
            });
          }
        }
      );

    } catch (err) {
      fs.rm(req.file.path, { force: true }, () => {});
      fs.rm(outputPath, { force: true }, () => {});

      res.status(500).json({
        message: err.message || "প্রসেসিং ব্যর্থ হয়েছে।"
      });
    }
  }
);

app.use((err, _req, res, _next) => {
  if (err instanceof multer.MulterError &&
      err.code === "LIMIT_FILE_SIZE") {
    return res.status(413).json({
      message: `সর্বোচ্চ ${MAX_MB}MB ভিডিও আপলোড করা যাবে।`
    });
  }

  res.status(400).json({
    message: err.message || "অনুরোধটি সম্পন্ন করা যায়নি।"
  });
});

app.listen(PORT, () => {
  console.log(`IMRAN TRANSCODE running on port ${PORT}`);
});
