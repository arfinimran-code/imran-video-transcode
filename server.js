
const express = require("express");
const multer = require("multer");
const path = require("path");
const fs = require("fs");
const os = require("os");
const { spawn } = require("child_process");
const crypto = require("crypto");
const { Pool } = require("pg");

const app = express();
const PORT = process.env.PORT || 3000;
const MAX_MB = Math.max(1, Number(process.env.MAX_UPLOAD_MB || 500));
const JOIN_URL = process.env.TELEGRAM_JOIN_URL || "https://t.me/+tDlA9p7mZiAyNjk1";
const ADMIN_KEY = process.env.DEMO_ADMIN_KEY;

if (!process.env.DATABASE_URL || !ADMIN_KEY) {
  console.error("DATABASE_URL এবং DEMO_ADMIN_KEY সেট করতে হবে।");
  process.exit(1);
}

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: { rejectUnauthorized: false }
});

const uploadDir = path.join(os.tmpdir(), "imran-transcode-uploads");
const outputDir = path.join(os.tmpdir(), "imran-transcode-output");

fs.mkdirSync(uploadDir, { recursive: true });
fs.mkdirSync(outputDir, { recursive: true });

app.use(express.json({ limit: "1mb" }));

app.use((req, res, next) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, X-Admin-Key");
  if (req.method === "OPTIONS") return res.sendStatus(204);
  next();
});

app.use(express.static(path.join(__dirname, "public")));

const packages = {
  p50: { amount: 50, credits: 10 },
  p100: { amount: 100, credits: 25 },
  p200: { amount: 200, credits: 60 }
};

const hashPin = pin =>
  crypto.createHash("sha256").update(String(pin)).digest("hex");

function requireAdmin(req, res, next) {
  const supplied = Buffer.from(req.get("X-Admin-Key") || "");
  const expected = Buffer.from(ADMIN_KEY);

  if (supplied.length !== expected.length ||
      !crypto.timingSafeEqual(supplied, expected)) {
    return res.status(401).json({ message: "Admin key ভুল।" });
  }
  next();
}

