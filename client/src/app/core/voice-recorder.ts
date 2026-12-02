import { signal } from '@angular/core';

/** Filename prefix that marks an attachment as recorded here rather than an uploaded audio file. */
export const VOICE_NOTE_PREFIX = 'voice-note-';
const MAX_SECONDS = 10 * 60;

/** One microphone recording at a time, handed back as a File ready for the chat upload. */
export class VoiceRecorder {
  readonly recording = signal(false);
  readonly seconds = signal(0);

  private recorder: MediaRecorder | null = null;
  private timer: ReturnType<typeof setInterval> | undefined;
  private chunks: Blob[] = [];
  /** Bumped by cancel(), so a permission prompt answered late doesn't start recording. */
  private session = 0;
  private starting = false;

  /** `onLimit` fires once the recording reaches its maximum length. Throws if the mic is unavailable. */
  async start(onLimit: () => void): Promise<void> {
    if (this.starting || this.recorder) return;
    this.starting = true;
    const session = this.session;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (session !== this.session) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      this.chunks = [];
      this.recorder = new MediaRecorder(stream);
      this.recorder.ondataavailable = (e) => this.chunks.push(e.data);
      this.recorder.start();
      this.seconds.set(0);
      this.recording.set(true);
      const startedAt = Date.now();
      this.timer = setInterval(() => {
        this.seconds.set(Math.floor((Date.now() - startedAt) / 1000));
        if (this.seconds() >= MAX_SECONDS) onLimit();
      }, 500);
    } finally {
      this.starting = false;
    }
  }

  /** Ends the recording and returns it, or null if there was nothing to keep. */
  stop(): Promise<File | null> {
    const recorder = this.recorder;
    if (!recorder) return Promise.resolve(null);
    this.release();

    return new Promise((resolve) => {
      recorder.onstop = () => {
        recorder.stream.getTracks().forEach((t) => t.stop());
        // Drop the codec suffix: "audio/webm;codecs=opus" -> "audio/webm".
        const type = recorder.mimeType.split(';')[0] || 'audio/webm';
        const extension = type === 'audio/mp4' ? 'm4a' : type.split('/')[1];
        const blob = new Blob(this.chunks, { type });
        resolve(blob.size ? new File([blob], `${VOICE_NOTE_PREFIX}${Date.now()}.${extension}`, { type }) : null);
      };
      recorder.stop();
    });
  }

  cancel(): void {
    this.session++;
    void this.stop();
  }

  private release(): void {
    clearInterval(this.timer);
    this.recorder = null;
    this.recording.set(false);
  }
}
