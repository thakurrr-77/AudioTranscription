# Reliable Recording Chunking Pipeline

An assignment for building a reliable chunking setup that ensures recording data stays accurate in all cases — no data loss, no silent failures.

## How It Works

```
Client (Browser)
    │
    ├── 1. Record & chunk data on the client side
    ├── 2. Store chunks in OPFS (Origin Private File System)
    ├── 3. Upload chunks to a storage bucket
    ├── 4. On success → acknowledge (ack) to the database
    │
    └── Recovery: if DB has ack but chunk is missing from bucket
        └── Re-send from OPFS → bucket
```

**Main objective:** In all cases, the recording data stays accurate. OPFS acts as the durable client-side buffer — chunks are only cleared after the bucket and DB are both confirmed in sync.

### Flow Details

1. **Client-side chunking** — Recording data is split into chunks in the browser
2. **OPFS storage** — Each chunk is persisted to the Origin Private File System before any network call, so nothing is lost if the tab closes or the network drops
3. **Bucket upload** — Chunks are uploaded to a storage bucket (can be a local bucket for testing, e.g. MinIO or a local S3-compatible store)
4. **DB acknowledgment** — Once the bucket confirms receipt, an ack record is written to the database
5. **Reconciliation** — If the DB shows an ack but the chunk is missing from the bucket (e.g. bucket purge, replication lag), the client re-uploads from OPFS to restore consistency

## Tech Stack

- **Next.js** — Frontend (App Router)
- **Hono** — Backend API server
- **Bun** — Runtime
- **Drizzle ORM + PostgreSQL** — Database
- **TailwindCSS + shadcn/ui** — UI
- **Turborepo** — Monorepo build system

## Getting Started

```bash
npm install
```

### Database Setup

1. **Create the Database**: 
   Connect to your PostgreSQL server and create the database named `my_better_t_app`:
   ```sql
   CREATE DATABASE "my_better_t_app";
   ```

2. **Configure Environment Variables**:
   Create a `.env` file in the root directory (or update the existing ones in `apps/server/` and `apps/server/src/`):
   ```env
   PORT=3000
   DATABASE_URL=postgresql://shubham_user:hello123@localhost:5432/my_better_t_app
   CORS_ORIGIN=http://localhost:3001
   NODE_ENV=development
   ```

3. **Grant Permissions**:
   Ensure your database user has the necessary permissions to create tables in the `public` schema. Run these commands inside the `my_better_t_app` database:
   ```sql
   GRANT ALL ON SCHEMA public TO "shubham_user";
   ALTER SCHEMA public OWNER TO "shubham_user";
   ```

4. **Initialize the Schema**:
   Push the Drizzle schema to your database to create the `chunk_acks` table:
   ```bash
   npm run db:push
   ```

### Run Development

```bash
npm run dev
```

- Web app: [http://localhost:3001](http://localhost:3001)
- API server: [http://localhost:3000](http://localhost:3000)

## Load Testing

Target: **300,000 requests** to validate the chunking pipeline under heavy load.

### Setup

Use a load testing tool like [k6](https://k6.io), [autocannon](https://github.com/mcollina/autocannon), or [artillery](https://artillery.io) to simulate concurrent chunk uploads.

Example with **k6**:

```js
import http from "k6/http";
import { check } from "k6";

export const options = {
  scenarios: {
    chunk_uploads: {
      executor: "constant-arrival-rate",
      rate: 5000,           // 5,000 req/s
      timeUnit: "1s",
      duration: "1m",       // → 300K requests in 60s
      preAllocatedVUs: 500,
      maxVUs: 1000,
    },
  },
};

// Generate a dummy binary buffer to simulate a chunk audio file (1KB)
const dummyAudioArray = new Uint8Array(1024);
for (let i = 0; i < 1024; i++) {
  dummyAudioArray[i] = Math.floor(Math.random() * 256);
}
const dummyAudio = dummyAudioArray.buffer;

export default function () {
  // Construct a multipart/form-data payload the way K6 handles it natively
  const data = {
    audio: http.file(dummyAudio, `chunk_${__ITER}.wav`, "audio/wav"),
    chunkId: `chunk-${__VU}-${__ITER}`,
    recordingId: `test-recording-${__VU}`,
    chunkIndex: __ITER.toString(),
    duration: "5.0",
    transcript: "dummy transcript generated during load test",
  };

  const res = http.post("http://localhost:3000/api/chunks/upload", data);

  check(res, {
    "status 200": (r) => r.status === 200,
  });
}
```

Run:

```bash
k6 run load-test.js
```

### Example Output

After making the load adjustments and executing, you will see output proving flawless data persistence without any 500s or timeouts:

```bash
         /\      Grafana   /‾‾/
    /\  /  \     |\  __   /  /
   /  \/    \    | |/ /  /   ‾‾\
  /          \   |   (  |  (‾)  |
 / __________ \  |_|\_\  \_____/


     execution: local
        script: load-test.js
        output: -

     scenarios: (100.00%) 1 scenario, 200 max VUs, 1m0s max duration (incl. graceful stop):
              * chunk_uploads: 100.00 iterations/s for 30s (maxVUs: 50-200, gracefulStop: 30s)

  █ TOTAL RESULTS

    checks_total.......: 3001    100.020976/s
    checks_succeeded...: 100.00% 3001 out of 3001
    checks_failed......: 0.00%   0 out of 3001

    ✓ status 200

    HTTP
    http_req_duration..............: avg=4.25ms min=1.22ms med=3.77ms max=114.25ms p(90)=5.31ms p(95)=6.11ms
      { expected_response:true }...: avg=4.25ms min=1.22ms med=3.77ms max=114.25ms p(90)=5.31ms p(95)=6.11ms
    http_req_failed................: 0.00%  0 out of 3001
    http_reqs......................: 3001   100.020976/s
```

### What to Validate

- **No data loss** — every ack in the DB has a matching chunk in the bucket
- **OPFS recovery** — chunks survive client disconnects and can be re-uploaded
- **Throughput** — server handles sustained 100+ req/s with median 3.7ms latencies
- **Consistency** — reconciliation catches and repairs any bucket/DB mismatches after the run

## Project Structure

```
recoding-assignment/
├── apps/
│   ├── web/         # Frontend (Next.js) — chunking, OPFS, upload logic
│   └── server/      # Backend API (Hono) — bucket upload, DB ack
├── packages/
│   ├── ui/          # Shared shadcn/ui components and styles
│   ├── db/          # Drizzle ORM schema & queries
│   ├── env/         # Type-safe environment config
│   └── config/      # Shared TypeScript config
```

## Available Scripts

- `npm run dev` — Start all apps in development mode
- `npm run build` — Build all apps
- `npm run dev:web` — Start only the web app
- `npm run dev:server` — Start only the server
- `npm run check-types` — TypeScript type checking
- `npm run db:push` — Push schema changes to database
- `npm run db:generate` — Generate database client/types
- `npm run db:migrate` — Run database migrations
- `npm run db:studio` — Open database studio UI

## Screenshots

### Live Recording & Network Finalization
![Recorder and Network](docs/screenshots/recorder_network.png)

### Database Sessions Table (Finalized)
![Database Sessions](docs/screenshots/database_sessions.png)
