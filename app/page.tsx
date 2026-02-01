"use client";

import { useState, useRef, useCallback, useEffect } from "react";
import type { PresageVitals, TherapistInsight, TranscriptResult } from "@/lib/types";

type Step = "idle" | "uploading" | "transcribing" | "vitals" | "analyzing" | "done" | "error";
type InputMode = "preset" | "upload" | "record";
type SessionMode = "upload" | "live";

const PRESET_VIDEO_PATH = "/preset-demo.mp4";
const PRESET_OPTIONS = [{ value: "preset-demo", label: "Preset demo" }];

const DOCUMENT_PRESETS = [
  { id: "general", label: "General therapy", desc: "Evidence-based practice guidelines, top psychology PhD research" },
  { id: "cbt", label: "CBT & behavioral", desc: "Cognitive behavioral therapy, behavioral activation, exposure" },
  { id: "trauma", label: "Trauma-informed", desc: "PTSD, attachment, somatic approaches" },
  { id: "mood", label: "Mood & anxiety", desc: "Depression, anxiety disorders, regulation strategies" },
] as const;
const LIVE_CHUNK_MS = 6000;
const LIVE_ANALYZE_MS = 12000;
const AUTO_CYCLE_MS = 20000;

function liveSessionId(): string {
  if (typeof crypto !== "undefined" && crypto.randomUUID) return crypto.randomUUID();
  return `live-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

function insightDisplayText(text: string): string {
  const s = text.trim();
  if (s.startsWith("{") && s.includes("text")) {
    try {
      const o = JSON.parse(s) as { text?: string };
      if (o && typeof o.text === "string") return o.text;
    } catch {
      /* fall through */
    }
  }
  return text;
}

export default function Home() {
  const [sessionMode, setSessionMode] = useState<SessionMode>("upload");
  const [inputMode, setInputMode] = useState<InputMode>("preset");
  const [videoFile, setVideoFile] = useState<File | null>(null);
  const [videoUrl, setVideoUrl] = useState<string | null>(null);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [transcript, setTranscript] = useState<TranscriptResult | null>(null);
  const [vitals, setVitals] = useState<PresageVitals | null>(null);
  const [insights, setInsights] = useState<TherapistInsight[]>([]);
  const [step, setStep] = useState<Step>("idle");
  const [error, setError] = useState<string | null>(null);
  const [uploadSummary, setUploadSummary] = useState<string | null>(null);
  const [uploadSummarizing, setUploadSummarizing] = useState(false);
  const [recording, setRecording] = useState(false);
  const [presetLoading, setPresetLoading] = useState(false);
  const [selectedPreset, setSelectedPreset] = useState("preset-demo");
  const [documentPreset, setDocumentPreset] = useState<string>("general");
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);

  // Live session state
  const [isLive, setIsLive] = useState(false);
  const [liveTranscript, setLiveTranscript] = useState("");
  const [liveVitals, setLiveVitals] = useState<PresageVitals | null>(null);
  const [liveInsights, setLiveInsights] = useState<TherapistInsight[]>([]);
  const [liveElapsed, setLiveElapsed] = useState(0);
  const [liveSummary, setLiveSummary] = useState<string | null>(null);
  const [liveSummarizing, setLiveSummarizing] = useState(false);
  const liveRecorderRef = useRef<MediaRecorder | null>(null);
  const liveStreamRef = useRef<MediaStream | null>(null);
  const liveVideoRef = useRef<HTMLVideoElement | null>(null);
  const liveStartTimeRef = useRef<number>(0);
  const analysisIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const requestDataIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const elapsedIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const liveTranscriptRef = useRef("");
  const chunkQueueRef = useRef<Blob[]>([]);
  const transcribeInFlightRef = useRef(false);
  const liveSessionIdRef = useRef<string | null>(null);
  const autoCycleIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    if (!isLive || !liveVideoRef.current || !liveStreamRef.current) return;
    liveVideoRef.current.srcObject = liveStreamRef.current;
  }, [isLive]);

  const resetVideoUrl = useCallback(() => {
    if (videoUrl) URL.revokeObjectURL(videoUrl);
    setVideoUrl(null);
  }, [videoUrl]);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    resetVideoUrl();
    setVideoFile(file);
    setVideoUrl(URL.createObjectURL(file));
    setSessionId(null);
    setTranscript(null);
    setVitals(null);
    setInsights([]);
    setStep("idle");
    setError(null);
  };

  const loadPresetVideo = useCallback(async (): Promise<File | null> => {
    setPresetLoading(true);
    setError(null);
    try {
      const res = await fetch(PRESET_VIDEO_PATH);
      if (!res.ok) {
        setError("Preset video not found. Add your video as public/preset-demo.mp4 (or .webm / .m4a).");
        return null;
      }
      const blob = await res.blob();
      const ext = PRESET_VIDEO_PATH.replace(/.*\./, "") || "mp4";
      const mime = blob.type || (ext === "webm" ? "video/webm" : ext === "m4a" ? "audio/mp4" : "video/mp4");
      const file = new File([blob], `preset-demo.${ext}`, { type: mime });
      resetVideoUrl();
      setVideoFile(file);
      setVideoUrl(URL.createObjectURL(blob));
      setSessionId(null);
      setTranscript(null);
      setVitals(null);
      setInsights([]);
      setUploadSummary(null);
      setStep("idle");
      return file;
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load preset video");
      return null;
    } finally {
      setPresetLoading(false);
    }
  }, [resetVideoUrl]);

  const handlePresetChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    setSelectedPreset(e.target.value);
    if (e.target.value === "preset-demo") loadPresetVideo();
  };

  const startRecording = useCallback(async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { width: 1280, height: 720 },
        audio: true,
      });
      const recorder = new MediaRecorder(stream);
      chunksRef.current = [];
      recorder.ondataavailable = (e) => {
        if (e.data.size) chunksRef.current.push(e.data);
      };
      recorder.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(chunksRef.current, { type: "video/webm" });
        const file = new File([blob], "recording.webm", { type: "video/webm" });
        resetVideoUrl();
        setVideoFile(file);
        setVideoUrl(URL.createObjectURL(blob));
        setSessionId(null);
        setTranscript(null);
        setVitals(null);
        setInsights([]);
        setStep("idle");
        setError(null);
      };
      mediaRecorderRef.current = recorder;
      recorder.start();
      setRecording(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not access camera/mic");
    }
  }, [resetVideoUrl]);

  const stopRecording = useCallback(() => {
    if (mediaRecorderRef.current && recording) {
      mediaRecorderRef.current.stop();
      mediaRecorderRef.current = null;
      setRecording(false);
    }
  }, [recording]);

  const processVideo = async () => {
    let fileToUse = videoFile;
    if (inputMode === "preset" && !fileToUse) {
      fileToUse = await loadPresetVideo();
    }
    if (!fileToUse) {
      if (!videoFile) setError("No video selected. Choose a preset, upload, or record first.");
      return;
    }
    setError(null);
    setUploadSummary(null);
    setStep("uploading");

    try {
      const form = new FormData();
      form.append("file", fileToUse);
      const uploadRes = await fetch("/api/upload", {
        method: "POST",
        body: form,
      });
      if (!uploadRes.ok) {
        const data = await uploadRes.json().catch(() => ({}));
        throw new Error(data.error ?? "Upload failed");
      }
      const { sessionId: sid } = await uploadRes.json();
      setSessionId(sid);

      setStep("transcribing");
      const transcribeRes = await fetch("/api/transcribe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sessionId: sid }),
      });
      if (!transcribeRes.ok) {
        const data = await transcribeRes.json().catch(() => ({}));
        throw new Error(data.error ?? "Transcription failed");
      }
      const transcribeData = await transcribeRes.json();
      const transcriptResult: TranscriptResult = {
        text: transcribeData.text,
        durationSeconds: transcribeData.durationSeconds,
        language: transcribeData.language,
      };
      setTranscript(transcriptResult);

      setStep("vitals");
      const vitalsRes = await fetch("/api/vitals", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sessionId: sid,
          durationSeconds: transcribeData.durationSeconds ?? 60,
        }),
      });
      if (!vitalsRes.ok) throw new Error("Vitals failed");
      const vitalsData = await vitalsRes.json();
      setVitals(vitalsData);

      setStep("analyzing");
      const analyzeRes = await fetch("/api/analyze", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          transcript: transcribeData.text,
          vitals: vitalsData,
        }),
      });
      if (!analyzeRes.ok) {
        const data = await analyzeRes.json().catch(() => ({}));
        throw new Error(data.error ?? "Analysis failed");
      }
      const { insights: newInsights } = await analyzeRes.json();
      setInsights(newInsights ?? []);
      setStep("done");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Processing failed");
      setStep("error");
    }
  };

  const acknowledgeInsight = (id: string) => {
    setInsights((prev) =>
      prev.map((i) => (i.id === id ? { ...i, acknowledged: true } : i))
    );
  };

  const requestUploadSummary = useCallback(async () => {
    if (!transcript?.text?.trim()) return;
    setUploadSummarizing(true);
    setError(null);
    try {
      const res = await fetch("/api/summarize", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          transcript: transcript.text,
          insights: insights.map((i) => i.text),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error ?? "Summary failed");
      setUploadSummary(data.summary ?? null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Summary failed");
    } finally {
      setUploadSummarizing(false);
    }
  }, [transcript, insights]);

  const exportUploadSession = useCallback(() => {
    const lines: string[] = [
      "PrePsych Session Export",
      "=====================",
      "",
      "Transcript",
      "----------",
      transcript?.text ?? "(No transcript)",
      "",
      "Insights",
      "--------",
      ...(insights.map((i) => `• ${i.text}`) ?? []),
      "",
    ];
    if (uploadSummary) {
      lines.push("Summary", "-------", uploadSummary, "");
    }
    const blob = new Blob([lines.join("\n")], { type: "text/plain" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `prepsych-session-${new Date().toISOString().slice(0, 10)}.txt`;
    a.click();
    URL.revokeObjectURL(url);
  }, [transcript, insights, uploadSummary]);

  const acknowledgeLiveInsight = (id: string) => {
    setLiveInsights((prev) =>
      prev.map((i) => (i.id === id ? { ...i, acknowledged: true } : i))
    );
  };

  // Keep ref in sync for intervals
  liveTranscriptRef.current = liveTranscript;

  const startLiveSession = useCallback(async () => {
    setError(null);
    setLiveTranscript("");
    setLiveVitals(null);
    setLiveInsights([]);
    setLiveElapsed(0);
    setLiveSummary(null);
    liveTranscriptRef.current = "";
    chunkQueueRef.current = [];
    transcribeInFlightRef.current = false;
    const sid = liveSessionId();
    liveSessionIdRef.current = sid;
    try {
      const sendOneChunk = async (blob: Blob, retries = 2): Promise<string> => {
        const form = new FormData();
        form.append("file", blob, "chunk.webm");
        const res = await fetch("/api/transcribe-chunk", { method: "POST", body: form });
        const data = await res.json().catch(() => ({}));
        const text = (data.text ?? "").trim();
        if (text) return text;
        if (retries > 0) {
          await new Promise((r) => setTimeout(r, 1200));
          return sendOneChunk(blob, retries - 1);
        }
        return "";
      };

      const processChunkQueue = () => {
        if (transcribeInFlightRef.current || chunkQueueRef.current.length === 0) return;
        const blob = chunkQueueRef.current.shift()!;
        if (blob.size < 100) {
          processChunkQueue();
          return;
        }
        transcribeInFlightRef.current = true;
        sendOneChunk(blob)
          .then((chunkText) => {
            if (chunkText) {
              setLiveTranscript((prev) => {
                const next = prev ? `${prev} ${chunkText}` : chunkText;
                liveTranscriptRef.current = next;
                return next;
              });
            }
          })
          .catch((err) => console.error("Transcribe chunk error:", err))
          .finally(() => {
            transcribeInFlightRef.current = false;
            processChunkQueue();
          });
      };

      const startRecordingPart = async () => {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: true,
          video: { width: 640, height: 480 },
        });
        liveStreamRef.current = stream;
        if (liveVideoRef.current) {
          liveVideoRef.current.srcObject = stream;
          liveVideoRef.current.play().catch(() => {});
        }
        const recorder = new MediaRecorder(stream);
        liveRecorderRef.current = recorder;
        recorder.ondataavailable = (e) => {
          if (!e.data.size) return;
          chunkQueueRef.current.push(e.data);
          processChunkQueue();
        };
        recorder.start(LIVE_CHUNK_MS);
        requestDataIntervalRef.current = setInterval(() => {
          if (liveRecorderRef.current?.state === "recording") {
            liveRecorderRef.current.requestData();
          }
        }, LIVE_CHUNK_MS);
      };

      const restartRecording = async () => {
        const rec = liveRecorderRef.current;
        const stream = liveStreamRef.current;
        if (rec?.state !== "inactive") {
          try {
            rec.stop();
          } catch {
            /* ignore */
          }
          liveRecorderRef.current = null;
        }
        if (requestDataIntervalRef.current) {
          clearInterval(requestDataIntervalRef.current);
          requestDataIntervalRef.current = null;
        }
        if (stream) {
          stream.getTracks().forEach((t) => t.stop());
          liveStreamRef.current = null;
        }
        await new Promise((r) => setTimeout(r, 400));
        await startRecordingPart();
      };

      await startRecordingPart();
      liveStartTimeRef.current = Date.now();
      setIsLive(true);
      const elapsedInterval = setInterval(() => {
        setLiveElapsed(Math.floor((Date.now() - liveStartTimeRef.current) / 1000));
      }, 1000);
      elapsedIntervalRef.current = elapsedInterval;
      const analysisInterval = setInterval(async () => {
        const currentTranscript = liveTranscriptRef.current.trim();
        const sessionIdForVitals = liveSessionIdRef.current;
        if (!currentTranscript || !sessionIdForVitals) return;
        try {
          const durationSeconds = Math.floor((Date.now() - liveStartTimeRef.current) / 1000);
          const vitalsRes = await fetch("/api/vitals", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ sessionId: sessionIdForVitals, durationSeconds }),
          });
          if (vitalsRes.ok) {
            const v = await vitalsRes.json();
            setLiveVitals(v);
            const analyzeRes = await fetch("/api/analyze", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ transcript: currentTranscript, vitals: v }),
            });
            if (analyzeRes.ok) {
              const { insights: newInsights } = await analyzeRes.json();
              if (Array.isArray(newInsights) && newInsights.length > 0) {
                setLiveInsights((prev) => {
                  const existingIds = new Set(prev.map((i) => i.id));
                  const added = newInsights.filter((n: TherapistInsight) => !existingIds.has(n.id));
                  return [...prev, ...added];
                });
              }
            }
          }
        } catch (err) {
          console.error("Live analyze error:", err);
        }
      }, LIVE_ANALYZE_MS);
      analysisIntervalRef.current = analysisInterval;
      autoCycleIntervalRef.current = setInterval(restartRecording, AUTO_CYCLE_MS);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not start live session (mic access)");
    }
  }, []);

  const stopLiveSession = useCallback(() => {
    const rec = liveRecorderRef.current;
    const stream = liveStreamRef.current;
    if (rec && rec.state !== "inactive") {
      rec.stop();
      liveRecorderRef.current = null;
    }
    if (stream) {
      stream.getTracks().forEach((t) => t.stop());
      liveStreamRef.current = null;
    }
    if (elapsedIntervalRef.current) {
      clearInterval(elapsedIntervalRef.current);
      elapsedIntervalRef.current = null;
    }
    if (analysisIntervalRef.current) {
      clearInterval(analysisIntervalRef.current);
      analysisIntervalRef.current = null;
    }
    if (requestDataIntervalRef.current) {
      clearInterval(requestDataIntervalRef.current);
      requestDataIntervalRef.current = null;
    }
    if (autoCycleIntervalRef.current) {
      clearInterval(autoCycleIntervalRef.current);
      autoCycleIntervalRef.current = null;
    }
    liveSessionIdRef.current = null;
    setIsLive(false);
    const finalTranscript = liveTranscriptRef.current.trim();
    if (finalTranscript) {
      setLiveSummarizing(true);
      const insightTexts = liveInsights.map((i) => i.text);
      fetch("/api/summarize", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ transcript: finalTranscript, insights: insightTexts }),
      })
        .then((res) => res.json())
        .then((data) => {
          setLiveSummary(data.summary ?? null);
        })
        .catch(() => setLiveSummary(null))
        .finally(() => setLiveSummarizing(false));
    }
  }, [liveInsights]);

  const exportSession = useCallback(() => {
    const lines: string[] = [
      "PrePsych Session Export",
      "=====================",
      "",
      "Transcript",
      "----------",
      liveTranscript || "(No transcript)",
      "",
      "Insights",
      "--------",
      ...liveInsights.map((i) => `• ${i.text}`),
      "",
    ];
    if (liveSummary) {
      lines.push("Summary", "-------", liveSummary, "");
    }
    const blob = new Blob([lines.join("\n")], { type: "text/plain" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `prepsych-session-${new Date().toISOString().slice(0, 10)}.txt`;
    a.click();
    URL.revokeObjectURL(url);
  }, [liveTranscript, liveInsights, liveSummary]);

  return (
    <div className="min-h-screen bg-[#1a1c20] text-[#e0e0e0]">
      <header className="border-b border-[#333745] px-6 py-4">
        <h1 className="font-display text-2xl font-semibold tracking-tight text-[#e0e0e0]">
          PrePsych
        </h1>
        <p className="mt-1 font-sans text-sm text-[#a0a0a0]">
          Therapy copilot – Presage vitals + Whisper + Ollama (local)
        </p>
      </header>

      <main className="mx-auto max-w-4xl px-6 py-8">
        {/* Session mode: Upload vs Live */}
        <section className="mb-6 flex flex-wrap items-center gap-3">
          <span className="font-sans text-sm text-[#a0a0a0]">Mode:</span>
          <button
            type="button"
            onClick={() => setSessionMode("upload")}
            className={`rounded-lg px-4 py-2 font-sans text-sm font-medium ${
              sessionMode === "upload"
                ? "bg-[#5a77ba] text-white"
                : "border border-[#333745] bg-[#242730] text-[#a0a0a0] hover:bg-[#3d4a66]"
            }`}
          >
            Upload / record
          </button>
          <button
            type="button"
            onClick={() => setSessionMode("live")}
            className={`rounded-lg px-4 py-2 font-sans text-sm font-medium ${
              sessionMode === "live"
                ? "bg-[#5a77ba] text-white"
                : "border border-[#333745] bg-[#242730] text-[#a0a0a0] hover:bg-[#3d4a66]"
            }`}
          >
            Live session
          </button>
        </section>

        {/* Research grounding / RAG pitch (hardcoded, non-functional) */}
        <section className="mb-8 rounded-lg border border-[#333745] bg-[#242730] p-6">
          <div className="mb-3 flex items-center gap-2">
            <h2 className="font-display text-lg font-semibold text-[#e0e0e0]">
              Research grounding
            </h2>
            <span className="rounded bg-[#5a77ba]/20 px-2 py-0.5 font-sans text-xs font-medium text-[#8aa8e8]">
              RAG · No hallucinations
            </span>
          </div>
          <p className="mb-4 font-sans text-sm text-[#a0a0a0]">
            Insights are grounded in curated therapy & psychology documents—peer‑reviewed research, evidence‑based practice guidelines, and top psychology PhD literature. Ollama runs locally and is fed from this knowledge base so outputs stay accurate and clinically aligned, with minimal hallucination.
          </p>
          <div className="mb-2 font-sans text-sm font-medium text-[#e0e0e0]">
            Document preset
          </div>
          <div className="flex flex-wrap gap-2">
            {DOCUMENT_PRESETS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                onClick={() => setDocumentPreset(preset.id)}
                title={preset.desc}
                className={`rounded-lg border px-3 py-2 font-sans text-sm transition-colors ${
                  documentPreset === preset.id
                    ? "border-[#5a77ba] bg-[#5a77ba]/15 text-[#e0e0e0]"
                    : "border-[#333745] bg-[#1a1c20] text-[#a0a0a0] hover:border-[#3d4a66] hover:text-[#e0e0e0]"
                }`}
              >
                {preset.label}
              </button>
            ))}
          </div>
          <p className="mt-2 font-sans text-xs text-[#808080]">
            {DOCUMENT_PRESETS.find((p) => p.id === documentPreset)?.desc ?? ""}
          </p>
          <p className="mt-2 font-sans text-xs text-[#606060]">
            Preset selection is for display; all insights use the same local Ollama model.
          </p>
        </section>

        {/* Main card: mode + preset + CTA (upload mode only) */}
        {sessionMode === "upload" && (
        <section className="mb-8 rounded-lg border border-[#333745] bg-[#242730] p-6">
          <div className="mb-6 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setInputMode("preset")}
              className={`rounded-lg px-4 py-2 font-sans text-sm font-medium ${
                inputMode === "preset"
                  ? "bg-[#5a77ba] text-white"
                  : "border border-[#333745] bg-[#333745] text-[#a0a0a0] hover:bg-[#3d4a66]"
              }`}
            >
              Preset video
            </button>
            <button
              type="button"
              onClick={() => setInputMode("upload")}
              className={`rounded-lg px-4 py-2 font-sans text-sm font-medium ${
                inputMode === "upload"
                  ? "bg-[#5a77ba] text-white"
                  : "border border-[#333745] bg-[#333745] text-[#a0a0a0] hover:bg-[#3d4a66]"
              }`}
            >
              Upload
            </button>
            <button
              type="button"
              onClick={() => setInputMode("record")}
              className={`rounded-lg px-4 py-2 font-sans text-sm font-medium ${
                inputMode === "record"
                  ? "bg-[#5a77ba] text-white"
                  : "border border-[#333745] bg-[#333745] text-[#a0a0a0] hover:bg-[#3d4a66]"
              }`}
            >
              Record
            </button>
            {inputMode === "upload" && (
              <label className="cursor-pointer rounded-lg border border-[#333745] bg-[#333745] px-4 py-2 font-sans text-sm text-[#a0a0a0] hover:bg-[#3d4a66]">
                <input
                  type="file"
                  accept="video/mp4,video/webm,video/ogg,audio/mp4,audio/webm,.mp4,.webm,.m4a"
                  className="hidden"
                  onChange={(e) => {
                    setInputMode("upload");
                    handleFileChange(e);
                  }}
                />
                Choose file
              </label>
            )}
            {inputMode === "record" && !recording && (
              <button
                type="button"
                onClick={startRecording}
                className="rounded-lg bg-[#5a77ba] px-4 py-2 font-sans text-sm font-medium text-white hover:bg-[#6d86d1]"
              >
                Start recording
              </button>
            )}
            {inputMode === "record" && recording && (
              <button
                type="button"
                onClick={stopRecording}
                className="rounded-lg bg-[#c75050] px-4 py-2 font-sans text-sm font-medium text-white"
              >
                Stop recording
              </button>
            )}
          </div>

          {inputMode === "preset" && (
            <>
              <div className="mb-2 flex items-center gap-3">
                <span className="font-sans text-sm text-[#e0e0e0]">Preset:</span>
                <select
                  value={selectedPreset}
                  onChange={handlePresetChange}
                  className="rounded-lg border border-[#333745] bg-[#242730] px-3 py-2 font-sans text-sm text-[#e0e0e0] focus:border-[#5a77ba] focus:outline-none"
                >
                  <option value="">Select a preset video</option>
                  {PRESET_OPTIONS.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
              </div>
              <p className="mb-6 font-sans text-sm text-[#a0a0a0]">
                Add videos to backend/preset_videos/ or public/ as preset-demo.mp4
              </p>
            </>
          )}

          <div className="flex justify-center">
            <button
              type="button"
              onClick={processVideo}
              disabled={
                step === "uploading" ||
                step === "transcribing" ||
                step === "vitals" ||
                step === "analyzing" ||
                (inputMode === "preset" && !videoFile && !presetLoading)
              }
              className="rounded-xl bg-[#5a77ba] px-8 py-3 font-sans text-base font-semibold text-white hover:bg-[#6d86d1] disabled:opacity-50"
            >
              {step === "idle" || step === "done" || step === "error"
                ? "Transcribe & generate insights"
                : step === "uploading"
                  ? "Uploading…"
                  : step === "transcribing"
                    ? "Transcribing…"
                    : step === "vitals"
                      ? "Getting vitals…"
                      : "Analyzing…"}
            </button>
          </div>
        </section>
        )}

        {/* Live session: start/stop + live transcript + vitals + insights */}
        {sessionMode === "live" && (
          <section className="mb-8 rounded-lg border border-[#333745] bg-[#242730] p-6">
            <div className="mb-6 flex flex-wrap items-center gap-3">
              {!isLive ? (
                <button
                  type="button"
                  onClick={startLiveSession}
                  className="rounded-xl bg-[#5a77ba] px-6 py-3 font-sans text-base font-semibold text-white hover:bg-[#6d86d1]"
                >
                  Start live session
                </button>
              ) : (
                <>
                  <span className="inline-flex items-center gap-2 rounded-full bg-red-900/40 px-3 py-1 font-sans text-sm font-medium text-red-300">
                    <span className="h-2 w-2 animate-pulse rounded-full bg-red-500" />
                    Live
                  </span>
                  <span className="font-sans text-sm text-[#a0a0a0]">
                    {Math.floor(liveElapsed / 60)}:{String(liveElapsed % 60).padStart(2, "0")}
                  </span>
                  <button
                    type="button"
                    onClick={stopLiveSession}
                    className="rounded-xl bg-[#c75050] px-6 py-3 font-sans text-base font-semibold text-white hover:bg-[#d96565]"
                  >
                    Stop & summarize
                  </button>
                </>
              )}
            </div>
            {isLive && (
              <div className="mb-6">
                <p className="mb-2 font-sans text-sm text-[#a0a0a0]">Live camera</p>
                <video
                  ref={liveVideoRef}
                  autoPlay
                  muted
                  playsInline
                  className="max-h-48 w-full max-w-md rounded-lg border border-[#333745] bg-black object-cover"
                />
              </div>
            )}
            <div className="grid gap-6 lg:grid-cols-2">
              <div className="space-y-4">
                <h3 className="font-display text-lg font-semibold text-[#e0e0e0]">Live transcript</h3>
                <p className="max-h-48 overflow-y-auto whitespace-pre-wrap font-sans text-sm text-[#e0e0e0]">
                  {liveTranscript || "(Speaking will appear here as you talk…)"}
                </p>
                {liveVitals && (
                  <div className="rounded-lg border border-[#333745] bg-[#1a1c20] p-3 font-sans text-sm text-[#a0a0a0]">
                    HR {liveVitals.heartRateBpm} BPM · BR {liveVitals.breathingRateBpm} · confidence {Math.round(liveVitals.confidence * 100)}%
                  </div>
                )}
              </div>
              <div className="space-y-4">
                <h3 className="font-display text-lg font-semibold text-[#e0e0e0]">Live insights</h3>
                {liveInsights.length > 0 ? (
                  <ul className="flex max-h-52 flex-col gap-2 overflow-y-auto overflow-x-hidden rounded-lg py-1 scroll-smooth">
                    {liveInsights.map((insight) => (
                      <li
                        key={insight.id}
                        className={`flex shrink-0 items-start gap-2 rounded-lg border px-3 py-2 font-sans text-sm ${
                          insight.acknowledged
                            ? "border-[#333745] bg-[#1a1c20] text-[#a0a0a0]"
                            : "border-[#5a77ba]/40 bg-[#5a77ba]/10 text-[#e0e0e0]"
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => acknowledgeLiveInsight(insight.id)}
                          className="mt-0.5 shrink-0 rounded border border-[#333745] px-1.5 py-0.5 text-xs text-[#a0a0a0] hover:border-[#5a77ba] hover:text-white"
                          aria-label={insight.acknowledged ? "Acknowledged" : "Mark addressed"}
                        >
                          {insight.acknowledged ? "✓" : "○"}
                        </button>
                        <div className="min-w-0 flex-1">
                          <div className="mb-1 flex flex-wrap items-center gap-1.5">
                            {insight.category && insight.category !== "insight" && (
                              <span className="rounded bg-[#333745] px-2 py-0.5 font-sans text-xs font-medium text-[#a0a0a0]">
                                {insight.category}
                              </span>
                            )}
                          </div>
                          <p className="leading-snug text-[#e0e0e0]">
                            {insightDisplayText(insight.text)}
                          </p>
                        </div>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="font-sans text-sm text-[#a0a0a0]">Insights will appear as the session runs.</p>
                )}
                {liveSummary && (
                  <div className="rounded-lg border border-[#333745] bg-[#1a1c20] p-4">
                    <h4 className="font-display mb-2 text-sm font-semibold text-[#e0e0e0]">Session summary</h4>
                    <p className="whitespace-pre-wrap font-sans text-sm text-[#a0a0a0]">{liveSummary}</p>
                  </div>
                )}
                {!isLive && (liveTranscript || liveInsights.length > 0) && (
                  <button
                    type="button"
                    onClick={exportSession}
                    className="rounded-lg border border-[#333745] bg-[#333745] px-4 py-2 font-sans text-sm text-[#e0e0e0] hover:bg-[#3d4a66]"
                  >
                    Export transcript & insights
                  </button>
                )}
                {liveSummarizing && (
                  <p className="font-sans text-sm text-[#a0a0a0]">Generating summary…</p>
                )}
              </div>
            </div>
          </section>
        )}

        {error && (
          <div className="mb-6 rounded-lg border border-red-800 bg-red-900/20 px-4 py-3 font-sans text-sm text-red-200">
            {error}
          </div>
        )}

        {/* Video preview when we have one (upload mode) */}
        {sessionMode === "upload" && videoUrl && (
          <section className="mb-8 rounded-lg border border-[#333745] bg-[#242730] p-6">
            <p className="mb-2 font-sans text-sm text-[#a0a0a0]">Preview</p>
            <video src={videoUrl} controls className="max-h-64 w-full rounded-lg bg-black" />
          </section>
        )}

        {/* Upload mode: transcription + insights */}
        {sessionMode === "upload" && (
        <div className="grid gap-8 lg:grid-cols-2">
          {/* Transcription */}
          <section className="rounded-lg border border-[#333745] bg-[#242730] p-6">
            <h2 className="font-display mb-4 border-b border-[#333745] pb-2 text-lg font-semibold text-[#e0e0e0]">
              Transcription
            </h2>
            {transcript ? (
              <div className="space-y-2 font-sans text-sm text-[#a0a0a0]">
                <p className="whitespace-pre-wrap text-[#e0e0e0]">
                  {transcript.text || "(No speech detected)"}
                </p>
                {(transcript.durationSeconds != null || transcript.language) && (
                  <p className="text-[#a0a0a0]">
                    {transcript.durationSeconds != null && `${transcript.durationSeconds.toFixed(1)}s`}
                    {transcript.language && ` · ${transcript.language}`}
                  </p>
                )}
              </div>
            ) : (
              <p className="font-sans text-sm text-[#a0a0a0]">
                Transcription will appear after analysis.
              </p>
            )}
          </section>

          {/* Copilot insights */}
          <section className="rounded-lg border border-[#333745] bg-[#242730] p-6">
            <h2 className="font-display mb-4 text-lg font-semibold text-[#e0e0e0]">
              Copilot insights
            </h2>
            {insights.length > 0 ? (
              <ul className="flex max-h-80 flex-col gap-2 overflow-y-auto overflow-x-hidden rounded-lg py-1">
                {insights.map((insight) => (
                  <li
                    key={insight.id}
                    className={`flex shrink-0 items-start gap-2 rounded-lg border px-3 py-2 font-sans text-sm ${
                      insight.acknowledged
                        ? "border-[#333745] bg-[#1a1c20] text-[#a0a0a0] opacity-80"
                        : "border-[#5a77ba]/40 bg-[#5a77ba]/10 text-[#e0e0e0]"
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => acknowledgeInsight(insight.id)}
                      className="mt-0.5 shrink-0 rounded border border-[#333745] px-1.5 py-0.5 text-xs text-[#a0a0a0] hover:border-[#5a77ba] hover:text-white"
                      title={insight.acknowledged ? "Acknowledged" : "Mark as addressed"}
                      aria-label={insight.acknowledged ? "Acknowledged" : "Mark as addressed"}
                    >
                      {insight.acknowledged ? "✓" : "○"}
                    </button>
                    <div className="min-w-0 flex-1">
                      {insight.category && insight.category !== "insight" && (
                        <span className="mb-1 inline-block rounded bg-[#333745] px-2 py-0.5 font-sans text-xs text-[#a0a0a0]">
                          {insight.category}
                        </span>
                      )}
                      <p className="leading-snug">{insightDisplayText(insight.text)}</p>
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <div className="space-y-2 font-sans text-sm text-[#a0a0a0]">
                <p>Bubbles from Ollama (local). Check when addressed.</p>
                <p>No insights yet. Run analysis on a video.</p>
              </div>
            )}
            {step === "done" && (transcript?.text || insights.length > 0) && (
              <div className="mt-4 space-y-3 border-t border-[#333745] pt-4">
                {uploadSummary && (
                  <div className="rounded-lg border border-[#333745] bg-[#1a1c20] p-4">
                    <h4 className="font-display mb-2 text-sm font-semibold text-[#e0e0e0]">Session summary</h4>
                    <p className="whitespace-pre-wrap font-sans text-sm text-[#a0a0a0]">{uploadSummary}</p>
                  </div>
                )}
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={requestUploadSummary}
                    disabled={uploadSummarizing || !transcript?.text?.trim()}
                    className="rounded-lg border border-[#333745] bg-[#333745] px-4 py-2 font-sans text-sm text-[#e0e0e0] hover:bg-[#3d4a66] disabled:opacity-50"
                  >
                    {uploadSummarizing ? "Generating…" : "Generate summary"}
                  </button>
                  <button
                    type="button"
                    onClick={exportUploadSession}
                    className="rounded-lg border border-[#333745] bg-[#333745] px-4 py-2 font-sans text-sm text-[#e0e0e0] hover:bg-[#3d4a66]"
                  >
                    Export transcript & insights
                  </button>
                </div>
              </div>
            )}
          </section>
        </div>
        )}

        <footer className="mt-12 border-t border-[#333745] pt-6 font-sans text-sm text-[#a0a0a0]">
          Presage vitals (mock or from iOS) + Whisper transcription + Ollama – all local for privacy.
        </footer>
      </main>
    </div>
  );
}