/**
 * Transcriber using the browser's built-in Web Speech API
 * - Zero dependencies, zero cost, built into Chrome/Edge
 * - Real-time transcription as you speak
 * - Works alongside the chunking pipeline
 */

type TranscriptCallback = (text: string, chunkIndex: number) => void

class Transcriber {
  private recognition: SpeechRecognition | null = null
  private isRunning = false
  private currentTranscript = ""
  private onResult: TranscriptCallback | null = null
  private chunkIndex = 0

  async init() {
    // Web Speech API is synchronous — no init needed
  }

  start(onResult: TranscriptCallback) {
    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition
    if (!SpeechRecognition) {
      console.error("Web Speech API not supported in this browser")
      return
    }

    this.onResult = onResult
    this.chunkIndex = 0

    const recognition = new SpeechRecognition()
    recognition.continuous = true
    recognition.interimResults = true
    recognition.lang = "en-US"

    recognition.onresult = (event: SpeechRecognitionEvent) => {
      let interim = ""
      let final = ""

      for (let i = event.resultIndex; i < event.results.length; i++) {
        const result = event.results[i]
        if (result.isFinal) {
          final += result[0].transcript
        } else {
          interim += result[0].transcript
        }
      }

      if (final) {
        this.currentTranscript += final
      }

      // Current full transcript (final + interim)
      const fullText = (this.currentTranscript + interim).trim()
      if (fullText && this.onResult) {
        this.onResult(fullText, this.chunkIndex)
      }
    }

    recognition.onerror = (event: SpeechRecognitionErrorEvent) => {
      console.error("Speech recognition error:", event.error)
      // Auto-restart on recoverable errors
      if (event.error === "network" || event.error === "aborted") {
        setTimeout(() => {
          if (this.isRunning) {
            recognition.start()
          }
        }, 500)
      }
    }

    recognition.onend = () => {
      // Auto-restart if still supposed to be running
      if (this.isRunning) {
        try {
          recognition.start()
        } catch {
          // Ignore — may already be started
        }
      }
    }

    this.recognition = recognition
    this.isRunning = true
    recognition.start()
  }

  /** Call this when a chunk boundary is hit to start fresh transcript for next chunk */
  flushForChunk(): string {
    const text = this.currentTranscript.trim()
    this.currentTranscript = ""
    this.chunkIndex++
    return text
  }

  stop(): string {
    this.isRunning = false
    if (this.recognition) {
      this.recognition.stop()
      this.recognition = null
    }
    const text = this.currentTranscript.trim()
    this.currentTranscript = ""
    return text
  }

  /** Dummy method for compatibility — not needed for Web Speech API */
  async transcribe(_blob: Blob): Promise<string> {
    // Web Speech API works in real-time, not on blobs
    // Return the current accumulated transcript and flush
    return this.flushForChunk()
  }
}

export const transcriber = new Transcriber()
