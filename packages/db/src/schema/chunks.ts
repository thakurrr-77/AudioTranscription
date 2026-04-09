import { pgTable, text, timestamp, integer, boolean } from "drizzle-orm/pg-core";

export const chunkAcks = pgTable("chunk_acks", {
  id: text("id").primaryKey(), // matches the chunk's crypto.randomUUID()
  recordingId: text("session_id").notNull(),
  chunkIndex: integer("chunk_index").notNull(),
  bucketKey: text("bucket_key").notNull(), // path in the storage bucket
  duration: integer("duration_ms").notNull(), // duration in milliseconds
  transcript: text("transcript"), // optional transcript text
  uploadedAt: timestamp("uploaded_at").defaultNow().notNull(),
  verified: boolean("verified").default(false).notNull(), // reconciliation flag
});

export const sessions = pgTable("sessions", {
  id: text("id").primaryKey(), // the recordingId
  recordingName: text("recording_name"),
  fullBucketKey: text("full_bucket_key").notNull(),
  totalDuration: integer("total_duration_ms").notNull(),
  fullTranscript: text("full_transcript"),
  completedAt: timestamp("completed_at").defaultNow().notNull(),
  verified: boolean("verified").default(false).notNull(),
});
