
const express = require("express");
const multer = require("multer");
const path = require("path");
const fs = require("fs");
const os = require("os");
const crypto = require("crypto");
const { Pool } = require("pg");

const app = express();

const PORT = process.env.PORT || 3000;
const MAX_MB = Math.max(1, Number(process.env.MAX_UPLOAD_MB || 500));

const JOIN_URL =
  process.env.TELEGRAM_JOIN_URL ||
  "https://t.me/+tDlA9p7mZiAyNjk1";

const ADMIN_KEY = process.env.DEMO_ADMIN_KEY;

if (!process.env.DATABASE_URL || !ADMIN_KEY) {
  console.error(
    "DATABASE_URL এবং DEMO_ADMIN_KEY সেট করতে হবে।"
  );
  process.exit(1);
}

// PostgreSQL connection
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: { rejectUnauthorized: false },
  connectionTimeoutMillis: 10000
});

// Temporary upload directory
const uploadDir = path.join(
  os.tmpdir(),
  "imran-transcode-uploads"
);

fs.mkdirSync(uploadDir, { recursive: true });

// Middleware
app.use(express.json({ limit: "1mb" }));

app.use((req, res, next) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader(
    "Access-Control-Allow-Methods",
    "GET, POST, OPTIONS"
  );
  res.setHeader(
    "Access-Control-Allow-Headers",
    "Content-Type, X-Admin-Key"
  );

  if (req.method === "OPTIONS") {
    return res.sendStatus(204);
  }

  next();
});

app.use(express.static(path.join(__dirname, "public")));

// Package configuration
const packages = {
  p50: {
    amount: 50,
    credits: 10
  },
  p100: {
    amount: 100,
    credits: 25
  },
  p200: {
    amount: 200,
    credits: 60
  }
};

// PIN hashing
const hashPin = pin =>
  crypto
    .createHash("sha256")
    .update(String(pin))
    .digest("hex");

// Admin authentication
function requireAdmin(req, res, next) {
  const supplied = Buffer.from(
    req.get("X-Admin-Key") || ""
  );

  const expected = Buffer.from(ADMIN_KEY);

  if (
    supplied.length !== expected.length ||
    !crypto.timingSafeEqual(supplied, expected)
  ) {
    return res.status(401).json({
      message: "Admin key ভুল।"
    });
  }

  next();
}

// Database initialization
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

  console.log("PostgreSQL database connected.");
}

// Configuration API
app.get("/api/config", (_req, res) => {
  res.json({
    joinUrl: JOIN_URL,
    maxUploadMb: MAX_MB
  });
});

// Health check
app.get("/api/health", async (_req, res) => {
  try {
    await pool.query("SELECT 1");

    res.json({
      ok: true,
      database: true,
      service: "IMRAN TRANSCODE"
    });
  } catch (err) {
    console.error("Health check:", err.message);

    res.status(503).json({
      ok: false,
      database: false
    });
  }
});

// Packages API
app.get("/api/demo/packages", (_req, res) => {
  res.json({
    demoOnly: true,
    packages
  });
});

// Create demo order
app.post("/api/demo/orders", async (req, res) => {
  try {
    const packageId = String(
      req.body.packageId || ""
    );

    const selected = packages[packageId];

    if (!selected) {
      return res.status(400).json({
        message: "প্যাকেজ সঠিক নয়।"
      });
    }

    const id = crypto.randomUUID();

    const pin = String(
      crypto.randomInt(10000000, 100000000)
    );

    await pool.query(
      `INSERT INTO demo_orders
       (id, package_id, amount, credits, pin_hash)
       VALUES ($1,$2,$3,$4,$5)`,
      [
        id,
        packageId,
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
    console.error("Order error:", err.message);

    res.status(500).json({
      message: "Order তৈরি হয়নি।"
    });
  }
});

// Submit demo order
app.post(
  "/api/demo/orders/:id/submit",
  async (req, res) => {
    try {
      const pin = String(req.body.pin || "");

      if (!/^\d{8}$/.test(pin)) {
        return res.status(400).json({
          message: "৮ সংখ্যার PIN দিন।"
        });
      }

      const result = await pool.query(
        `UPDATE demo_orders
         SET status = 'demo_submitted'
         WHERE id = $1
         AND pin_hash = $2
         AND status = 'pending'
         RETURNING id, amount, credits, status`,
        [
          req.params.id,
          hashPin(pin)
        ]
      );

      if (!result.rowCount) {
        return res.status(404).json({
          message: "Order পাওয়া যায়নি।"
        });
      }

      res.json({
        demoOnly: true,
        order: result.rows[0],
        message: "Demo submission সম্পন্ন।"
      });

    } catch (err) {
      console.error("Submission error:", err.message);

      res.status(500).json({
        message: "Submission ব্যর্থ।"
      });
    }
  }
);

// Check order status
app.post(
  "/api/demo/orders/:id/status",
  async (req, res) => {
    try {
      const pin = String(req.body.pin || "");

      const result = await pool.query(
        `SELECT
          id,
          amount,
          credits,
          status,
          created_at,
          approved_at
         FROM demo_orders
         WHERE id = $1 AND pin_hash = $2`,
        [
          req.params.id,
          hashPin(pin)
        ]
      );

      if (!result.rowCount) {
        return res.status(404).json({
          message: "Order ID বা PIN ভুল।"
        });
      }

      const order = result.rows[0];

      res.json({
        demoOnly: true,
        order,
        availableDemoCredits:
          order.status === "approved"
            ? order.credits
            : 0
      });

    } catch (err) {
      console.error("Status error:", err.message);

      res.status(500).json({
        message: "Status পাওয়া যায়নি।"
      });
    }
  }
);

// Admin: List orders
app.get(
  "/api/demo/admin/orders",
  requireAdmin,
  async (_req, res) => {
    try {
      const result = await pool.query(
        `SELECT
          id,
          package_id,
          amount,
          credits,
          status,
          created_at
         FROM demo_orders
         ORDER BY created_at DESC
         LIMIT 100`
      );

      res.json({
        demoOnly: true,
        orders: result.rows
      });

    } catch (err) {
      console.error("Admin orders:", err.message);

      res.status(500).json({
        message: "Order তালিকা পাওয়া যায়নি।"
      });
    }
  }
);

// Admin: Approve order
app.post(
  "/api/demo/admin/orders/:id/approve",
  requireAdmin,
  async (req, res) => {
    try {
      const result = await pool.query(
        `UPDATE demo_orders
         SET status = 'approved',
             approved_at = NOW()
         WHERE id = $1
         AND status = 'demo_submitted'
         RETURNING id, amount, credits, status`,
        [req.params.id]
      );

      if (!result.rowCount) {
        return res.status(409).json({
          message:
            "Order নেই, অথবা আগে Demo submission হয়নি/অনুমোদিত হয়েছে।"
        });
      }

      res.json({
        demoOnly: true,
        order: result.rows[0],
        message: "Demo Order অনুমোদিত।"
      });

    } catch (err) {
      console.error("Approval error:", err.message);

      res.status(500).json({
        message: "অনুমোদন ব্যর্থ।"
      });
    }
  }
);

// Video storage
const storage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    cb(null, uploadDir);
  },

  filename: (_req, file, cb) => {
    const ext =
      path.extname(file.originalname).toLowerCase() ||
      ".mp4";

    cb(
      null,
      crypto.randomUUID() + ext
    );
  }
});

