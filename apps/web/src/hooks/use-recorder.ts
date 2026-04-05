"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { OPFSStorage } from "@/lib/opfs-storage"
import { transcriber } from "@/lib/transcriber"
import { uploadChunk, getSessionAcks } from "@/lib/chunk-uploader"

const SAMPLE_RATE = 16000
const BUFFER_SIZE = 4096

export interface WavChunk {
  id: string
  index: number
  blob: Blob
  url: string
  duration: number
  uploadedAt?: number
  verified?: boolean
  bucketKey?: string
  transcript?: string
  uploadStatus?: "pending" | "uploading" | "uploaded" | "failed"
}

export interface ChunkMetadata {
  id: string
  index: number
  sessionId: string
  duration: number
  transcript?: string
  status: "pending" | "uploading" | "uploaded" | "failed"
}

export type RecorderStatus = "idle" | "requesting" | "recording" | "paused"

interface UseRecorderOptions {
  chunkDuration?: number
  deviceId?: string
  onChunk?: (chunk: WavChunk) => void | Promise<void>
}

function encodeWav(samples: Float32Array, sampleRate: number): Blob {
  const buffer = new ArrayBuffer(44 + samples.length * 2)
  const view = new DataView(buffer)

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i))
    }
  }

  writeStr(0, "RIFF")
  view.setUint32(4, 36 + samples.length * 2, true)
  writeStr(8, "WAVE")
  writeStr(12, "fmt ")
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 1, true)
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * 2, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  writeStr(36, "data")
  view.setUint32(40, samples.length * 2, true)

  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]))
    view.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true)
  }

  return new Blob([buffer], { type: "audio/wav" })
}

function resample(input: Float32Array, fromRate: number, toRate: number): Float32Array {
  if (fromRate === toRate) return input
  const ratio = fromRate / toRate
  const length = Math.round(input.length / ratio)
  const output = new Float32Array(length)
  for (let i = 0; i < length; i++) {
    const srcIndex = i * ratio
    const low = Math.floor(srcIndex)
    const high = Math.min(low + 1, input.length - 1)
    const frac = srcIndex - low
    output[i] = input[low] * (1 - frac) + input[high] * frac
  }
  return output
}