async function initDatabase() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS demo_orders (
      id UUID PRIMARY KEY,
      package_id TEXT NOT NULL,
      amount INTEGER NOT NULL,
      credits INTEGER NOT NULL,
      pin_hash TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      created_at TIMESTAMPTZ DEFAULT NOW(),
      approved_at TIMESTAMPTZ
    )
  `);
}

app.get("/api/config", (_req, res) => {
  res.json({ joinUrl: JOIN_URL, maxUploadMb: MAX_MB });
});

app.get("/api/health", async (_req, res) => {
  try {
    await pool.query("SELECT 1");
    res.json({ ok: true, database: true, service: "IMRAN TRANSCODE" });
  } catch {
    res.status(503).json({ ok: false, database: false });
  }
});

app.get("/api/demo/packages", (_req, res) => {
  res.json({ demoOnly: true, packages });
});

app.post("/api/demo/orders", async (req, res) => {
  try {
    const selected = packages[String(req.body.packageId || "")];
    if (!selected) {
      return res.status(400).json({ message: "প্যাকেজ সঠিক নয়।" });
    }

    const id = crypto.randomUUID();
    const pin = String(crypto.randomInt(10000000, 100000000));

    await pool.query(
      `INSERT INTO demo_orders
       (id, package_id, amount, credits, pin_hash)
       VALUES ($1,$2,$3,$4,$5)`,
      [
        id,
        String(req.body.packageId),
        selected.amount,
        selected.credits,
        hashPin(pin)
      ]
    );

    res.status(201).json({
      demoOnly: true,
      orderId: id,
      pin,
      amount: selected.amount,
      credits: selected.credits,
      status: "pending",
      message: "এটি শুধু Demo Order, কোনো টাকা নেওয়া হয়নি।"
    });
  } catch (err) {
    console.error(err.message);
    res.status(500).json({ message: "Order তৈরি হয়নি।" });
  }
});

app.post("/api/demo/orders/:id/submit", async (req, res) => {
  try {
    const pin = String(req.body.pin || "");
    if (!/^\d{8}$/.test(pin)) {
      return res.status(400).json({ message: "৮ সংখ্যার PIN দিন।" });
    }

    const result = await pool.query(
      `UPDATE demo_orders
       SET status = 'demo_submitted'
       WHERE id = $1 AND pin_hash = $2 AND status = 'pending'
       RETURNING id, amount, credits, status`,
      [req.params.id, hashPin(pin)]
    );

    if (!result.rowCount) {
      return res.status(404).json({ message: "Order পাওয়া যায়নি।" });
    }

    res.json({
      demoOnly: true,
      order: result.rows[0],
      message: "Demo submission সম্পন্ন।"
    });
  } catch (err) {
    console.error(err.message);
    res.status(500).json({ message: "Submission ব্যর্থ।" });
  }
});

app.post("/api/demo/orders/:id/status", async (req, res) => {
  try {
    const pin = String(req.body.pin || "");
    const result = await pool.query(
      `SELECT id, amount, credits, status, created_at, approved_at
       FROM demo_orders WHERE id = $1 AND pin_hash = $2`,
      [req.params.id, hashPin(pin)]
    );

    if (!result.rowCount) {
      return res.status(404).json({ message: "Order ID বা PIN ভুল।" });
    }

    const order = result.rows[0];
    res.json({
      demoOnly: true,
      order,
      availableDemoCredits: order.status === "approved" ? order.credits : 0
    });
  } catch (err) {
    console.error(err.message);
    res.status(500).json({ message: "Status পাওয়া যায়নি।" });
  }
});

app.get("/api/demo/admin/orders", requireAdmin, async (_req, res) => {
  try {
    const result = await pool.query(
      `SELECT id, package_id, amount, credits, status, created_at
       FROM demo_orders ORDER BY created_at DESC LIMIT 100`
    );
    res.json({ demoOnly: true, orders: result.rows });
  } catch (err) {
    console.error(err.message);
    res.status(500).json({ message: "Order তালিকা পাওয়া যায়নি।" });
  }
});

app.post("/api/demo/admin/orders/:id/approve", requireAdmin, async (req, res) => {
  try {
    const result = await pool.query(
      `UPDATE demo_orders
       SET status = 'approved', approved_at = NOW()
       WHERE id = $1 AND status = 'demo_submitted'
       RETURNING id, amount, credits, status`,
      [req.params.id]
    );

    if (!result.rowCount) {
      return res.status(409).json({
        message: "Order নেই, অথবা আগে Demo submission হয়নি/অনুমোদিত হয়েছে।"
      });
    }

    res.json({
      demoOnly: true,
      order: result.rows[0],
      message: "Demo Order অনুমোদিত।"
    });
  } catch (err) {
    console.error(err.message);
    res.status(500).json({ message: "অনুমোদন ব্যর্থ।" });
  }
});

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
    const allowed = [".mp4", ".mov", ".m4v", ".mkv", ".webm"];
    const ext = path.extname(file.originalname).toLowerCase();
    if (!allowed.includes(ext)) {
      return cb(new Error("MP4, MOV, M4V, MKV অথবা WEBM ভিডিও দিন।"));
    }
    cb(null, true);
  }
});

function runFfmpeg(input, output, mode) {
  return new Promise((resolve, reject) => {
    const args = ["-y", "-i", input];

    if (mode === "instant") {
      args.push(
        "-map", "0:v:0", "-map", "0:a?", "-map_metadata", "0",
        "-c", "copy", "-movflags", "+faststart", "-f", "mp4", output
      );
    } else {
      args.push(
        "-map", "0:v:0", "-map", "0:a?", "-map_metadata", "0",
        "-c:v", "libx264",
        "-preset", "slow",
        "-crf", mode === "premium" ? "18" : "20",
        "-pix_fmt", "yuv420p",
        "-c:a", "aac", "-b:a", "192k",
        "-movflags", "+faststart", "-f", "mp4", output
      );
    }

    const proc = spawn("ffmpeg", args, {
      stdio: ["ignore", "ignore", "pipe"]
    });

    proc.on("error", () => reject(new Error("সার্ভারে FFmpeg পাওয়া যায়নি।")));
    proc.on("close", code => {
      if (code === 0 && fs.existsSync(output)) resolve();
      else reject(new Error("ভিডিও প্রসেস করা যায়নি।"));
    });
  });
}

app.post("/api/transcode", upload.single("video"), async (req, res) => {
  if (!req.file) {
    return res.status(400).json({ message: "ভিডিও নির্বাচন করুন।" });
  }

  const requested = String(req.body.mode || "hd").toLowerCase();
  const mode = ["hd", "instant", "premium"].includes(requested)
    ? requested : "hd";

  const output = path.join(outputDir, crypto.randomUUID() + ".mp4");

  try {
    await runFfmpeg(req.file.path, output, mode);
    res.download(output, "imran-transcode.mp4", () => {
      fs.rm(req.file.path, { force: true }, () => {});
      fs.rm(output, { force: true }, () => {});
    });
  } catch (err) {
    fs.rm(req.file.path, { force: true }, () => {});
    fs.rm(output, { force: true }, () => {});
    res.status(500).json({ message: err.message });
  }
});

app.use((err, _req, res, _next) => {
  if (err instanceof multer.MulterError && err.code === "LIMIT_FILE_SIZE") {
    return res.status(413).json({
      message: `সর্বোচ্চ ${MAX_MB}MB ভিডিও আপলোড করা যাবে।`
    });
  }
  res.status(400).json({ message: err.message || "অনুরোধ ব্যর্থ।" });
});

initDatabase()
  .then(() => {
    app.listen(PORT, () => {
      console.log(`IMRAN TRANSCODE running on port ${PORT}`);
    });
  })
  .catch(err => {
    console.error("Database initialization failed:", err.message);
    process.exit(1);
  });
