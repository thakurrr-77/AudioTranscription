import http from "k6/http";
import { check } from "k6";

export const options = {
  scenarios: {
    chunk_uploads: {
      executor: "constant-arrival-rate",
      rate: 100,            // Reduced to 100 req/s to prevent OS-level file handle limits from instantly crashing the local server
      timeUnit: "1s",
      duration: "30s",      // 30 seconds
      preAllocatedVUs: 50,
      maxVUs: 200,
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

  // K6 naturally interprets a JS object containing http.file() as a multipart/form-data body
  const res = http.post("http://localhost:3000/api/chunks/upload", data);

  check(res, {
    "status 200": (r) => r.status === 200,
  });
}