// Allowed video formats
const allowedExtensions = [
  ".mp4",
  ".mov",
  ".m4v",
  ".mkv",
  ".webm"
];

const upload = multer({
  storage,

  limits: {
    fileSize: MAX_MB * 1024 * 1024
  },

  fileFilter: (_req, file, cb) => {
    const ext = path.extname(
      file.originalname
    ).toLowerCase();

    if (!allowedExtensions.includes(ext)) {
      return cb(
        new Error(
          "MP4, MOV, M4V, MKV অথবা WEBM ভিডিও দিন।"
        )
      );
    }

    cb(null, true);
  }
});

// Remove temporary file
function removeFile(filePath) {
  if (!filePath) return;

  fs.rm(
    filePath,
    { force: true },
    err => {
      if (err) {
        console.error(
          "File cleanup error:",
          err.message
        );
      }
    }
  );
}

// ORIGINAL QUALITY VIDEO PROCESSING
// No FFmpeg
// No Re-encoding
// No Resolution changes
// No FPS changes
// No Bitrate changes

app.post(
  "/api/transcode",
  upload.single("video"),
  async (req, res) => {

    if (!req.file) {
      return res.status(400).json({
        message: "ভিডিও নির্বাচন করুন।"
      });
    }

    const requested = String(
      req.body.mode || "hd"
    ).toLowerCase();

    const mode = [
      "hd",
      "instant",
      "premium"
    ].includes(requested)
      ? requested
      : "hd";

    try {
      const originalName = path
        .basename(req.file.originalname)
        .replace(/[\r\n"]/g, "_");

      console.log(
        "Original video received:",
        originalName,
        "Mode:",
        mode
      );

      // Return the original uploaded file
      res.download(
        req.file.path,
        originalName,
        err => {
          removeFile(req.file.path);

          if (err) {
            console.error(
              "Download error:",
              err.message
            );

            if (!res.headersSent) {
              res.status(500).json({
                message: "ভিডিও ডাউনলোড ব্যর্থ।"
              });
            }
          }
        }
      );

    } catch (err) {
      console.error(
        "Video processing error:",
        err.message
      );

      removeFile(req.file.path);

      if (!res.headersSent) {
        res.status(500).json({
          message: "ভিডিও প্রসেস করা যায়নি।"
        });
      }
    }
  }
);

// Upload error handling
app.use((err, req, res, next) => {

  if (req.file && req.file.path) {
    removeFile(req.file.path);
  }

  if (
    err instanceof multer.MulterError &&
    err.code === "LIMIT_FILE_SIZE"
  ) {
    return res.status(413).json({
      message:
        `সর্বোচ্চ ${MAX_MB}MB ভিডিও আপলোড করা যাবে।`
    });
  }

  console.error(
    "Server error:",
    err.message
  );

  if (!res.headersSent) {
    res.status(400).json({
      message:
        err.message || "অনুরোধ ব্যর্থ।"
    });
  }
});

// Start server
async function startServer() {
  try {
    await initDatabase();

    app.listen(PORT, "0.0.0.0", () => {
      console.log(
        `IMRAN TRANSCODE running on port ${PORT}`
      );

      console.log(
        "Original Quality Preservation Enabled."
      );
    });

  } catch (err) {
    console.error(
      "Database initialization failed:",
      err.message
    );

    process.exit(1);
  }
}

startServer();
