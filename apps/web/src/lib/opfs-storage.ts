/**
 * Origin Private File System (OPFS) Storage Utility
 * Provides a reliable, disk-persistent way to store audio chunks
 */

export interface OPFSChunk {
  name: string
  blob: Blob
  timestamp: number
}

export class OPFSStorage {
  private root: FileSystemDirectoryHandle | null = null
  private sessionDir: FileSystemDirectoryHandle | null = null

  constructor(private sessionName: string) {}

  async init() {
    try {
      this.root = await navigator.storage.getDirectory()
      this.sessionDir = await this.root.getDirectoryHandle(this.sessionName, { create: true })
      return true
    } catch (error) {
      console.error("Failed to initialize OPFS storage:", error)
      return false
    }
  }

  static async listSessions(): Promise<string[]> {
    const root = await navigator.storage.getDirectory()
    const sessions: string[] = []
    // @ts-expect-error - entries() is newer API
    for await (const [name, handle] of root.entries()) {
      if (handle.kind === 'directory' && name.startsWith('session-')) {
        sessions.push(name)
      }
    }
    return sessions
  }

  async saveChunk(index: number, blob: Blob) {
    if (!this.sessionDir) throw new Error("Storage not initialized")

    const fileName = `chunk_${index}.wav`
    const fileHandle = await this.sessionDir.getFileHandle(fileName, { create: true })
    const writable = await fileHandle.createWritable()
    await writable.write(blob)
    await writable.close()

    return fileName
  }

  async saveTranscript(index: number, text: string) {
    if (!this.sessionDir) throw new Error("Storage not initialized")

    const fileName = `chunk_${index}.txt`
    const fileHandle = await this.sessionDir.getFileHandle(fileName, { create: true })
    const writable = await fileHandle.createWritable()
    await writable.write(text)
    await writable.close()

    return fileName
  }

  async getChunks(): Promise<OPFSChunk[]> {
    if (!this.sessionDir) throw new Error("Storage not initialized")

    const chunks: OPFSChunk[] = []
    // @ts-expect-error - entries() is a newer API
    for await (const [name, handle] of this.sessionDir.entries()) {
      if (handle.kind === 'file' && name.startsWith('chunk_')) {
        const file = await handle.getFile()
        chunks.push({
          name,
          blob: file,
          timestamp: file.lastModified
        })
      }
    }

    // Sort by name (index)
    return chunks.sort((a, b) => {
      const idxA = parseInt(a.name.split('_')[1])
      const idxB = parseInt(b.name.split('_')[1])
      return idxA - idxB
    })
  }

  async clearSession() {
    if (!this.root || !this.sessionName) return
    try {
      await this.root.removeEntry(this.sessionName, { recursive: true })
    } catch (e) {
      // Ignore errors if directory doesn't exist
    }
  }
}
