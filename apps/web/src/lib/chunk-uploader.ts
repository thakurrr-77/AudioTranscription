/**
 * Chunk Uploader
 * Handles uploading chunks from OPFS to the server bucket (Step 3)
 * and verifying acknowledgments (Step 4 + Recovery)
 */

const SERVER_URL = process.env.NEXT_PUBLIC_SERVER_URL || "http://localhost:3000"

export interface UploadResult {
  success: boolean
  bucketKey?: string
  error?: string
}

export async function uploadChunk(
  chunkId: string,
  recordingId: string,
  chunkIndex: number,
  blob: Blob,
  duration: number,
  transcript?: string,
): Promise<UploadResult> {
  try {
    const formData = new FormData()
    formData.append("audio", blob, `chunk_${chunkIndex}.wav`)
    formData.append("chunkId", chunkId)
    formData.append("recordingId", recordingId)
    formData.append("chunkIndex", String(chunkIndex))
    formData.append("duration", String(duration))
    if (transcript) {
      formData.append("transcript", transcript)
    }

    const response = await fetch(`${SERVER_URL}/api/chunks/upload`, {
      method: "POST",
      body: formData,
    })

    if (!response.ok) {
      throw new Error(`Server responded with ${response.status}`)
    }

    const data = await response.json()
    return { success: true, bucketKey: data.bucketKey }
  } catch (error) {
    console.error(`Failed to upload chunk ${chunkIndex}:`, error)
    return { success: false, error: String(error) }
  }
}

export async function verifyChunk(chunkId: string): Promise<{
  exists: boolean
  verified?: boolean
  reason?: string
}> {
  try {
    const response = await fetch(`${SERVER_URL}/api/chunks/verify`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chunkId }),
    })

    return await response.json()
  } catch (error) {
    console.error(`Failed to verify chunk ${chunkId}:`, error)
    return { exists: false, reason: "Network error" }
  }
}

export async function finalizeRecording(
  recordingId: string,
  totalDuration: number,
  fullTranscript: string,
  recordingName?: string
): Promise<UploadResult> {
  try {
    const response = await fetch(`${SERVER_URL}/api/recordings/upload`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        recordingId,
        totalDuration,
        fullTranscript,
        recordingName,
      }),
    })

    if (!response.ok) {
      throw new Error(`Server finalized with ${response.status}`)
    }

    const data = await response.json()
    return { success: true, bucketKey: data.fullBucketKey }
  } catch (error) {
    console.error(`Failed to finalize recording ${recordingId}:`, error)
    return { success: false, error: String(error) }
  }
}

export async function getRecordingAcks(recordingId: string) {
  try {
    const response = await fetch(`${SERVER_URL}/api/chunks/${recordingId}`)
    const data = await response.json()
    return data.acks || []
  } catch (error) {
    console.error("Failed to fetch session acks:", error)
    return []
  }
}
