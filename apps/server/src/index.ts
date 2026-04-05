import { env } from "@my-better-t-app/env/server";
import { db } from "@my-better-t-app/db";
import { chunkAcks, sessions } from "@my-better-t-app/db/schema";
import { eq } from "drizzle-orm";
import { Hono } from "hono";
import { cors } from "hono/cors";
import { logger } from "hono/logger";
import { mkdir, writeFile, exists } from "node:fs/promises";
import { join } from "node:path";

const BUCKET_DIR = join(import.meta.dir, "..", "bucket");

const app = new Hono();

app.use(logger());
app.use(
  "/*",
  cors({
    origin: env.CORS_ORIGIN,
    allowMethods: ["GET", "POST", "OPTIONS"],
  }),
);

app.get("/", (c) => {
  return c.text("OK");
});

// ─── Step 3: Upload chunk to storage bucket ───────────────────────
app.post("/api/chunks/upload", async (c) => {
  try {
    const formData = await c.req.formData();
    const audio = formData.get("audio") as Blob | null;
    const chunkId = formData.get("chunkId") as string | null;
    const sessionId = formData.get("sessionId") as string | null;
    const chunkIndex = formData.get("chunkIndex") as string | null;
    const duration = formData.get("duration") as string | null;
    const transcript = formData.get("transcript") as string | null;

    if (!chunkId || !sessionId || chunkIndex === null) {
      return c.json({ error: "Missing required fields" }, 400);
    }

    // Ensure bucket directory exists
    await mkdir(join(BUCKET_DIR, sessionId), { recursive: true });

    // ─── Step 3: Upload chunk to storage bucket (TRANSCRIPT ONLY) ──
    let bucketKey = "";
    if (transcript) {
      bucketKey = `${sessionId}/chunk_${chunkIndex}.txt`;
      const filePath = join(BUCKET_DIR, bucketKey);
      await writeFile(filePath, transcript);
      console.log(`📝 Stored transcript: ${bucketKey}`);
    }

    // ─── Step 4: Write ack to database ──────────────────────────
    await db.insert(chunkAcks).values({
      id: chunkId,
      sessionId,
      chunkIndex: Number(chunkIndex),
      bucketKey,
      duration: Math.round(Number(duration || 0) * 1000),
      transcript: transcript || null,
    }).onConflictDoUpdate({
      target: chunkAcks.id,
      set: {
        bucketKey,
        uploadedAt: new Date(),
        verified: false,
      },
    });

    console.log(`✅ Ack written for chunk ${chunkId}`);

    return c.json({ success: true, bucketKey });
  } catch (error: any) {
    console.error("🔥 Upload error details:", {
      message: error.message,
      stack: error.stack,
      cause: error.cause
    });
    return c.json({ 
      error: "Failed to upload chunk", 
      message: error.message,
      details: String(error)
    }, 500);
  }
});

// ─── Step 3 & 4 finalized: Upload full session (End-to-End) ───────
app.post("/api/sessions/upload", async (c) => {
  try {
    const { sessionId, totalDuration, fullTranscript } = await c.req.json();

    if (!sessionId) {
      return c.json({ error: "Missing sessionId" }, 400);
    }

    // Ensure bucket directory exists
    await mkdir(join(BUCKET_DIR, sessionId), { recursive: true });

    // Store the full transcript as a whole
    const fullBucketKey = `${sessionId}/full_session.txt`;
    const filePath = join(BUCKET_DIR, fullBucketKey);
    await writeFile(filePath, fullTranscript || "");

    console.log(`📜 Stored full session transcript: ${fullBucketKey}`);

    // DB acknowledgment for the whole session
    await db.insert(sessions).values({
      id: sessionId,
      fullBucketKey,
      totalDuration: Math.round(Number(totalDuration || 0) * 1000),
      fullTranscript: fullTranscript || null,
    }).onConflictDoUpdate({
      target: sessions.id,
      set: {
        fullBucketKey,
        completedAt: new Date(),
        verified: false,
      },
    });

    console.log(`✅ Session finalized in DB: ${sessionId}`);
    return c.json({ success: true, fullBucketKey });
  } catch (error: any) {
    console.error("🔥 Session finalize error:", error);
    return c.json({ error: "Failed to finalize session", message: error.message }, 500);
  }
});

// ─── Reconciliation: verify chunk exists in bucket ────────────────
app.post("/api/chunks/verify", async (c) => {
  try {
    const { chunkId } = await c.req.json();

    // Find ack in DB
    const [ack] = await db.select().from(chunkAcks).where(eq(chunkAcks.id, chunkId));

    if (!ack) {
      return c.json({ exists: false, reason: "No ack in DB" });
    }

    // Check if file exists in bucket
    const filePath = join(BUCKET_DIR, ack.bucketKey);
    const fileExists = await exists(filePath);

    if (fileExists) {
      // Mark as verified
      await db.update(chunkAcks).set({ verified: true }).where(eq(chunkAcks.id, chunkId));
      return c.json({ exists: true, verified: true, bucketKey: ack.bucketKey });
    }

    // File missing from bucket — needs re-upload from OPFS
    return c.json({ exists: false, reason: "Missing from bucket", bucketKey: ack.bucketKey });
  } catch (error) {
    console.error("🔥 Verify error:", error);
    return c.json({ error: "Failed to verify chunk" }, 500);
  }
});

// ─── Get all acks for a session ───────────────────────────────────
app.get("/api/chunks/:sessionId", async (c) => {
  try {
    const sessionId = c.req.param("sessionId");
    const acks = await db.select().from(chunkAcks).where(eq(chunkAcks.sessionId, sessionId));
    return c.json({ acks });
  } catch (error) {
    console.error("🔥 Fetch error:", error);
    return c.json({ error: "Failed to fetch acks" }, 500);
  }
});

export default {
  port: Number(env.PORT),
  fetch: app.fetch,
};
