CREATE TABLE "chunk_acks" (
	"id" text PRIMARY KEY NOT NULL,
	"session_id" text NOT NULL,
	"chunk_index" integer NOT NULL,
	"bucket_key" text NOT NULL,
	"duration_ms" integer NOT NULL,
	"transcript" text,
	"uploaded_at" timestamp DEFAULT now() NOT NULL,
	"verified" boolean DEFAULT false NOT NULL
);
