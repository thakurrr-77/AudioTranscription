"use client"

import { useCallback, useRef, useState, useMemo } from "react"
import { Download, Mic, Pause, Play, Square, Trash2, Waves } from "lucide-react"

import { Button } from "@my-better-t-app/ui/components/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@my-better-t-app/ui/components/card"
import { Input } from "@my-better-t-app/ui/components/input"
import { LiveWaveform } from "@/components/ui/live-waveform"
import { useRecorder, type WavChunk } from "@/hooks/use-recorder"

function formatTime(seconds: number) {
  const m = Math.floor(seconds / 60)
  const s = Math.floor(seconds % 60)
  const ms = Math.floor((seconds % 1) * 10)
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}.${ms}`
}

function formatDuration(seconds: number) {
  return `${seconds.toFixed(1)}s`
}

function ChunkRow({ chunk, index }: { chunk: WavChunk; index: number }) {
  const audioRef = useRef<HTMLAudioElement>(null)
  const [playing, setPlaying] = useState(false)

  const toggle = () => {
    const el = audioRef.current
    if (!el) return
    if (playing) {
      el.pause()
      el.currentTime = 0
      setPlaying(false)
    } else {
      el.play()
      setPlaying(true)
    }
  }

  const download = () => {
    const a = document.createElement("a")
    a.href = chunk.url
    a.download = `chunk-${chunk.index + 1}.wav`
    a.click()
  }

  return (
    <div className="group flex flex-col gap-2 rounded-lg border border-border/50 bg-muted/20 px-4 py-3 transition-all hover:bg-muted/40 hover:shadow-sm">
      <audio
        ref={audioRef}
        src={chunk.url}
        onEnded={() => setPlaying(false)}
        preload="none"
      />
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="flex size-8 items-center justify-center rounded-full bg-primary/10 text-[10px] font-bold text-primary ring-1 ring-primary/20">
            {chunk.index + 1}
          </div>
          <div className="flex flex-col gap-0.5">
            <span className="text-xs font-semibold tabular-nums uppercase tracking-wider text-foreground/80">
              Chunk {chunk.index + 1}
            </span>
            <div className="flex items-center gap-2 text-[10px] text-muted-foreground">
              <span>{formatDuration(chunk.duration)}</span>
              <span className="opacity-50">•</span>
              <span>16kHz PCM</span>
              <span className="opacity-50">•</span>
              {chunk.uploadStatus === "uploaded" && (
                <span className="text-green-500 font-medium">☁️ Synced</span>
              )}
              {chunk.uploadStatus === "uploading" && (
                <span className="text-blue-400 font-medium animate-pulse">⬆ Uploading...</span>
              )}
              {chunk.uploadStatus === "failed" && (
                <span className="text-red-400 font-medium">✗ Failed</span>
              )}
              {chunk.uploadStatus === "pending" && (
                <span className="text-yellow-400 font-medium">⏳ Pending</span>
              )}
              {!chunk.uploadStatus && (
                <span className="text-muted-foreground/40">Local only</span>
              )}
            </div>
          </div>
        </div>
        <div className="flex gap-1 opacity-0 transition-opacity group-hover:opacity-100">
          <Button variant="ghost" size="icon" onClick={toggle} className="size-8 hover:bg-primary/10 hover:text-primary">
            {playing ? <Square className="size-3 fill-current" /> : <Play className="size-3 fill-current" />}
          </Button>
          <Button variant="ghost" size="icon" onClick={download} className="size-8 hover:bg-primary/10 hover:text-primary">
            <Download className="size-3" />
          </Button>
        </div>
      </div>

      {/* Transcript Section */}
      <div className="mt-1 rounded-md bg-background/40 p-2 text-xs leading-relaxed text-foreground/90 ring-1 ring-border/20">
        {chunk.transcript ? (
          <p className="font-medium italic">"{chunk.transcript}"</p>
        ) : (
          <p className="italic text-muted-foreground/60">No speech detected</p>
        )}
      </div>
    </div>
  )
}

export default function RecorderPage() {
  const [deviceId] = useState<string | undefined>()
  const { status, start, stop, pause, resume, chunks, elapsed, stream, clearChunks, liveTranscript } =
    useRecorder({ chunkDuration: 5, deviceId })

  const isRecording = status === "recording"
  const isPaused = status === "paused"
  const isActive = isRecording || isPaused

  const [showSaveModal, setShowSaveModal] = useState(false)
  const [recordingName, setRecordingName] = useState("")

  const handlePrimary = useCallback(() => {
    if (isActive) {
      pause()
      setShowSaveModal(true)
    } else {
      start()
    }
  }, [isActive, pause, start])

  const handleConfirmSave = useCallback(() => {
    setShowSaveModal(false)
    const name = recordingName.trim() || `Recording ${new Date().toLocaleString()}`
    setRecordingName("")
    stop(name)
  }, [recordingName, stop])

  const handleCancelSave = useCallback(() => {
    setShowSaveModal(false)
    resume()
  }, [resume])

  return (
    <div className="container mx-auto flex max-w-2xl flex-col items-center gap-8 px-4 py-12">
      <div className="flex flex-col items-center gap-2 text-center">
        <div className="inline-flex items-center gap-2 rounded-full bg-primary/10 px-3 py-1 text-xs font-medium text-primary ring-1 ring-primary/20">
          <Waves className="size-3 animate-pulse" />
          <span>Real-time Audio Chunking</span>
        </div>
        <h1 className="text-4xl font-bold tracking-tight text-foreground">Voice Processor</h1>
        <p className="max-w-md text-sm text-muted-foreground">
          High-fidelity 16kHz PCM recording with automatic 5-second chunking and local buffer management.
        </p>
      </div>

      <Card className="w-full overflow-hidden border-border/50 bg-card/50 backdrop-blur-xl shadow-2xl">
        <CardHeader className="pb-4">
          <div className="flex items-center justify-between">
            <div className="space-y-1">
              <CardTitle className="text-xl">System Status</CardTitle>
              <CardDescription className="flex items-center gap-1.5 capitalize">
                <span className={`size-1.5 rounded-full ${isRecording ? 'bg-red-500 animate-pulse' : isPaused ? 'bg-yellow-500' : 'bg-muted-foreground'}`} />
                {status}
              </CardDescription>
            </div>
            <div className="font-mono text-3xl font-bold tabular-nums tracking-tighter text-primary">
              {formatTime(elapsed)}
            </div>
          </div>
        </CardHeader>

        <CardContent className="flex flex-col gap-8">
          {/* Waveform Visualizer */}
          <div className="relative h-24 overflow-hidden rounded-xl border border-border/50 bg-muted/10 p-1">
            <LiveWaveform
              active={isRecording}
              processing={isPaused}
              stream={stream}
              height={88}
              barWidth={4}
              barGap={2}
              barRadius={4}
              sensitivity={1.5}
              smoothingTimeConstant={0.8}
              fadeEdges
              fadeWidth={48}
              mode="static"
            />
          </div>

          {/* Live Transcript */}
          {isActive && (
            <div className="rounded-xl border border-border/50 bg-muted/10 p-4">
              <div className="mb-2 flex items-center gap-2 text-xs font-medium text-muted-foreground">
                <div className="size-2 animate-pulse rounded-full bg-green-500" />
                Live Transcript
              </div>
              <p className="min-h-[2rem] text-sm leading-relaxed text-foreground/80 italic">
                {liveTranscript || "Listening..."}
              </p>
            </div>
          )}

          {/* Controls */}
          <div className="flex items-center justify-center gap-4">
            <Button
              size="lg"
              variant={isActive ? "destructive" : "default"}
              className={`min-w-[160px] h-14 gap-2 rounded-2xl shadow-lg transition-all active:scale-95 ${!isActive && 'bg-primary hover:bg-primary/90 shadow-primary/20'}`}
              onClick={handlePrimary}
              disabled={status === "requesting"}
            >
              {isActive ? (
                <>
                  <Square className="size-5" />
                  Stop Recording
                </>
              ) : (
                <>
                  <Mic className="size-5" />
                  {status === "requesting" ? "Connecting..." : "Start Record"}
                </>
              )}
            </Button>

            {isActive && (
              <Button
                size="lg"
                variant="outline"
                className="size-[56px] rounded-2xl border-2 hover:bg-muted/50 active:scale-95"
                onClick={isPaused ? resume : pause}
              >
                {isPaused ? (
                  <Play className="size-6 fill-current" />
                ) : (
                  <Pause className="size-6 fill-current" />
                )}
              </Button>
            )}
          </div>
        </CardContent>
      </Card>

      {/* Chunks List */}
      <div className="grid w-full gap-4">
        <div className="flex items-center justify-between px-1">
          <h2 className="flex items-center gap-2 font-semibold">
            Recorded Chunks
            {chunks.length > 0 && (
              <span className="rounded-full bg-muted px-2 py-0.5 text-[10px] text-muted-foreground">
                {chunks.length}
              </span>
            )}
          </h2>
          {chunks.length > 0 && (
            <Button
              variant="ghost"
              size="sm"
              className="h-8 gap-1.5 text-xs text-destructive hover:bg-destructive/10"
              onClick={clearChunks}
            >
              <Trash2 className="size-3.5" />
              Clear Dataset
            </Button>
          )}
        </div>

        {chunks.length > 0 ? (
          <div className="flex flex-col gap-2">
            {chunks.slice().reverse().map((chunk) => (
              <ChunkRow key={chunk.id} chunk={chunk} index={chunk.index} />
            ))}
          </div>
        ) : (
          <div className="flex flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-border/60 py-12 text-center">
            <div className="rounded-full bg-muted/30 p-3">
              <Waves className="size-6 text-muted-foreground/40" />
            </div>
            <p className="text-sm text-muted-foreground">No audio chunks captured yet.</p>
          </div>
        )}
      </div>

      {showSaveModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-background/80 backdrop-blur-sm">
          <Card className="w-full max-w-sm shadow-2xl border-border/50 animate-in fade-in zoom-in-95 duration-200">
            <CardHeader>
              <CardTitle>Save Recording</CardTitle>
              <CardDescription>Enter a name for your transcription session.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="space-y-2">
                <label htmlFor="recordingName" className="text-sm font-medium leading-none">Recording Name</label>
                <Input
                  id="recordingName"
                  placeholder="e.g. Sync Meeting"
                  value={recordingName}
                  onChange={(e) => setRecordingName(e.target.value)}
                  autoFocus
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') handleConfirmSave()
                    if (e.key === 'Escape') handleCancelSave()
                  }}
                />
              </div>
            </CardContent>
            <div className="flex items-center p-6 pt-0 gap-2 justify-end">
              <Button variant="outline" onClick={handleCancelSave}>Resume</Button>
              <Button onClick={handleConfirmSave}>Save & Stop</Button>
            </div>
          </Card>
        </div>
      )}
    </div>
  )
}