export function useRecorder(options: UseRecorderOptions = {}) {
  const { chunkDuration = 5, deviceId, onChunk } = options

  const [status, setStatus] = useState<RecorderStatus>("idle")
  const [chunks, setChunks] = useState<WavChunk[]>([])
  const [elapsed, setElapsed] = useState(0)
  const [stream, setStream] = useState<MediaStream | null>(null)
  const [sessionId, setSessionId] = useState<string | null>(null)
  const [liveTranscript, setLiveTranscript] = useState("")

  const streamRef = useRef<MediaStream | null>(null)
  const audioCtxRef = useRef<AudioContext | null>(null)
  const processorRef = useRef<ScriptProcessorNode | null>(null)
  const samplesRef = useRef<Float32Array[]>([])
  const sampleCountRef = useRef(0)
  const chunkIndexRef = useRef(0)
  const chunkThreshold = SAMPLE_RATE * chunkDuration
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const startTimeRef = useRef(0)
  const pausedElapsedRef = useRef(0)
  const statusRef = useRef<RecorderStatus>("idle")
  const storageRef = useRef<OPFSStorage | null>(null)
  const sessionIdRef = useRef<string | null>(null)
  const isSyncingRef = useRef(false)

  statusRef.current = status

  const processChunk = useCallback(async (merged: Float32Array) => {
    const blob = encodeWav(merged, SAMPLE_RATE)
    const url = URL.createObjectURL(blob)
    const index = chunkIndexRef.current++
    const id = crypto.randomUUID()

    // Flush the live transcript for this chunk boundary
    const transcript = transcriber.flushForChunk()
    console.log(`🎤 Chunk ${index} transcript: "${transcript}"`);

    const chunk: WavChunk = {
      id,
      index,
      blob,
      url,
      duration: merged.length / SAMPLE_RATE,
      uploadedAt: Date.now(),
      transcript: transcript || undefined,
      uploadStatus: "pending",
    }

    setChunks((prev) => [...prev, chunk])
    setLiveTranscript("")
    
    // Save Audio to OPFS (durable buffer)
    if (storageRef.current) {
      try {
        await storageRef.current.saveChunk(index, blob)
      } catch (err) {
        console.error("Failed to save audio to OPFS:", err)
      }
    }

    // Save Transcript to OPFS
    if (storageRef.current && transcript) {
      try {
        await storageRef.current.saveTranscript(index, transcript)
      } catch (err) {
        console.error("Failed to save transcript to OPFS:", err)
      }
    }

    // Step 3: Upload to server bucket
    const currentSessionId = sessionIdRef.current
    if (currentSessionId) {
      setChunks((prev) =>
        prev.map(c => c.id === id ? { ...c, uploadStatus: "uploading" } : c)
      )

      const result = await uploadChunk(
        id,
        currentSessionId,
        index,
        blob,
        merged.length / SAMPLE_RATE,
        transcript,
      )

      setChunks((prev) =>
        prev.map(c => c.id === id ? { ...c, uploadStatus: result.success ? "uploaded" : "failed" } : c)
      )

      if (result.success) {
        console.log(`☁️ Chunk ${index} uploaded: ${result.bucketKey}`)
      } else {
        console.error(`❌ Chunk ${index} upload failed: ${result.error}`)
      }
    }

    onChunk?.(chunk)

    // Trigger sync
    syncChunks()
  }, [onChunk])

  // Step 3 & 4: Reliability Sync
  const syncChunks = useCallback(async () => {
    if (isSyncingRef.current || !storageRef.current || !sessionIdRef.current) return
    isSyncingRef.current = true

    try {
      // 1. Get all chunks from OPFS
      const opfsChunks = await storageRef.current.getChunks()
      
      // 2. Get status from DB (Step 4 check)
      const serverAcks = await getSessionAcks(sessionIdRef.current)
      const ackIndices = new Set(serverAcks.map((a: any) => a.chunkIndex))

      // 3. Process each chunk
      for (const opfsChunk of opfsChunks) {
        const index = parseInt(opfsChunk.name.split('_')[1])
        
        // If already acknowledged (Step 4 success), skip
        if (ackIndices.has(index)) {
          setChunks(prev => prev.map(c => 
            c.index === index ? { ...c, uploadStatus: "uploaded" as const } : c
          ))
          continue
        }

        // If not in DB, we need to upload (Step 3 & 4)
        console.log(`🔄 Syncing missing chunk ${index} to bucket/DB...`)
        
        setChunks(prev => prev.map(c => 
          c.index === index ? { ...c, uploadStatus: "uploading" as const } : c
        ))

        // Get transcript if exists
        let transcript: string | undefined
        try {
          const files = await storageRef.current.getChunks()
          const tFile = files.find(f => f.name === `chunk_${index}.txt`)
          if (tFile) {
            transcript = await tFile.blob.text()
          }
        } catch (e) {
          console.warn(`Failed to read transcript for chunk ${index}`)
        }

        const id = crypto.randomUUID() // Using new UUID for retry to be safe
        const result = await uploadChunk(
          id,
          sessionIdRef.current,
          index,
          opfsChunk.blob,
          5, // Approximate — we could store actual duration in another file if needed
          transcript
        )

        setChunks(prev => prev.map(c => 
          c.index === index ? { 
            ...c, 
            uploadStatus: result.success ? "uploaded" as const : "failed" as const 
          } : c
        ))
      }
    } catch (err) {
      console.error("Sync failed:", err)
    } finally {
      isSyncingRef.current = false
    }
  }, [])

  const flushChunk = useCallback(async () => {
    if (samplesRef.current.length === 0) return

    const totalLen = samplesRef.current.reduce((n, b) => n + b.length, 0)
    const merged = new Float32Array(totalLen)
    let offset = 0
    for (const buf of samplesRef.current) {
      merged.set(buf, offset)
      offset += buf.length
    }
    samplesRef.current = []
    sampleCountRef.current = 0

    await processChunk(merged)
  }, [processChunk])

  const start = useCallback(async () => {
    if (statusRef.current === "recording") return

    setStatus("requesting")
    try {
      const mediaStream = await navigator.mediaDevices.getUserMedia({
        audio: deviceId
          ? { deviceId: { exact: deviceId }, echoCancellation: true, noiseSuppression: true }
          : { echoCancellation: true, noiseSuppression: true },
      })

      const currentSessionId = `session-${Date.now()}`
      const storage = new OPFSStorage(currentSessionId)
      await storage.init()
      storageRef.current = storage
      sessionIdRef.current = currentSessionId
      setSessionId(currentSessionId)

      // Start the Web Speech API transcriber for real-time text
      transcriber.start((text) => {
        setLiveTranscript(text)
      })

      const audioCtx = new AudioContext()
      const source = audioCtx.createMediaStreamSource(mediaStream)
      const processor = audioCtx.createScriptProcessor(BUFFER_SIZE, 1, 1)
      const nativeSampleRate = audioCtx.sampleRate

      processor.onaudioprocess = async (e) => {
        if (statusRef.current !== "recording") return

        const input = e.inputBuffer.getChannelData(0)
        const resampled = resample(new Float32Array(input), nativeSampleRate, SAMPLE_RATE)

        samplesRef.current.push(resampled)
        sampleCountRef.current += resampled.length

        if (sampleCountRef.current >= chunkThreshold) {
          const totalLen = samplesRef.current.reduce((n, b) => n + b.length, 0)
          const merged = new Float32Array(totalLen)
          let off = 0
          for (const buf of samplesRef.current) {
            merged.set(buf, off)
            off += buf.length
          }
          samplesRef.current = []
          sampleCountRef.current = 0

          processChunk(merged)
        }
      }

      source.connect(processor)
      processor.connect(audioCtx.destination)

      streamRef.current = mediaStream
      audioCtxRef.current = audioCtx
      processorRef.current = processor
      setStream(mediaStream)

      samplesRef.current = []
      sampleCountRef.current = 0
      chunkIndexRef.current = 0
      pausedElapsedRef.current = 0
      startTimeRef.current = Date.now()
      setElapsed(0)
      setStatus("recording")

      timerRef.current = setInterval(() => {
        if (statusRef.current === "recording") {
          setElapsed(
            pausedElapsedRef.current + (Date.now() - startTimeRef.current) / 1000
          )
        }
      }, 100)
    } catch (err) {
      console.error("Failed to start recorder:", err)
      setStatus("idle")
    }
  }, [deviceId, chunkThreshold, processChunk])

  const stop = useCallback(() => {
    // Stop the transcriber and get any remaining text
    transcriber.stop()
    flushChunk()

    processorRef.current?.disconnect()
    streamRef.current?.getTracks().forEach((t) => t.stop())
    if (audioCtxRef.current?.state !== "closed") {
      audioCtxRef.current?.close()
    }
    if (timerRef.current) clearInterval(timerRef.current)

    processorRef.current = null
    audioCtxRef.current = null
    streamRef.current = null
    setStream(null)
    setLiveTranscript("")
    setStatus("idle")
  }, [flushChunk])

  const pause = useCallback(() => {
    if (statusRef.current !== "recording") return
    pausedElapsedRef.current += (Date.now() - startTimeRef.current) / 1000
    setStatus("paused")
  }, [])

  const resume = useCallback(() => {
    if (statusRef.current !== "paused") return
    startTimeRef.current = Date.now()
    setStatus("recording")
  }, [])

  const clearChunks = useCallback(async () => {
    for (const c of chunks) URL.revokeObjectURL(c.url)
    setChunks([])
    if (storageRef.current) {
      await storageRef.current.clearSession()
    }
  }, [chunks])

  // cleanup on unmount
  useEffect(() => {
    return () => {
      processorRef.current?.disconnect()
      streamRef.current?.getTracks().forEach((t) => t.stop())
      if (audioCtxRef.current?.state !== "closed") {
        audioCtxRef.current?.close()
      }
      if (timerRef.current) clearInterval(timerRef.current)
    }
  }, [])

  return { status, start, stop, pause, resume, chunks, elapsed, stream, clearChunks, liveTranscript }
}
