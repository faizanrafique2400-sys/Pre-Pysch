import { NextRequest, NextResponse } from "next/server";
import { readFile, readdir } from "fs/promises";
import path from "path";
import os from "os";

const UPLOAD_DIR = path.join(os.tmpdir(), "prepsych-uploads");
const OPENAI_TRANSCRIPTIONS_URL = "https://api.openai.com/v1/audio/transcriptions";
const GROQ_TRANSCRIPTIONS_URL = "https://api.groq.com/openai/v1/audio/transcriptions";
const GROQ_MODEL = "whisper-large-v3-turbo";

// Whisper accepts: flac, mp3, mp4, mpeg, mpga, m4a, ogg, wav, webm
const ALLOWED_EXT = [".mp4", ".webm", ".m4a", ".mp3", ".wav", ".ogg", ".flac", ".mpeg", ".mpga"];

function mimeForExt(ext: string): string {
  const map: Record<string, string> = {
    ".mp4": "video/mp4",
    ".webm": "video/webm",
    ".m4a": "audio/mp4",
    ".mp3": "audio/mpeg",
    ".wav": "audio/wav",
    ".ogg": "audio/ogg",
    ".flac": "audio/flac",
    ".mpeg": "video/mpeg",
    ".mpga": "audio/mpeg",
  };
  return map[ext] ?? "application/octet-stream";
}

export const runtime = "nodejs";

function isQuotaError(res: Response, errBody: string): boolean {
  if (res.status === 429) return true;
  return errBody.toLowerCase().includes("quota") || errBody.toLowerCase().includes("billing");
}

async function callTranscribeApi(
  url: string,
  apiKey: string,
  blob: Blob,
  filename: string,
  model: string
): Promise<Response> {
  const fd = new FormData();
  fd.append("file", blob, filename);
  fd.append("model", model);
  fd.append("response_format", "verbose_json");
  fd.append("language", "en");
  return fetch(url, {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}` },
    body: fd,
  });
}

export async function POST(request: NextRequest) {
  try {
    const openaiKey = process.env.OPENAI_API_KEY?.trim();
    const groqKey = process.env.GROQ_API_KEY?.trim();
    const body = await request.json().catch(() => ({}));

    const bodySessionId = body.sessionId as string | undefined;
    if (!bodySessionId) {
      return NextResponse.json(
        { error: "Missing sessionId" },
        { status: 400 }
      );
    }

    // Demo mode: when no transcription API key, return placeholder
    if (!openaiKey && !groqKey) {
      return NextResponse.json({
        text: "[Demo mode] Add GROQ_API_KEY to .env for free, accurate transcription (get key at console.groq.com, no card). Analysis uses Ollama only (local).",
        durationSeconds: 60,
        language: "en",
        _demo: true,
      });
    }

    const sessionId = bodySessionId;
    const dir = await readdir(UPLOAD_DIR).catch(() => []);
    const found = dir.find((f) => f.startsWith(sessionId));
    if (!found) {
      return NextResponse.json(
        { error: "Session file not found" },
        { status: 404 }
      );
    }

    const ext = path.extname(found).toLowerCase();
    if (!ALLOWED_EXT.includes(ext)) {
      return NextResponse.json(
        { error: `Unsupported format: ${ext}. Use one of: ${ALLOWED_EXT.join(", ")}` },
        { status: 400 }
      );
    }

    const filepath = path.join(UPLOAD_DIR, found);
    const buffer = await readFile(filepath);
    const blob = new Blob([buffer], { type: mimeForExt(ext) });

    // Prefer Groq first (free tier, accurate Whisper). Fallback to OpenAI if Groq fails.
    let res: Response;
    let usedProvider: string;

    if (groqKey) {
      res = await callTranscribeApi(GROQ_TRANSCRIPTIONS_URL, groqKey, blob, found, GROQ_MODEL);
      usedProvider = "groq";
    } else {
      res = await callTranscribeApi(OPENAI_TRANSCRIPTIONS_URL, openaiKey!, blob, found, "whisper-1");
      usedProvider = "openai";
    }

    let responseText = await res.text();

    // If Groq failed and we have OpenAI key, retry with OpenAI (e.g. rate limit)
    if (!res.ok && openaiKey && groqKey && usedProvider === "groq") {
      res = await callTranscribeApi(OPENAI_TRANSCRIPTIONS_URL, openaiKey, blob, found, "whisper-1");
      responseText = await res.text();
      usedProvider = "openai";
    }
    // If OpenAI returned quota error and we have Groq, retry with Groq
    if (!res.ok && openaiKey && groqKey && usedProvider === "openai" && isQuotaError(res, responseText)) {
      res = await callTranscribeApi(GROQ_TRANSCRIPTIONS_URL, groqKey, blob, found, GROQ_MODEL);
      responseText = await res.text();
      usedProvider = "groq";
    }

    if (!res.ok) {
      let errMessage: string;
      try {
        const errJson = JSON.parse(responseText) as { error?: { message?: string } | string };
        const err = errJson.error;
        errMessage =
          typeof err === "object" && err && "message" in err
            ? String(err.message)
            : typeof err === "string"
              ? err
              : responseText
                ? String(responseText)
                : res.statusText;
      } catch {
        errMessage = responseText ? String(responseText) : res.statusText;
      }
      if (res.status === 401) {
        return NextResponse.json(
          { error: `Invalid ${usedProvider === "groq" ? "Groq" : "OpenAI"} API key. Check .env.` },
          { status: 401 }
        );
      }
      return NextResponse.json(
        { error: errMessage },
        { status: res.status >= 500 ? 502 : res.status }
      );
    }

    const data = JSON.parse(responseText) as {
      text?: string;
      duration?: number;
      language?: string;
    };
    const text = data.text ?? "";
    const durationSeconds = data.duration;
    const language = data.language;

    return NextResponse.json({
      text,
      durationSeconds,
      language,
    });
  } catch (e) {
    const err = e instanceof Error ? e : new Error(String(e));
    console.error("Transcribe error:", err.message, err.stack);
    return NextResponse.json(
      { error: err.message },
      { status: 500 }
    );
  }
}
