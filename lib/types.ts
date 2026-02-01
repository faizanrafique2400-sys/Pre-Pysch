// Shared types for PrePsych – therapy copilot (Presage + transcription + Ollama)

export interface PresageVitals {
  heartRateBpm: number;
  breathingRateBpm: number;
  hrvMs?: number;
  confidence: number;
  /** Optional time-series for charts (timestamp, value) */
  samples?: { t: number; hr: number; br: number }[];
}

export interface TranscriptResult {
  text: string;
  durationSeconds?: number;
  language?: string;
}

export interface TherapistInsight {
  id: string;
  text: string;
  /** e.g. "topic", "discomfort", "suggestion" */
  category: string;
  /** Whether the therapist has acknowledged/addressed it */
  acknowledged: boolean;
  createdAt: string;
}

export interface ProcessSession {
  sessionId: string;
  videoUrl?: string;
  transcript?: TranscriptResult;
  vitals?: PresageVitals;
  insights: TherapistInsight[];
}
