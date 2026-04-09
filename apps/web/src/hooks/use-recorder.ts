"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { OPFSStorage } from "@/lib/opfs-storage"
import { transcriber } from "@/lib/transcriber"
import { uploadChunk, getRecordingAcks, finalizeRecording as finalizeSessionUpload } from "@/lib/chunk-uploader"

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
  recordingId: string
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
  const [recordingId, setRecordingId] = useState<string | null>(null)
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
  const recordingIdRef = useRef<string | null>(null)
  const isSyncingRef = useRef(false)
  const fullTranscriptRef = useRef("")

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

    // Append to in-memory full transcript
    if (transcript) {
      fullTranscriptRef.current += (fullTranscriptRef.current ? " " : "") + transcript
    }

    onChunk?.(chunk)

    // Fire upload immediately
    if (recordingIdRef.current) {
      setChunks((prev) => prev.map(c => c.id === id ? { ...c, uploadStatus: "uploading" } : c))
      try {
        const uploadRes = await uploadChunk(id, recordingIdRef.current, index, blob, chunk.duration, transcript)
        if (uploadRes.success) {
          // Delete from OPFS upon successful upload
          if (storageRef.current) {
            await storageRef.current.deleteChunk(index)
          }
          setChunks((prev) => prev.map(c => c.id === id ? { ...c, uploadStatus: "uploaded", bucketKey: uploadRes.bucketKey } : c))
        } else {
          setChunks((prev) => prev.map(c => c.id === id ? { ...c, uploadStatus: "failed" } : c))
        }
      } catch (err) {
        setChunks((prev) => prev.map(c => c.id === id ? { ...c, uploadStatus: "failed" } : c))
      }
    }
  }, [onChunk])

  const finalizeRecording = useCallback(async (recordingName?: string) => {
    if (!storageRef.current || !recordingIdRef.current) return
    
    console.log(`🏁 Finalizing recording ${recordingIdRef.current}...`)
    
    try {
      // We process OPFS files to retry any un-synced chunks and collect transcript
      const opfsChunks = await storageRef.current.getChunks()
      
      const wavChunks = opfsChunks.filter(f => f.name.endsWith('.wav'))
      for (const wChunk of wavChunks) {
        const match = wChunk.name.match(/chunk_(\d+)\.wav/)
        if (match) {
          const idx = parseInt(match[1])
          const tChunk = opfsChunks.find(f => f.name === `chunk_${idx}.txt`)
          const text = tChunk ? await tChunk.blob.text() : undefined
          
          console.log(`♻️ Syncing un-uploaded chunk ${idx} from OPFS...`)
          try {
            const res = await uploadChunk(crypto.randomUUID(), recordingIdRef.current, idx, wChunk.blob, 5, text)
            if (res.success) {
              await storageRef.current.deleteChunk(idx) // Del only wav
            }
          } catch (e) {
            console.error("Failed chunk sync:", e)
          }
        }
      }

      // Rebuild the full transcript robustly from all .txt files
      let fullTranscript = ""
      const sortedTxt = opfsChunks
        .filter(f => f.name.endsWith('.txt'))
        .sort((a, b) => parseInt(a.name.split('_')[1]) - parseInt(b.name.split('_')[1]))
      
      for (const tFile of sortedTxt) {
        const text = await tFile.blob.text()
        if (text) fullTranscript += (fullTranscript ? " " : "") + text
      }
      
      // Fallback: use memory transcript if OPFS somehow didn't yield text
      if (!fullTranscript) fullTranscript = fullTranscriptRef.current
      
      // We calculate total duration from recorder timing
      const totalDuration = pausedElapsedRef.current + (Date.now() - startTimeRef.current) / 1000

      // One single upload to the server for final session
      const result = await finalizeSessionUpload(
        recordingIdRef.current,
        totalDuration,
        fullTranscript,
        recordingName
      )

      if (result.success) {
        console.log(`✅ Recording ${recordingIdRef.current} finalized:`, result.bucketKey)
      } else {
        console.error(`❌ Recording ${recordingIdRef.current} finalization failed:`, result.error)
      }
    } catch (err) {
      console.error("Failed to finalize session:", err)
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

      const currentRecordingId = `recording-${Date.now()}`
      const storage = new OPFSStorage(currentRecordingId)
      await storage.init()
      storageRef.current = storage
      recordingIdRef.current = currentRecordingId
      setRecordingId(currentRecordingId)
      
      // Clear previous states when starting a new recording
      setChunks([])
      fullTranscriptRef.current = ""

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

  const stop = useCallback(async (name?: string) => {
    // Stop the transcriber and get any remaining text
    transcriber.stop()
    await flushChunk()

    // Finalize the whole session to the server
    await finalizeRecording(name)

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
  }, [flushChunk, finalizeRecording])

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
      await storageRef.current.clearRecording()
    }
  }, [chunks])

  const syncOldRecording = useCallback(async (pastRecordingId: string, recordingName?: string) => {
    const storage = new OPFSStorage(pastRecordingId)
    const initRes = await storage.init()
    if (!initRes) return false
    
    const opfsChunks = await storage.getChunks()
    
    // Sync all un-uploaded wavs
    const wavChunks = opfsChunks.filter(f => f.name.endsWith('.wav'))
    for (const wChunk of wavChunks) {
      const match = wChunk.name.match(/chunk_(\d+)\.wav/)
      if (match) {
        const idx = parseInt(match[1])
        const tChunk = opfsChunks.find(f => f.name === `chunk_${idx}.txt`)
        const text = tChunk ? await tChunk.blob.text() : undefined
        try {
          const res = await uploadChunk(crypto.randomUUID(), pastRecordingId, idx, wChunk.blob, 5, text)
          if (res.success) await storage.deleteChunk(idx)
        } catch (e) {}
      }
    }

    // Rebuild transcript
    let transcript = ""
    const sortedTxt = await storage.getChunks() // Refresh to be safe, though not needed since txt aren't deleted
    for (const file of sortedTxt.filter(f => f.name.endsWith('.txt')).sort((a, b) => parseInt(a.name.split('_')[1]) - parseInt(b.name.split('_')[1]))) {
      const text = await file.blob.text()
      if (text) transcript += (transcript ? " " : "") + text
    }

    const duration = wavChunks.length * 5 || 5

    // Force finalize over API
    const result = await finalizeSessionUpload(pastRecordingId, duration, transcript, recordingName)
    if (result.success) {
      await storage.clearRecording() // Wipe entirely now that session is synced
      return true
    }
    return false
  }, [])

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

  return { status, start, stop, pause, resume, chunks, elapsed, stream, clearChunks, liveTranscript, recordingId, syncOldRecording }
}
