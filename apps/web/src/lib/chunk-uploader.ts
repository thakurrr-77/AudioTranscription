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
  sessionId: string,
  chunkIndex: number,
  blob: Blob,
  duration: number,
  transcript?: string,
): Promise<UploadResult> {
  try {
    const formData = new FormData()
    // formData.append("audio", blob, `chunk_${chunkIndex}.wav`) // NO AUDIO
    formData.append("chunkId", chunkId)
    formData.append("sessionId", sessionId)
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

export async function finalizeSession(
  sessionId: string,
  totalDuration: number,
  fullTranscript: string
): Promise<UploadResult> {
  try {
    const response = await fetch(`${SERVER_URL}/api/sessions/upload`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        sessionId,
        totalDuration,
        fullTranscript,
      }),
    })

    if (!response.ok) {
      throw new Error(`Server finalized with ${response.status}`)
    }

    const data = await response.json()
    return { success: true, bucketKey: data.fullBucketKey }
  } catch (error) {
    console.error(`Failed to finalize session ${sessionId}:`, error)
    return { success: false, error: String(error) }
  }
}

export async function getSessionAcks(sessionId: string) {
  try {
    const response = await fetch(`${SERVER_URL}/api/chunks/${sessionId}`)
    const data = await response.json()
    return data.acks || []
  } catch (error) {
    console.error("Failed to fetch session acks:", error)
    return []
  }
}
