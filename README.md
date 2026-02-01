# PrePsych — Therapy Copilot

Hackathon app: **Presage** (contactless vitals) + **free Whisper transcription** (Groq) + **Ollama** (local LLM) for a mental-health therapy copilot. Upload or record video → transcript + vitals + therapist insights. **Ollama does all analysis locally**; transcription uses Groq’s free tier (accurate, no card).

## Features

- **Video input**: Upload a video file or record from the browser (camera + mic).
- **Transcription**: **Groq** (free, accurate Whisper-style API) turns audio into text. Optional: OpenAI Whisper if you set `OPENAI_API_KEY`.
- **Vitals**: Presage-style metrics (heart rate, breathing, HRV). *Web demo uses a mock vitals service* — swap in real Presage when you have a C++ service or mobile → server pipeline.
- **Copilot insights**: **Ollama only** (local) — analyzes transcript + vitals and outputs short, actionable insights. No cloud LLM; everything stays on your machine.

## Prerequisites

1. **Node.js** 18+
2. **Ollama** installed and running (`ollama serve`), with a model pulled (e.g. `ollama pull llama3.2`)
3. **Groq API key** (free, no card) for transcription: [console.groq.com](https://console.groq.com) → Sign up → API keys
4. (Optional) Presage API key for future real vitals; OpenAI key if you prefer OpenAI over Groq for transcription

## Setup

```bash
cd prepsych
npm install
cp .env.example .env
# Edit .env: set GROQ_API_KEY (free at console.groq.com). Optionally OLLAMA_HOST, OLLAMA_MODEL.
npm run dev
```

Open [http://localhost:3000](http://localhost:3000).

- **Preset video**: Put your demo video at `public/preset-demo.mp4` (or `preset-demo.webm` / `preset-demo.m4a`), then click **Use preset video** and **Process session**.
- Or upload a video or record, then click **Process session**.

You’ll see transcript, vitals (mock), and Ollama-generated insights; use the checkmarks to acknowledge when an insight is addressed.

## Env vars

| Variable | Required | Description |
|----------|----------|-------------|
| `GROQ_API_KEY` | Yes (for real transcription) | Free at [console.groq.com](https://console.groq.com). Accurate Whisper-style transcription from video/audio. |
| `OPENAI_API_KEY` | No | Optional; used as fallback if Groq fails or quota. |
| `OLLAMA_HOST` | No | Default `http://localhost:11434` — **analysis uses Ollama only**. |
| `OLLAMA_MODEL` | No | Default `llama3.2` |
| `PRESAGE_API_KEY` | No | For future real vitals; demo uses mock. |

## Architecture

- **Frontend**: Next.js App Router, upload/record → preview → Process → transcript + vitals + insights + acknowledge.
- **API routes**:
  - `POST /api/upload` — store video, return `sessionId`
  - `POST /api/transcribe` — Whisper on stored file, return `text`, `durationSeconds`, `language`
  - `POST /api/vitals` — mock Presage vitals from `sessionId` + `durationSeconds`
  - `POST /api/analyze` — Ollama chat with transcript + vitals summary → list of insight strings, returned as `insights[]` with ids and `acknowledged: false`

Presage vitals are mocked in `lib/presage-mock.ts`; replace with real Presage integration when you have a video → vitals pipeline (e.g. C++ SDK behind an API or mobile app sending metrics).

## License

MIT
