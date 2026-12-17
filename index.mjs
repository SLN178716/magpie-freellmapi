// magpie-freellmapi
//
// One Magpie provider for the local FreeLLMAPI desktop app.
//
// FreeLLMAPI exposes several APIs under http://127.0.0.1:31415/v1:
//   chat/completions, images/generations, videos/generations, audio/speech,
//   audio/transcriptions, embeddings, rerank, search, decisions/systemone,
//   text/translate, text/summarize
// Its /v1/models only lists chat models, so this plugin also reads the
// FreeLLMAPI desktop database (freeapi.db) for image/video/TTS/STT/decision/
// translation/embedding models. If the database cannot be found, a snapshot
// of the media models is used as a fallback.
//
// Magpie's plugin provider does not currently route embedding/rerank models
// through /v1/embeddings or /v1/rerank (those routes only read built-in
// catalogs/presets). This plugin still declares them and exposes
// freellmapi_embed / freellmapi_rerank tools so agents in Magpie can use them.

import { homedir } from "node:os";
import { join } from "node:path";
import { readFileSync, mkdirSync, writeFileSync, existsSync } from "node:fs";

const PROVIDER = "freellmapi";
const DEFAULT_BASE = "http://127.0.0.1:31415/v1";
const COMMON_ASPECT_RATIOS = ["1:1", "3:4", "4:3", "9:16", "16:9", "3:2", "2:3"];

const SEARCH_ENGINES = [
  { id: "tavily-search", provider: "tavily", name: "Tavily Search" },
  { id: "exa-search", provider: "exa", name: "Exa Search" },
  { id: "firecrawl-search", provider: "firecrawl", name: "Firecrawl Search" },
  { id: "linkup-search", provider: "linkup", name: "Linkup Search" },
  { id: "parallel-search", provider: "parallel", name: "Parallel Search" },
  { id: "serpsearch-search", provider: "serpsearch", name: "SerpSearch" },
  { id: "brave-search", provider: "brave", name: "Brave Search" },
  { id: "keenable-search", provider: "keenable", name: "Keenable Search" },
  { id: "outcrawl-search", provider: "outcrawl", name: "Outcrawl" },
];

// Used only when freeapi.db cannot be read. Each row is
// [modality, model_id, platform, display_name, meta].
const FALLBACK_MEDIA = [
  ["image", "flux-2-flex", "electronhub", "FLUX.2 Flex", {}],
  ["image", "realvisxl-5.0", "electronhub", "RealVisXL 5.0", {}],
  ["image", "@cf/black-forest-labs/flux-1-schnell", "cloudflare", "FLUX.1 [schnell]", {}],
  ["image", "@cf/black-forest-labs/flux-2-klein-9b", "cloudflare", "FLUX.2 [klein] 9B", { requestStyle: "multipart" }],
  ["image", "@cf/black-forest-labs/flux-2-klein-4b", "cloudflare", "FLUX.2 [klein] 4B", { requestStyle: "multipart" }],
  ["image", "@cf/black-forest-labs/flux-2-dev", "cloudflare", "FLUX.2 Dev", { requestStyle: "multipart" }],
  ["image", "@cf/leonardo/lucid-origin", "cloudflare", "Lucid Origin", {}],
  ["image", "@cf/leonardo/phoenix-1.0", "cloudflare", "Phoenix 1.0", {}],
  ["image", "sana", "pollinations", "DreamShaper 8 LCM (Pollinations, legacy sana alias)", {}],
  ["image", "qwen-image-2512", "electronhub", "Qwen Image 2512 (ElectronHub)", {}],
  ["image", "flux-2-klein-base-4b", "electronhub", "FLUX.2 Klein Base 4B (ElectronHub)", {}],
  ["image", "cogview-3-flash", "novai", "CogView 3 Flash (NovAI)", {}],
  ["video", "cogvideox-flash", "novai", "CogVideoX Flash (NovAI)", {}],
  ["audio", "gemini-3.8-live", "google", "Gemini 3.8 Live (Google AI Studio)", {}],
  ["audio", "gemini-3.8-live-extended-thinking", "google", "Gemini 3.8 Live Extended Thinking (Google AI Studio)", {}],
  ["audio", "simba-3.2", "speechify", "Simba 3.2 (Speechify)", {}],
  ["audio", "simba-3.0", "speechify", "Simba 3.0 (Speechify)", {}],
  ["audio", "gemini-3.8-flash-tts", "electronhub", "Google: Gemini 3.8 Flash TTS (ElectronHub)", {}],
  ["audio", "gemini-3.8-flash-lite-tts", "electronhub", "Google: Gemini 3.8 Flash Lite TTS (ElectronHub)", {}],
  ["audio", "kokoro", "freeai", "Kokoro (Free.ai)", {}],
  ["audio", "simba-3.5", "speechify", "Speechify Simba 3.5", {}],
  ["audio", "neural-tts", "freetts", "FreeTTS Neural TTS", {}],
  ["audio", "kokoro-tts", "electronhub", "Kokoro TTS (electronhub)", {}],
  ["audio", "@cf/deepgram/aura-1", "cloudflare", "Deepgram Aura 1 (Cloudflare Workers AI)", {}],
  ["audio", "@cf/deepgram/aura-2-en", "cloudflare", "Deepgram Aura 2 English (Cloudflare Workers AI)", {}],
  ["audio", "@cf/deepgram/aura-2-es", "cloudflare", "Deepgram Aura 2 Spanish (Cloudflare Workers AI)", {}],
  ["audio", "gemini-3.1-flash-tts-preview", "google", "Gemini 3.1 Flash TTS Preview", {}],
  ["audio", "gemini-2.5-flash-preview-tts", "google", "Gemini 2.5 Flash TTS", {}],
  ["audio", "melotts", "freeai", "MeloTTS (Free.ai)", {}],
  ["audio", "chatterbox", "freeai", "Chatterbox (Free.ai)", {}],
  ["audio", "qwen3-tts", "freeai", "Qwen3 TTS (Free.ai)", {}],
  ["audio", "vibevoice", "freeai", "VibeVoice (Free.ai)", {}],
  ["audio", "nvr-tts-en-us", "ovh", "NVIDIA Riva TTS English (OVH AI Endpoints)", {}],
  ["audio", "nvr-tts-de-de", "ovh", "NVIDIA Riva TTS German (OVH AI Endpoints)", {}],
  ["audio", "nvr-tts-es-es", "ovh", "NVIDIA Riva TTS Spanish (OVH AI Endpoints)", {}],
  ["audio", "nvr-tts-it-it", "ovh", "NVIDIA Riva TTS Italian (OVH AI Endpoints)", {}],
  ["audio", "voxtral-mini-tts-3-0", "mistral", "Voxtral Mini TTS 3.0 (Mistral)", {}],
  ["audio", "gpt-4o-mini-tts", "electronhub", "GPT-4o Mini TTS (ElectronHub)", {}],
  ["audio", "coda", "rime", "Coda v2 (Rime)", {}],
  ["audio", "mistv3", "rime", "Mist v3 (Rime)", {}],
  ["audio", "canopylabs/orpheus-v1-english", "groq", "Orpheus V1 English (Groq)", {}],
  ["audio", "canopylabs/orpheus-arabic-saudi", "groq", "Orpheus Arabic Saudi (Groq)", {}],
  ["audio", "ssfm-v31", "typecast", "SSFM 3.1 (Typecast)", {}],
  ["audio", "ssfm-v30", "typecast", "SSFM 3.0 (Typecast)", {}],
  ["audio", "ssfm-v21", "typecast", "SSFM 2.1 (Typecast)", {}],
  ["audio", "sonic-3.6", "cartesia", "Sonic 3.6 (Cartesia)", {}],
  ["audio", "sonic-3.5", "cartesia", "Sonic 3.5 (Cartesia)", {}],
  ["audio", "sonic-3", "cartesia", "Sonic 3 (Cartesia)", {}],
  ["transcription", "whisper-large-v3-turbo", "groq", "Whisper Large v3 Turbo (Groq)", { maxBytes: 26214400 }],
  ["transcription", "whisper-large-v3", "groq", "Whisper Large v3 (Groq)", { maxBytes: 26214400 }],
  ["transcription", "@cf/openai/whisper-large-v3-turbo", "cloudflare", "Whisper Large v3 Turbo (Cloudflare Workers AI)", { subtitleFormats: ["vtt"], requestStyle: "json" }],
  ["transcription", "@cf/openai/whisper", "cloudflare", "Whisper (Cloudflare Workers AI)", { subtitleFormats: ["vtt"], requestStyle: "binary" }],
  ["transcription", "@cf/deepgram/nova-3", "cloudflare", "Deepgram Nova-3 (Cloudflare Workers AI)", { requestStyle: "binary" }],
  ["transcription", "cohere-transcribe-arabic-07-2026", "cohere", "Cohere Transcribe Arabic (07-2026)", { maxBytes: 26214400, requestStyle: "multipart" }],
  ["transcription", "cohere-transcribe-03-2026", "cohere", "Cohere Transcribe (03-2026)", { maxBytes: 26214400, requestStyle: "multipart" }],
  ["transcription", "voxtral-mini-2602", "mistral", "Voxtral Mini Transcribe 2 (Mistral)", { maxBytes: 26214400, requestStyle: "multipart" }],
  ["transcription", "voxtral-mini-transcribe-3", "mistral", "Voxtral Mini Transcribe 3.0 (Mistral)", { requestStyle: "multipart" }],
  ["transcription", "voxtral-small-transcribe-3", "mistral", "Voxtral Small Transcribe 3.0 (Mistral)", { requestStyle: "multipart" }],
  ["transcription", "typhoon-asr-realtime", "typhoon", "Typhoon ASR Realtime", {}],
  ["transcription", "typhoon-asr-edge", "typhoon", "Typhoon ASR Edge", { requestStyle: "multipart" }],
  ["transcription", "rime-stt", "rime", "Rime STT (Rime)", { maxBytes: 26214400, requestStyle: "rime-websocket" }],
  ["transcription", "deepgram-nova-3", "electronhub", "Deepgram Nova 3 (electronhub)", {}],
  ["transcription", "ink-whisper", "cartesia", "Ink Whisper (Cartesia)", { maxBytes: 26214400, requestStyle: "cartesia-multipart" }],
  ["transcription", "typhoon-isan-asr-realtime", "typhoon", "Typhoon Isan ASR Realtime", {}],
  ["transcription", "whisper", "freeai", "Whisper (Free.ai)", { maxBytes: 26214400, requestStyle: "multipart" }],
  ["transcription", "gemini-3.5-transcribe", "google", "Gemini 3.5 Transcribe (Google AI Studio)", { maxBytes: 26214400, requestStyle: "interactions" }],
  ["transcription", "ink-2", "cartesia", "Ink 2 (Cartesia)", { maxBytes: 26214400, requestStyle: "cartesia-ink2-websocket" }],
  ["translation", "command-a-translate-08-2025", "cohere", "Command A Translate (08-2025)", {}],
  ["translation", "north-small-translate-09-2026", "cohere", "North Small Translate (Cohere)", {}],
  ["decision", "@cf/cloudflare/clef-flash", "cloudflare", "Clef Flash", { contextWindow: 24576 }],
  ["decision", "@cf/cloudflare/clef", "cloudflare", "Clef", { contextWindow: 65536 }],
  ["decision", "@cf/cloudflare/clef-omni", "cloudflare", "Clef Omni", { contextWindow: 65536 }],
  ["decision", "gpt-6-luna", "blockrun", "GPT-6 Luna Decisions (BlockRun)", {}],
  ["decision", "gemini-decision-1", "google", "Gemini Decision 1 (google)", {}],
  ["decision", "THX-01", "halx", "THX-01", {}],
  ["decision", "clef", "aisense", "clef", {}],
  ["decision", "nimble", "aisense", "nimble", {}],
  ["decision", "tev1", "aisense", "tev1", {}],
  ["decision", "@cf/cloudflare/clairic", "cloudflare", "clairic (text/number extraction)", {}],
];

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

function normalizeBase(value) {
  let s = String(value || DEFAULT_BASE).trim().replace(/\/+$/, "");
  if (!s) s = DEFAULT_BASE;
  if (!/\/v1$/i.test(s)) s += "/v1";
  return s;
}

function envKey() {
  return String(process.env.FREELLMAPI_API_KEY || "").trim();
}

function keyOf(auth) {
  if (!auth) return "";
  if (typeof auth === "string") return auth.trim();
  if (typeof auth !== "object") return "";
  for (const k of ["key", "access", "accessToken", "token", "apiKey"]) {
    if (typeof auth[k] === "string" && auth[k].trim()) return auth[k].trim();
  }
  if (auth.metadata && typeof auth.metadata === "object") {
    for (const k of ["key", "apiKey", "access", "accessToken"]) {
      if (typeof auth.metadata[k] === "string" && auth.metadata[k].trim()) return auth.metadata[k].trim();
    }
  }
  return "";
}

function stripProvider(model) {
  const s = String(model || "").trim();
  return s.startsWith(`${PROVIDER}/`) ? s.slice(PROVIDER.length + 1) : s;
}

function slug(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60) || "model";
}

function makeId(prefix, wire, used) {
  const base = `${prefix}-${slug(wire)}`;
  let id = base;
  let n = 2;
  while (used.has(id)) id = `${base}-${n++}`;
  used.add(id);
  return id;
}

function jsonResponse(value, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(value), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", ...extraHeaders },
  });
}

function errorResponse(status, message, extraHeaders = {}) {
  const type = status === 401 || status === 403
    ? "authentication_error"
    : status === 429
      ? "rate_limit_error"
      : status >= 400 && status < 500
        ? "invalid_request_error"
        : "server_error";
  return jsonResponse({ error: { message: String(message || "request failed"), type } }, status, extraHeaders);
}

function httpError(status, message) {
  return Object.assign(new Error(message), { status });
}

function safeMessage(error, secret = "") {
  let message = String(error?.message ?? error ?? "request failed");
  if (secret) message = message.split(secret).join("[redacted]");
  return message.slice(0, 2000);
}

function copyHeaders(source) {
  const h = new Headers();
  if (!source) return h;
  for (const [k, v] of new Headers(source)) {
    if (["content-encoding", "content-length", "transfer-encoding", "connection"].includes(k.toLowerCase())) continue;
    h.set(k, v);
  }
  return h;
}

function sniffMime(bytes) {
  if (!bytes || bytes.length < 3) return "";
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return "image/png";
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes.length >= 12 && bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) return "image/webp";
  if (bytes.length >= 6 && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46) return "image/gif";
  return "";
}

async function bytesOf(body) {
  if (body == null || body === "") return new Uint8Array();
  if (typeof body === "string") return new TextEncoder().encode(body);
  if (body instanceof ArrayBuffer) return new Uint8Array(body);
  if (ArrayBuffer.isView(body)) return new Uint8Array(body.buffer, body.byteOffset, body.byteLength);
  if (typeof URLSearchParams !== "undefined" && body instanceof URLSearchParams) return new TextEncoder().encode(body.toString());
  if (typeof Blob !== "undefined" && body instanceof Blob) return new Uint8Array(await body.arrayBuffer());
  if (typeof FormData !== "undefined" && body instanceof FormData) return new Uint8Array(await new Response(body).arrayBuffer());
  if (body && typeof body.arrayBuffer === "function") return new Uint8Array(await body.arrayBuffer());
  try {
    return new Uint8Array(await new Response(body).arrayBuffer());
  } catch {
    throw httpError(400, "不支持的请求体类型");
  }
}

function normalizeSize(size, aspectRatio, resolution) {
  const rawSize = typeof size === "string" ? size.trim() : "";
  const rawAspect = typeof aspectRatio === "string" ? aspectRatio.trim() : "";
  const dim = /^(\d+)\s*[x×*]\s*(\d+)$/i.exec(rawSize);
  if (dim) return `${Number(dim[1])}x${Number(dim[2])}`;

  let base = 1024;
  const res = String(resolution || "").trim().toUpperCase();
  if (res === "2K") base = 2048;
  else if (res === "4K") base = 4096;

  const ratioText = /^\d+\s*:\s*\d+$/.test(rawSize) ? rawSize : rawAspect;
  const ratio = /^(\d+(?:\.\d+)?)\s*:\s*(\d+(?:\.\d+)?)$/.exec(ratioText || "");
  if (ratio) {
    const w = Number(ratio[1]);
    const h = Number(ratio[2]);
    if (w > 0 && h > 0) {
      const round8 = (n) => Math.max(8, Math.round(n / 8) * 8);
      if (w >= h) return `${base}x${round8((base * h) / w)}`;
      return `${round8((base * w) / h)}x${base}`;
    }
  }
  if (res === "2K" || res === "4K") return `${base}x${base}`;
  return "";
}

function explainUpstreamError(status, raw, model) {
  const text = String(raw || "").trim();
  let message = text;
  try {
    const j = JSON.parse(text);
    message = j?.error?.message || j?.error || j?.message || text;
  } catch {}
  message = String(message || "").trim();
  const who = model || "该模型";
  if (/no usable keys|all .* providers failed|no usable.*credential|no usable.*key/i.test(message)) {
    return `FreeLLMAPI 当前没有可用于 ${who} 的可用凭证/Key（Key 未配置、被限流或额度用完）。原始信息：${message}`;
  }
  if (/unknown .* model|model not found|unknown model/i.test(message)) {
    return `FreeLLMAPI 不认识模型 ${who}：${message}`;
  }
  if (/invalid api key|unauthorized|authentication|401/i.test(message)) {
    return `FreeLLMAPI API Key 无效或未登录：${message}`;
  }
  return message || `FreeLLMAPI 请求失败（HTTP ${status}）`;
}

// ---------------------------------------------------------------------------
// Database and catalog discovery
// ---------------------------------------------------------------------------

function candidateDbPaths() {
  const out = [];
  const home = homedir();
  if (process.env.FREELLMAPI_DB) out.push(process.env.FREELLMAPI_DB);
  const appData = process.env.APPDATA || join(home, "AppData", "Roaming");
  out.push(join(appData, "FreeLLMAPI", "freeapi.db"));
  out.push(join(appData, "freellmapi", "freeapi.db"));
  out.push(join(home, "Library", "Application Support", "FreeLLMAPI", "freeapi.db"));
  out.push(join(process.env.XDG_DATA_HOME || join(home, ".local", "share"), "FreeLLMAPI", "freeapi.db"));
  out.push(join(process.env.XDG_DATA_HOME || join(home, ".local", "share"), "freellmapi", "freeapi.db"));
  out.push(join(process.env.XDG_CONFIG_HOME || join(home, ".config"), "FreeLLMAPI", "freeapi.db"));
  return [...new Set(out.filter(Boolean))];
}

async function readDbCatalog() {
  let Database;
  try {
    ({ Database } = await import("bun:sqlite"));
  } catch {
    return null;
  }
  for (const path of candidateDbPaths()) {
    if (!existsSync(path)) continue;
    let db;
    try {
      db = new Database(path, { readonly: true });
      const chatRows = db.query(
        "SELECT model_id, display_name, platform, context_window, supports_vision, supports_tools FROM models WHERE enabled = 1 ORDER BY platform, model_id",
      ).all();
      const mediaRows = db.query(
        "SELECT modality, model_id, platform, display_name, meta_json FROM media_models WHERE enabled = 1 AND modality IN ('image','video','audio','transcription','translation','summarization','decision') ORDER BY priority, id",
      ).all();
      const embeddingRows = db.query(
        "SELECT model_id, platform, display_name, dimensions FROM embedding_models WHERE enabled = 1 ORDER BY priority, id",
      ).all();
      return { path, chatRows, mediaRows, embeddingRows };
    } catch {
      // try the next candidate
    } finally {
      try { db?.close?.(); } catch {}
    }
  }
  return null;
}

function groupChatRows(rows) {
  const map = new Map();
  for (const r of rows || []) {
    const id = String(r.model_id || "").trim();
    if (!id) continue;
    const ctx = Number(r.context_window) || 0;
    const vision = r.supports_vision === 1 || r.supports_vision === true;
    const tools = r.supports_tools === 1 || r.supports_tools === true;
    const prev = map.get(id);
    if (!prev) {
      map.set(id, {
        id,
        name: String(r.display_name || id),
        platform: String(r.platform || ""),
        platforms: new Set(r.platform ? [String(r.platform)] : []),
        context: ctx,
        vision,
        tools,
        reasoning: false,
      });
    } else {
      prev.context = Math.max(prev.context, ctx);
      prev.vision = prev.vision || vision;
      prev.tools = prev.tools || tools;
      if (r.platform) prev.platforms.add(String(r.platform));
      if (r.display_name && String(r.display_name).length > prev.name.length) prev.name = String(r.display_name);
    }
  }
  return [...map.values()].map((x) => ({ ...x, platforms: [...x.platforms] }));
}

function groupMediaRows(rows) {
  const map = new Map();
  for (const r of rows || []) {
    const modality = String(r.modality || "").trim();
    const wire = String(r.model_id || "").trim();
    if (!modality || !wire) continue;
    let meta = {};
    try { meta = r.meta_json ? JSON.parse(r.meta_json) : (r.meta || {}); } catch {}
    const platform = String(r.platform || "");
    const edit = modality === "image" && (
      platform === "aihorde" ||
      (platform === "cloudflare" && String(meta?.requestStyle || "") === "multipart")
    );
    const key = `${modality}\u0000${wire}`;
    const prev = map.get(key);
    if (!prev) {
      map.set(key, {
        modality,
        wire,
        name: String(r.display_name || wire),
        platforms: new Set(platform ? [platform] : []),
        meta,
        edit,
      });
    } else {
      if (platform) prev.platforms.add(platform);
      prev.edit = prev.edit || edit;
      if (r.display_name && String(r.display_name).length > prev.name.length) prev.name = String(r.display_name);
    }
  }
  return [...map.values()].map((x) => ({ ...x, platforms: [...x.platforms] }));
}

function groupEmbeddingRows(rows) {
  const map = new Map();
  for (const r of rows || []) {
    const wire = String(r.model_id || "").trim();
    if (!wire) continue;
    const prev = map.get(wire);
    if (!prev) {
      map.set(wire, {
        wire,
        name: String(r.display_name || wire),
        platforms: new Set(r.platform ? [String(r.platform)] : []),
        dimensions: Number(r.dimensions) || 0,
      });
    } else {
      if (r.platform) prev.platforms.add(String(r.platform));
      if (r.display_name && String(r.display_name).length > prev.name.length) prev.name = String(r.display_name);
      if (!prev.dimensions) prev.dimensions = Number(r.dimensions) || 0;
    }
  }
  return [...map.values()].map((x) => ({ ...x, platforms: [...x.platforms] }));
}

function fallbackMediaRows() {
  return FALLBACK_MEDIA.map(([modality, model_id, platform, display_name, meta]) => ({
    modality,
    model_id,
    platform,
    display_name,
    meta_json: JSON.stringify(meta || {}),
  }));
}

function inferVision(id, name) {
  const s = `${id || ""} ${name || ""}`.toLowerCase();
  return /(vision|vision-|\bvl\b|qwen.*vl|llava|pixtral|internvl|omni|gemini|claude|gpt-4o|gpt-4\.1|gpt-5|glm-4v|grok.*vision|\bauto\b|\bfusion\b)/.test(s);
}

function normalizeApiChat(data, dbChatMap) {
  const out = [];
  for (const item of Array.isArray(data) ? data : []) {
    const id = String(item?.id || "").trim();
    if (!id) continue;
    const db = dbChatMap?.get(id);
    const params = Array.isArray(item.supported_parameters) ? item.supported_parameters : null;
    const tools = params ? params.includes("tools") || params.includes("tool_choice") : (db?.tools ?? true);
    const reasoning = params ? params.some((p) => /reason/i.test(String(p))) : false;
    const context = Number(item.context_window ?? item.context_length ?? db?.context ?? 0) || 0;
    const name = String(item.name || db?.name || id);
    const vision = db ? !!db.vision : inferVision(id, name);
    out.push({ id, name, context, vision, tools: !!tools, reasoning });
  }
  return out;
}

async function loadSourceData(base, { includeApi = false, key = "", signal } = {}) {
  const db = await readDbCatalog();
  const dbChatMap = db ? new Map(groupChatRows(db.chatRows).map((x) => [x.id, x])) : new Map();
  let chat = [];
  if (includeApi && key) {
    try {
      const timeout = AbortSignal.timeout(4000);
      const res = await globalThis.fetch(`${base}/models`, {
        headers: { authorization: `Bearer ${key}`, accept: "application/json" },
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      });
      if (res.ok) {
        const j = await res.json();
        chat = normalizeApiChat(j?.data, dbChatMap);
      }
    } catch {
      // fall back to the local database below
    }
  }
  if (!chat.length) {
    chat = db ? groupChatRows(db.chatRows) : [];
  }
  const media = db ? groupMediaRows(db.mediaRows) : groupMediaRows(fallbackMediaRows());
  const emb = db ? groupEmbeddingRows(db.embeddingRows) : [];
  return { chat, media, emb };
}

// ---------------------------------------------------------------------------
// Model entries
// ---------------------------------------------------------------------------

function fullKinds(input = {}, output = {}) {
  const keys = ["text", "image", "audio", "video", "pdf"];
  const inObj = Object.fromEntries(keys.map((k) => [k, !!input[k]]));
  const outObj = Object.fromEntries(keys.map((k) => [k, !!output[k]]));
  return { input: inObj, output: outObj };
}

function listKinds(obj) {
  return ["text", "image", "audio", "video", "pdf"].filter((k) => obj[k] === true);
}

function baseCost() {
  return { input: 0, output: 0, cache_read: 0, cache_write: 0 };
}

function chatModelEntry(base, c) {
  const vision = !!c.vision;
  const tools = c.tools !== false;
  const input = { text: true, image: vision, audio: false, video: false, pdf: false };
  const output = { text: true, image: false, audio: false, video: false, pdf: false };
  return {
    id: c.id,
    name: c.name || c.id,
    api: { id: c.id, url: base, npm: "@ai-sdk/openai-compatible" },
    provider: { npm: "@ai-sdk/openai-compatible" },
    cost: baseCost(),
    limit: { context: c.context || 0, output: 0 },
    modalities: { input: listKinds(input), output: listKinds(output) },
    capabilities: {
      temperature: true,
      reasoning: !!c.reasoning,
      attachment: vision,
      toolcall: tools,
      input,
      output,
      interleaved: false,
    },
    release_date: "",
    variants: {},
  };
}

function simpleModelEntry(base, id, wire, name, input, output, extra = {}) {
  const kinds = fullKinds(input, output);
  return {
    id,
    name,
    api: { id: wire, url: base, npm: "@ai-sdk/openai-compatible" },
    provider: { npm: "@ai-sdk/openai-compatible" },
    cost: baseCost(),
    limit: { context: extra.context || 0, output: 0 },
    modalities: { input: listKinds(kinds.input), output: listKinds(kinds.output) },
    capabilities: {
      temperature: extra.temperature ?? false,
      reasoning: false,
      attachment: false,
      toolcall: extra.toolcall ?? false,
      input: kinds.input,
      output: kinds.output,
      interleaved: false,
    },
    release_date: "",
    variants: {},
    ...(extra.decides ? { decides: true } : {}),
  };
}

function imageModelEntry(base, id, wire, name, edit) {
  const maxRefs = edit ? 4 : 0;
  const supported = {
    aspect_ratio: { type: "enum", values: COMMON_ASPECT_RATIOS },
    input_references: { type: "range", min: 0, max: maxRefs },
  };
  const input = { text: true, image: !!edit, audio: false, video: false, pdf: false };
  const output = { text: false, image: true, audio: false, video: false, pdf: false };
  return {
    id,
    name,
    supported_parameters: supported,
    reasoning: false,
    tool_call: false,
    attachment: true,
    modalities: { input: listKinds(input), output: listKinds(output) },
    limit: { context: 0, output: 0 },
    cost: baseCost(),
    variants: {},
    provider: { npm: "@ai-sdk/openai-compatible" },
    capabilities: {
      generate: true,
      edit: !!edit,
      maxReferences: maxRefs,
      aspectRatios: COMMON_ASPECT_RATIOS,
      input,
      output,
      interleaved: false,
    },
    api: { id: wire, url: base, npm: "@ai-sdk/openai-compatible" },
  };
}

function buildCatalog(base, { chat = [], media = [], emb = [] } = {}) {
  const used = new Set();
  const entries = [];
  const maps = {
    chat: new Map(),
    image: new Map(),
    video: new Map(),
    tts: new Map(),
    stt: new Map(),
    decision: new Map(),
    translate: new Map(),
    summarize: new Map(),
    embed: new Map(),
    rerank: new Map(),
    specialist: new Map(),
  };

  // Chat models keep their real FreeLLMAPI ids.
  for (const c of chat) {
    if (!c.id || used.has(c.id)) continue;
    used.add(c.id);
    maps.chat.set(c.id, c.id);
    entries.push(chatModelEntry(base, c));
  }

  // Image models: always expose auto, then every enabled image model.
  let imageAutoName = "FreeLLMAPI 自动生图（按可用模型回退）";
  const imageGroups = media.filter((m) => m.modality === "image");
  const autoGroup = imageGroups.find((m) => m.wire === "auto");
  if (autoGroup) imageAutoName = autoGroup.name;
  {
    const id = makeId("image", "auto", used);
    maps.image.set(id, "auto");
    entries.push(imageModelEntry(base, id, "auto", imageAutoName, true));
  }
  for (const g of imageGroups) {
    if (g.wire === "auto") continue;
    const id = makeId("image", g.wire, used);
    maps.image.set(id, g.wire);
    entries.push(imageModelEntry(base, id, g.wire, g.name, g.edit));
  }

  for (const g of media.filter((m) => m.modality === "video")) {
    const id = makeId("video", g.wire, used);
    maps.video.set(id, g.wire);
    maps.video.set(g.wire, g.wire);
    entries.push(simpleModelEntry(base, id, g.wire, g.name, { text: true }, { video: true }));
  }

  for (const g of media.filter((m) => m.modality === "audio")) {
    const id = makeId("tts", g.wire, used);
    maps.tts.set(id, g.wire);
    maps.tts.set(g.wire, g.wire);
    entries.push(simpleModelEntry(base, id, g.wire, g.name, { text: true }, { audio: true }));
  }

  for (const g of media.filter((m) => m.modality === "transcription")) {
    const id = makeId("transcribe", g.wire, used);
    maps.stt.set(id, g.wire);
    maps.stt.set(g.wire, g.wire);
    entries.push(simpleModelEntry(base, id, g.wire, g.name, { audio: true }, {}));
  }

  for (const g of media.filter((m) => m.modality === "decision")) {
    const id = makeId("decision", g.wire, used);
    maps.decision.set(id, g.wire);
    maps.decision.set(g.wire, g.wire);
    const ctx = Number(g.meta?.contextWindow) || 0;
    entries.push(simpleModelEntry(base, id, g.wire, g.name, { text: true }, {}, { decides: true, context: ctx }));
  }

  for (const g of media.filter((m) => m.modality === "translation" || m.modality === "summarization")) {
    const prefix = g.modality === "translation" ? "translate" : "summarize";
    const map = g.modality === "translation" ? maps.translate : maps.summarize;
    const id = makeId(prefix, g.wire, used);
    map.set(id, g.wire);
    map.set(g.wire, g.wire);
    maps.specialist.set(id, { kind: g.modality, wire: g.wire });
    maps.specialist.set(g.wire, { kind: g.modality, wire: g.wire });
    entries.push(simpleModelEntry(base, id, g.wire, g.name, { text: true }, { text: true }, { temperature: true }));
  }

  for (const g of emb) {
    const id = makeId("embedding", g.wire, used);
    maps.embed.set(id, g.wire);
    maps.embed.set(g.wire, g.wire);
    entries.push(simpleModelEntry(base, id, g.wire, g.name, { text: true }, {}, { context: 0 }));
  }

  // FreeLLMAPI /v1/rerank has no catalog. Expose one generic entry for the
  // provider UI/tools; an empty wire means "let FreeLLMAPI choose".
  {
    const id = makeId("rerank", "auto", used);
    maps.rerank.set(id, "");
    maps.rerank.set("auto", "");
    entries.push(simpleModelEntry(base, id, "", "FreeLLMAPI Rerank（自动选择）", { text: true }, {}, { context: 0 }));
  }

  return { entries, maps };
}

function modelMap(catalog, current) {
  const out = {};
  for (const e of catalog.entries) {
    const prev = current?.models?.[e.id] || {};
    out[e.id] = {
      ...prev,
      ...e,
      api: { ...(prev.api || {}), ...(e.api || {}) },
      capabilities: { ...(prev.capabilities || {}), ...(e.capabilities || {}) },
    };
  }
  return out;
}

// ---------------------------------------------------------------------------
// Request parsing and upstream calls
// ---------------------------------------------------------------------------

async function readRequest(requestURL, init = {}) {
  let source = requestURL;
  let method = String(init.method || "GET").toUpperCase();
  let headers = new Headers(init.headers || {});
  let signal = init.signal;
  let body = init.body;
  let formData = null;

  if (typeof Request !== "undefined" && source instanceof Request) {
    method = String(init.method || source.method || method).toUpperCase();
    const merged = new Headers(source.headers);
    for (const [k, v] of new Headers(init.headers || {})) merged.set(k, v);
    headers = merged;
    signal ??= source.signal;
    if (body === undefined && method !== "GET" && method !== "HEAD") {
      body = await source.clone().arrayBuffer();
    }
    source = source.url;
  }

  const url = new URL(String(source), "http://magpie.local");
  const path = url.pathname.replace(/\/+$/, "");
  let bytes = new Uint8Array();
  if (body !== undefined && body !== null) {
    if (typeof FormData !== "undefined" && body instanceof FormData) {
      formData = body;
      bytes = new Uint8Array(await new Response(body).arrayBuffer());
    } else {
      bytes = await bytesOf(body);
    }
  }
  return { url, path, query: url.search, method, headers, bytes, formData, signal };
}

function jsonBody(req) {
  const text = new TextDecoder().decode(req.bytes).trim();
  if (!text) return {};
  let value;
  try {
    value = JSON.parse(text);
  } catch {
    throw httpError(400, "请求体不是合法 JSON");
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) throw httpError(400, "请求体必须是 JSON 对象");
  return value;
}

async function getFormData(req) {
  if (req.formData) return req.formData;
  const ct = req.headers.get("content-type") || "";
  try {
    return await new Response(req.bytes, { headers: { "content-type": ct || "multipart/form-data" } }).formData();
  } catch {
    throw httpError(400, "请求体不是合法的 multipart/form-data");
  }
}

async function upstreamFetch(url, { key, method = "POST", body, headers, signal } = {}) {
  const h = new Headers(headers || {});
  h.set("authorization", `Bearer ${key}`);
  if (body !== undefined && body !== null && !(typeof FormData !== "undefined" && body instanceof FormData) && !h.has("content-type")) {
    h.set("content-type", "application/json");
  }
  try {
    return await globalThis.fetch(url, { method, headers: h, body, signal });
  } catch (error) {
    if (signal?.aborted) throw httpError(499, "请求已取消");
    throw httpError(502, `连接本地 FreeLLMAPI 失败（${url}）：${safeMessage(error, key)}`);
  }
}

async function upstreamJson(url, { key, body, signal, method = "POST" } = {}) {
  const res = await upstreamFetch(url, {
    key,
    method,
    body: body === undefined ? undefined : JSON.stringify(body),
    headers: { accept: "application/json", "content-type": "application/json" },
    signal,
  });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch {}
  return { res, text, data };
}

function upstreamError(res, text, model) {
  return errorResponse(res.status >= 400 && res.status < 600 ? res.status : 502, explainUpstreamError(res.status, text, model));
}

function formFromEntries(entries) {
  const form = new FormData();
  for (const [k, v] of entries) form.append(k, v);
  return form;
}

// ---------------------------------------------------------------------------
// Chat / specialists
// ---------------------------------------------------------------------------

function textOfContent(content) {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  const parts = [];
  for (const part of content) {
    if (typeof part === "string") parts.push(part);
    else if (part && typeof part === "object") {
      if (typeof part.text === "string") parts.push(part.text);
      else if (typeof part.content === "string") parts.push(part.content);
    }
  }
  return parts.join("\n");
}

function lastUserText(messages) {
  if (!Array.isArray(messages)) return "";
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m?.role === "user") {
      const text = textOfContent(m.content);
      if (text.trim()) return text;
    }
  }
  return "";
}

const LANG_NAMES = {
  "中文": "zh", "汉语": "zh", "简体中文": "zh", "繁体中文": "zh", "chinese": "zh", "zh": "zh",
  "英文": "en", "英语": "en", "english": "en", "en": "en",
  "日文": "ja", "日语": "ja", "japanese": "ja", "ja": "ja",
  "韩文": "ko", "韩语": "ko", "korean": "ko", "ko": "ko",
  "法文": "fr", "法语": "fr", "french": "fr", "fr": "fr",
  "德文": "de", "德语": "de", "german": "de", "de": "de",
  "西班牙文": "es", "西班牙语": "es", "spanish": "es", "es": "es",
  "俄文": "ru", "俄语": "ru", "russian": "ru", "ru": "ru",
  "阿拉伯文": "ar", "阿拉伯语": "ar", "arabic": "ar", "ar": "ar",
  "葡萄牙文": "pt", "葡萄牙语": "pt", "portuguese": "pt", "pt": "pt",
  "意大利文": "it", "意大利语": "it", "italian": "it", "it": "it",
};

function detectTargetLanguage(text) {
  const s = String(text || "");
  const patterns = [
    /(?:翻译成|翻译为|译成|译作|翻成)\s*([A-Za-z一-龥]+)/i,
    /(?:translate|translation)(?:\s+(?:this|it|the\s+text|the\s+following))?\s+(?:in)?to\s+([A-Za-z]+)/i,
    /(?:in|to)\s+(Chinese|English|Japanese|Korean|French|German|Spanish|Russian|Arabic|Portuguese|Italian)\b/i,
  ];
  for (const p of patterns) {
    const m = p.exec(s);
    if (!m) continue;
    const v = String(m[1] || "").toLowerCase();
    if (LANG_NAMES[v]) return LANG_NAMES[v];
  }
  return "";
}

function detectLanguage(text) {
  const s = String(text || "");
  const han = (s.match(/[一-鿿]/g) || []).length;
  const kana = (s.match(/[぀-ヿ]/g) || []).length;
  const hangul = (s.match(/[가-힯]/g) || []).length;
  const cyr = (s.match(/[Ѐ-ӿ]/g) || []).length;
  const arab = (s.match(/[؀-ۿ]/g) || []).length;
  if (kana > 2) return "ja";
  if (hangul > 2) return "ko";
  if (han > 0 && han >= cyr && han >= arab) return "zh";
  if (cyr > 5) return "ru";
  if (arab > 5) return "ar";
  return "en";
}

function translationLanguages(text) {
  const source = detectLanguage(text);
  let target = detectTargetLanguage(text);
  if (!target) target = source === "zh" ? "en" : "zh";
  if (target === source) target = source === "en" ? "zh" : "en";
  return { source_language: source, target_language: target };
}

function chatCompletionResponse(body, output) {
  const id = `chatcmpl-flm-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  const created = Math.floor(Date.now() / 1000);
  const model = stripProvider(body.model || "");
  const content = String(output ?? "");
  if (body.stream) {
    const first = {
      id,
      object: "chat.completion.chunk",
      created,
      model,
      choices: [{ index: 0, delta: { role: "assistant", content }, finish_reason: null }],
    };
    const last = {
      id,
      object: "chat.completion.chunk",
      created,
      model,
      choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
    };
    const sse = `data: ${JSON.stringify(first)}\n\ndata: ${JSON.stringify(last)}\n\ndata: [DONE]\n\n`;
    return new Response(sse, {
      status: 200,
      headers: { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-cache" },
    });
  }
  return jsonResponse({
    id,
    object: "chat.completion",
    created,
    model,
    choices: [{ index: 0, message: { role: "assistant", content }, finish_reason: "stop" }],
    usage: { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 },
  });
}

async function handleSpecialistChat(body, kind, wire, { key, base }) {
  const input = lastUserText(body.messages) || String(body.input || body.prompt || "");
  if (!String(input).trim()) return errorResponse(400, "翻译/摘要请求里没有可处理的文本");
  let path;
  let payload;
  if (kind === "translation") {
    const langs = translationLanguages(input);
    path = "/text/translate";
    payload = { model: wire, input, source_language: langs.source_language, target_language: langs.target_language, stream: false };
  } else {
    path = "/text/summarize";
    payload = { model: wire, input, stream: false };
  }
  const { res, text, data } = await upstreamJson(`${base}${path}`, { key, body: payload, signal: undefined });
  if (!res.ok) return upstreamError(res, text, wire);
  const output = typeof data?.output === "string"
    ? data.output
    : typeof data?.text === "string"
      ? data.text
      : typeof data?.choices?.[0]?.message?.content === "string"
        ? data.choices[0].message.content
        : "";
  return chatCompletionResponse(body, output);
}

async function handleChat(req, { key, base, cat }) {
  const body = jsonBody(req);
  const model = stripProvider(body.model);
  const wire = cat.maps.chat.get(model) || model;
  const specialist = cat.maps.specialist.get(model) || cat.maps.specialist.get(wire);
  if (specialist) {
    const targetWire = specialist.wire;
    return handleSpecialistChat(body, specialist.kind, targetWire, { key, base });
  }
  if (body.model !== wire) body.model = wire;
  const upstream = await upstreamFetch(`${base}/chat/completions`, {
    key,
    method: "POST",
    body: JSON.stringify(body),
    headers: {
      "content-type": "application/json",
      accept: req.headers.get("accept") || "application/json",
    },
    signal: req.signal,
  });
  if (!upstream.ok) {
    const text = await upstream.text();
    return upstreamError(upstream, text, model);
  }
  return new Response(upstream.body, { status: upstream.status, headers: copyHeaders(upstream.headers) });
}

// ---------------------------------------------------------------------------
// Image
// ---------------------------------------------------------------------------

async function imageRequestBody(req) {
  const isEdits = req.path.endsWith("/images/edits");
  if (!isEdits) return jsonBody(req);
  const contentType = (req.headers.get("content-type") || "").toLowerCase();
  if (contentType.includes("multipart/form-data") || req.formData) {
    const form = await getFormData(req);
    const fields = {};
    const refs = [];
    for (const [k, v] of form.entries()) {
      if (typeof v === "string") {
        if (fields[k] === undefined) fields[k] = v;
        else if (Array.isArray(fields[k])) fields[k].push(v);
        else fields[k] = [fields[k], v];
      } else if (k === "image" || k === "image[]" || /^image[_-]?\d+$/i.test(k) || k === "reference_images") {
        const bytes = Buffer.from(await v.arrayBuffer());
        const mime = v.type || sniffMime(bytes) || "image/png";
        refs.push(`data:${mime};base64,${bytes.toString("base64")}`);
      }
    }
    const body = { ...fields };
    if (refs.length) body.image = refs.length === 1 ? refs[0] : refs;
    return body;
  }
  const body = jsonBody(req);
  if (body.image === undefined && body.images !== undefined) body.image = body.images;
  return body;
}

async function handleImage(req, { key, base, cat }) {
  if (req.method !== "POST") return errorResponse(405, "请用 POST 生成或编辑图片");
  const body = await imageRequestBody(req);
  const prompt = String(body.prompt ?? "").trim();
  if (!prompt) return errorResponse(400, "prompt 不能为空");

  let model = stripProvider(body.model || "auto");
  let wire = cat.maps.image.get(model) ?? model;
  if (!wire) wire = "auto";

  let n;
  if (body.n !== undefined) {
    n = Number(body.n);
    if (!Number.isInteger(n) || n < 1 || n > 4) return errorResponse(400, "n 必须是 1 到 4 的整数");
  }
  const size = normalizeSize(
    body.size,
    body.aspect_ratio ?? body.aspectRatio,
    body.resolution ?? body.image_size ?? body.imageSize,
  );
  const upstreamBody = { model: wire, prompt, response_format: "b64_json" };
  if (n !== undefined) upstreamBody.n = n;
  if (size) upstreamBody.size = size;
  if (body.image !== undefined) {
    const imgs = (Array.isArray(body.image) ? body.image : [body.image]).filter((x) => typeof x === "string" && x.trim());
    if (imgs.length) upstreamBody.image = imgs.length === 1 ? imgs[0] : imgs.slice(0, 4);
  }

  const { res, text, data } = await upstreamJson(`${base}/images/generations`, {
    key,
    body: upstreamBody,
    signal: req.signal,
  });
  if (!res.ok) return upstreamError(res, text, model);
  if (!Array.isArray(data?.data) || data.data.length === 0) {
    return errorResponse(502, "FreeLLMAPI 没有返回图片");
  }
  const out = data.data.map((item) => {
    if (typeof item?.b64_json === "string" && item.b64_json) {
      const bytes = Buffer.from(item.b64_json.slice(0, 64), "base64");
      return { b64_json: item.b64_json, media_type: item.media_type || sniffMime(bytes) || "image/png" };
    }
    if (typeof item?.url === "string" && item.url) {
      return { url: item.url, media_type: item.media_type || "image/png" };
    }
    return item;
  });
  return jsonResponse({
    created: data.created || Math.floor(Date.now() / 1000),
    data: out,
    model: data.model || wire,
    provider: data.provider,
  });
}

// ---------------------------------------------------------------------------
// Video (OpenAI Videos API emulation on top of FreeLLMAPI's synchronous MP4)
// ---------------------------------------------------------------------------

const VIDEO_DIR = join(process.env.XDG_CACHE_HOME || join(homedir(), ".cache"), "magpie", "freellmapi-videos");
const videoStore = new Map();

function videoFilePath(id) {
  return join(VIDEO_DIR, `${id}.mp4`);
}

function videoMetaPath(id) {
  return join(VIDEO_DIR, `${id}.json`);
}

function storeVideo(id, bytes, meta) {
  const record = { bytes, meta, at: Date.now() };
  videoStore.set(id, record);
  // bound in-memory copies
  while (videoStore.size > 8) {
    const first = videoStore.keys().next().value;
    videoStore.delete(first);
  }
  try {
    mkdirSync(VIDEO_DIR, { recursive: true });
    writeFileSync(videoFilePath(id), bytes);
    writeFileSync(videoMetaPath(id), JSON.stringify(meta || {}));
  } catch {}
}

function loadVideo(id) {
  const held = videoStore.get(id);
  if (held) return held;
  try {
    if (!existsSync(videoFilePath(id))) return null;
    const bytes = readFileSync(videoFilePath(id));
    let meta = {};
    try { meta = JSON.parse(readFileSync(videoMetaPath(id), "utf8")); } catch {}
    const record = { bytes, meta, at: Date.now() };
    videoStore.set(id, record);
    return record;
  } catch {
    return null;
  }
}

function aspectRatioFromSize(size) {
  const s = String(size || "").trim().toLowerCase();
  if (s === "16:9") return "16:9";
  if (s === "9:16") return "9:16";
  const m = /^(\d+)\s*[x×]\s*(\d+)$/.exec(s);
  if (m) {
    const w = Number(m[1]);
    const h = Number(m[2]);
    if (w > 0 && h > 0) return w >= h ? "16:9" : "9:16";
  }
  return "";
}

async function handleVideoCreate(req, { key, base, cat }) {
  const body = jsonBody(req);
  const prompt = String(body.prompt ?? "").trim();
  if (!prompt) return errorResponse(400, "prompt 不能为空");

  const model = stripProvider(body.model || "");
  let wire = cat.maps.video.get(model) ?? model;
  if (!wire) wire = "auto";

  const upstreamBody = { prompt };
  if (wire) upstreamBody.model = wire;
  const secondsRaw = body.seconds ?? body.duration;
  if (secondsRaw !== undefined && secondsRaw !== null && secondsRaw !== "") {
    const n = Number(secondsRaw);
    if (Number.isFinite(n) && n > 0) upstreamBody.duration = Math.min(120, Math.max(1, Math.round(n)));
  }
  const ratio = aspectRatioFromSize(body.size ?? body.aspect_ratio);
  if (ratio) upstreamBody.aspect_ratio = ratio;
  const image = body.input_reference || body.image || (Array.isArray(body.reference_images) ? body.reference_images[0] : body.reference_images);
  if (typeof image === "string" && image.trim()) upstreamBody.image = image.trim();
  if (body.seed !== undefined) upstreamBody.seed = body.seed;
  if (body.audio !== undefined) upstreamBody.audio = !!body.audio;

  const res = await upstreamFetch(`${base}/videos/generations`, {
    key,
    method: "POST",
    body: JSON.stringify(upstreamBody),
    headers: { "content-type": "application/json", accept: "video/mp4,application/json" },
    signal: req.signal,
  });
  if (!res.ok) {
    const text = await res.text();
    return upstreamError(res, text, model || wire);
  }
  const bytes = new Uint8Array(await res.arrayBuffer());
  if (!bytes.length) return errorResponse(502, "FreeLLMAPI 没有返回视频内容");
  const id = `flm-video-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  const createdAt = Math.floor(Date.now() / 1000);
  const meta = {
    model: wire || res.headers.get("x-model") || "auto",
    provider: res.headers.get("x-provider") || "",
    createdAt,
    seconds: upstreamBody.duration ? String(upstreamBody.duration) : undefined,
    size: body.size || undefined,
  };
  storeVideo(id, bytes, meta);
  return jsonResponse({
    id,
    object: "video",
    created_at: createdAt,
    status: "completed",
    progress: 100,
    model: meta.model,
    ...(meta.seconds ? { seconds: meta.seconds } : {}),
    ...(meta.size ? { size: meta.size } : {}),
  });
}

function videoIdFromPath(path) {
  const m = /\/videos\/([^/]+)(\/content)?$/.exec(path);
  if (!m) return null;
  return { id: decodeURIComponent(m[1]), content: !!m[2] };
}

function handleVideoGet(req, { id, content }) {
  const record = loadVideo(id);
  if (!record) return errorResponse(404, `找不到视频 ${id}（插件重启后可能已清理，请重新生成）`);
  if (content) {
    return new Response(record.bytes, {
      status: 200,
      headers: {
        "content-type": "video/mp4",
        "content-length": String(record.bytes.length),
        "cache-control": "no-store",
      },
    });
  }
  const meta = record.meta || {};
  return jsonResponse({
    id,
    object: "video",
    created_at: meta.createdAt || Math.floor(Date.now() / 1000),
    status: "completed",
    progress: 100,
    model: meta.model || "auto",
    ...(meta.seconds ? { seconds: meta.seconds } : {}),
    ...(meta.size ? { size: meta.size } : {}),
  });
}

// ---------------------------------------------------------------------------
// Speech, transcription, embeddings, rerank, decisions
// ---------------------------------------------------------------------------

async function handleSpeech(req, { key, base, cat }) {
  const body = jsonBody(req);
  const model = stripProvider(body.model || "");
  const wire = model ? (cat.maps.tts.get(model) ?? model) : "";
  if (wire) body.model = wire;
  const res = await upstreamFetch(`${base}/audio/speech`, {
    key,
    method: "POST",
    body: JSON.stringify(body),
    headers: { "content-type": "application/json", accept: req.headers.get("accept") || "audio/*" },
    signal: req.signal,
  });
  if (!res.ok) {
    const text = await res.text();
    return upstreamError(res, text, model || wire);
  }
  return new Response(res.body, { status: res.status, headers: copyHeaders(res.headers) });
}

async function handleTranscription(req, { key, base, cat }) {
  const form = await getFormData(req);
  const out = new FormData();
  let model = "";
  for (const [k, v] of form.entries()) {
    if (k === "model" && typeof v === "string") {
      model = stripProvider(v);
      const wire = cat.maps.stt.get(model) ?? model;
      out.append(k, wire);
    } else {
      out.append(k, v);
    }
  }
  const res = await upstreamFetch(`${base}/audio/transcriptions`, {
    key,
    method: "POST",
    body: out,
    headers: { accept: req.headers.get("accept") || "application/json" },
    signal: req.signal,
  });
  if (!res.ok) {
    const text = await res.text();
    return upstreamError(res, text, model || "transcription");
  }
  return new Response(res.body, { status: res.status, headers: copyHeaders(res.headers) });
}

async function handleEmbeddings(req, { key, base, cat }) {
  const body = jsonBody(req);
  const model = stripProvider(body.model || "");
  const wire = model ? (cat.maps.embed.get(model) ?? model) : "";
  if (wire) body.model = wire;
  const { res, text, data } = await upstreamJson(`${base}/embeddings`, { key, body, signal: req.signal });
  if (!res.ok) return upstreamError(res, text, model || wire);
  return jsonResponse(data ?? {}, 200);
}

async function handleRerank(req, { key, base, cat }) {
  const body = jsonBody(req);
  const model = stripProvider(body.model || "");
  if (model) {
    const wire = cat.maps.rerank.get(model) ?? model;
    if (wire) body.model = wire;
    else delete body.model;
  }
  const { res, text, data } = await upstreamJson(`${base}/rerank`, { key, body, signal: req.signal });
  if (!res.ok) return upstreamError(res, text, model || "rerank");
  return jsonResponse(data ?? {}, 200);
}

async function handleDecision(req, { key, base, cat }) {
  const body = jsonBody(req);
  const model = stripProvider(body.model || "");
  if (model) {
    const wire = cat.maps.decision.get(model) ?? model;
    body.model = wire;
  }
  const { res, text, data } = await upstreamJson(`${base}/decisions`, { key, body, signal: req.signal });
  if (!res.ok) return upstreamError(res, text, model || "decision");
  if (data) return jsonResponse(data, res.status);
  return errorResponse(502, "FreeLLMAPI 返回了非 JSON 内容");
}

// ---------------------------------------------------------------------------
// Search and tools
// ---------------------------------------------------------------------------

async function keyFromCtx(ctx) {
  if (ctx && typeof ctx.getAuth === "function") {
    try {
      const k = keyOf(await ctx.getAuth());
      if (k) return k;
    } catch {}
  }
  return readProviderKeyFromConfig();
}

function readProviderKeyFromConfig() {
  const dirs = [];
  if (process.env.MAGPIE_CONFIG_DIR) dirs.push(process.env.MAGPIE_CONFIG_DIR);
  dirs.push(join(process.env.XDG_CONFIG_HOME || join(homedir(), ".config"), "magpie"));
  if (process.env.APPDATA) dirs.push(join(process.env.APPDATA, "magpie"));
  for (const dir of [...new Set(dirs)]) {
    try {
      const p = join(dir, "plugin-auth.json");
      if (!existsSync(p)) continue;
      const j = JSON.parse(readFileSync(p, "utf8"));
      const k = keyOf(j?.[PROVIDER]);
      if (k) return k;
    } catch {}
  }
  return envKey();
}

async function doSearch({ key, base, query, count, engine, signal }) {
  const q = String(query || "").trim();
  if (!q) throw httpError(400, "query 不能为空");
  let limit = Number(count);
  if (!Number.isFinite(limit) || limit <= 0) limit = 8;
  limit = Math.min(20, Math.max(1, Math.floor(limit)));
  const body = { query: q, max_results: limit };
  if (engine) body.engine = engine;
  const { res, text, data } = await upstreamJson(`${base}/search`, { key, body, signal });
  if (!res.ok) {
    throw Object.assign(new Error(explainUpstreamError(res.status, text, engine || "search")), { status: res.status });
  }
  const results = Array.isArray(data?.results) ? data.results : [];
  const pages = results.map((r) => ({
    title: String(r?.title || ""),
    url: String(r?.url || ""),
    text: String(r?.content ?? r?.snippet ?? r?.text ?? ""),
    age: String(r?.age || r?.date || ""),
  }));
  if (data?.answer && pages.length > 0) {
    pages[0].text = `${String(data.answer)}\n\n${pages[0].text}`.trim();
  }
  return pages;
}

// ---------------------------------------------------------------------------
// Plugin export
// ---------------------------------------------------------------------------

export function FreeLLMAPI(input, options = {}) {
  const configured = options?.baseURL ?? options?.baseUrl ?? process.env.FREELLMAPI_BASE_URL ?? DEFAULT_BASE;
  const base = normalizeBase(configured);
  let cache = null;
  let cacheAt = 0;

  async function runtimeCatalog(includeApi = false, key = "", signal) {
    if (!includeApi && cache && Date.now() - cacheAt < 20000) return cache;
    const data = await loadSourceData(base, { includeApi, key, signal });
    cache = buildCatalog(base, data);
    cacheAt = Date.now();
    return cache;
  }

  async function handleRequest({ req, key }) {
    const cat = await runtimeCatalog(false);
    const path = req.path;

    if (path.endsWith("/chat/completions")) return handleChat(req, { key, base, cat });
    if (path.endsWith("/images/generations") || path.endsWith("/images/edits")) return handleImage(req, { key, base, cat });
    if (path.endsWith("/videos/generations")) return handleVideoCreate(req, { key, base, cat });
    if (path.endsWith("/videos")) {
      if (req.method === "POST") return handleVideoCreate(req, { key, base, cat });
      return errorResponse(405, "视频接口请用 POST /videos");
    }
    const vinfo = videoIdFromPath(path);
    if (vinfo && req.method === "GET") return handleVideoGet(req, vinfo);
    if (path.endsWith("/audio/speech")) return handleSpeech(req, { key, base, cat });
    if (path.endsWith("/audio/transcriptions")) return handleTranscription(req, { key, base, cat });
    if (path.endsWith("/audio/translations")) {
      return errorResponse(400, "FreeLLMAPI 没有实现 /audio/translations；请使用 /audio/transcriptions（STT）并指定模型");
    }
    if (path.endsWith("/embeddings")) return handleEmbeddings(req, { key, base, cat });
    if (path.endsWith("/rerank")) return handleRerank(req, { key, base, cat });
    if (path.endsWith("/systemone") || path.endsWith("/decisions")) return handleDecision(req, { key, base, cat });
    if (path.endsWith("/models") && req.method === "GET") {
      const res = await upstreamFetch(`${base}/models`, {
        key,
        method: "GET",
        headers: { accept: "application/json" },
        signal: req.signal,
      });
      if (!res.ok) {
        const text = await res.text();
        return upstreamError(res, text, "models");
      }
      return new Response(res.body, { status: res.status, headers: copyHeaders(res.headers) });
    }
    return errorResponse(404, `${PROVIDER} 不支持路径 ${path}`);
  }

  const search = {
    [PROVIDER]: {
      name: "FreeLLMAPI 搜索（自动回退）",
      auth: PROVIDER,
      keyOptional: true,
      async execute({ query, count = "", key = "" }, ctx = {}) {
        const k = key || (await keyFromCtx(ctx));
        if (!k) throw Object.assign(new Error(`尚未登录 FreeLLMAPI：请运行 magpie plugin login ${PROVIDER}`), { status: 401 });
        return doSearch({ key: k, base, query, count, engine: "", signal: ctx.abort || ctx.signal });
      },
    },
  };
  for (const e of SEARCH_ENGINES) {
    search[`flm-${e.provider}`] = {
      name: `${e.name} · FreeLLMAPI`,
      auth: PROVIDER,
      keyOptional: true,
      async execute({ query, count = "", key = "" }, ctx = {}) {
        const k = key || (await keyFromCtx(ctx));
        if (!k) throw Object.assign(new Error(`尚未登录 FreeLLMAPI：请运行 magpie plugin login ${PROVIDER}`), { status: 401 });
        return doSearch({ key: k, base, query, count, engine: e.id, signal: ctx.abort || ctx.signal });
      },
    };
  }

  const tools = {
    freellmapi_embed: {
      description: "用 FreeLLMAPI 的 embedding 模型生成文本向量（Magpie 当前插件 provider 不能把 embedding 模型直接暴露到 /v1/embeddings，因此用此工具调用）。",
      args: {
        type: "object",
        properties: {
          input: { type: "string", description: "要生成向量的文本" },
          inputs: { type: "array", items: { type: "string" }, description: "多条文本（可替代 input）" },
          model: { type: "string", description: "FreeLLMAPI embedding 模型 ID（可省略，由 FreeLLMAPI 选择）" },
          dimensions: { type: "integer", description: "可选输出维度" },
          input_type: { type: "string", description: "可选 input_type，如 search_document / search_query" },
        },
      },
      async execute(args = {}, ctx = {}) {
        const key = readProviderKeyFromConfig();
        if (!key) throw new Error(`尚未登录 FreeLLMAPI：请运行 magpie plugin login ${PROVIDER}`);
        const cat = await runtimeCatalog(false);
        const raw = stripProvider(args.model || "");
        const wire = raw ? (cat.maps.embed.get(raw) ?? raw) : "";
        const input = args.inputs !== undefined ? args.inputs : args.input;
        if (input === undefined || input === null || input === "") throw new Error("input 或 inputs 不能为空");
        const body = { input };
        if (wire) body.model = wire;
        if (args.dimensions !== undefined && args.dimensions !== null) body.dimensions = Number(args.dimensions);
        if (args.input_type) body.input_type = String(args.input_type);
        const { res, text, data } = await upstreamJson(`${base}/embeddings`, { key, body, signal: ctx.abort || ctx.signal });
        if (!res.ok) throw Object.assign(new Error(explainUpstreamError(res.status, text, raw || "embedding")), { status: res.status });
        return data ?? {};
      },
    },
    freellmapi_rerank: {
      description: "用 FreeLLMAPI 的 /v1/rerank 对候选文档按查询相关性重排（Magpie 当前插件 provider 不能把 rerank 模型直接暴露到 /v1/rerank，因此用此工具调用）。",
      args: {
        type: "object",
        properties: {
          query: { type: "string", description: "查询文本" },
          documents: { type: "array", items: { type: "string" }, description: "候选文档列表" },
          model: { type: "string", description: "可选 rerank 模型 ID（省略时 FreeLLMAPI 自动选择）" },
          top_n: { type: "integer", description: "可选返回前 N 条" },
        },
        required: ["query", "documents"],
      },
      async execute(args = {}, ctx = {}) {
        const key = readProviderKeyFromConfig();
        if (!key) throw new Error(`尚未登录 FreeLLMAPI：请运行 magpie plugin login ${PROVIDER}`);
        const cat = await runtimeCatalog(false);
        const raw = stripProvider(args.model || "");
        const wire = raw ? (cat.maps.rerank.get(raw) ?? raw) : "";
        const body = { query: String(args.query || ""), documents: Array.isArray(args.documents) ? args.documents.map(String) : [] };
        if (wire) body.model = wire;
        if (args.top_n !== undefined && args.top_n !== null) body.top_n = Number(args.top_n);
        if (!body.query.trim()) throw new Error("query 不能为空");
        if (!body.documents.length) throw new Error("documents 不能为空");
        const { res, text, data } = await upstreamJson(`${base}/rerank`, { key, body, signal: ctx.abort || ctx.signal });
        if (!res.ok) throw Object.assign(new Error(explainUpstreamError(res.status, text, raw || "rerank")), { status: res.status });
        return data ?? {};
      },
    },
    freellmapi_search: {
      description: "使用 FreeLLMAPI 的 /v1/search（Tavily、Exa、Brave 等引擎池）搜索网页，返回标题、链接和摘要。",
      args: {
        type: "object",
        properties: {
          query: { type: "string", description: "搜索词" },
          count: { type: "integer", description: "返回结果数，1-20，默认 8" },
          engine: { type: "string", description: "可选引擎 ID，例如 tavily-search、exa-search、brave-search" },
        },
        required: ["query"],
      },
      async execute(args = {}, ctx = {}) {
        const key = readProviderKeyFromConfig();
        if (!key) throw new Error(`尚未登录 FreeLLMAPI：请运行 magpie plugin login ${PROVIDER}`);
        const results = await doSearch({
          key,
          base,
          query: args.query,
          count: args.count,
          engine: String(args.engine || ""),
          signal: ctx.abort || ctx.signal,
        });
        return { query: String(args.query || ""), results };
      },
    },
  };

  return {
    config: async (cfg) => {
      cfg.provider ??= {};
      const p = (cfg.provider[PROVIDER] ??= {});
      p.name ??= "FreeLLMAPI";
      p.npm ??= "@ai-sdk/openai-compatible";
      p.api ??= base;
      p.decide = true;
      const cat = await runtimeCatalog(false);
      p.models = { ...modelMap(cat, null), ...(p.models ?? {}) };
    },

    provider: {
      id: PROVIDER,
      models: async (current, { auth, signal } = {}) => {
        const key = keyOf(auth) || envKey();
        const cat = await runtimeCatalog(true, key, signal);
        return modelMap(cat, current);
      },
    },

    auth: {
      provider: PROVIDER,
      methods: [{
        type: "api",
        label: "FreeLLMAPI API Key",
        labels: { zh: "FreeLLMAPI API Key" },
        placeholder: "FreeLLMAPI API Key",
      }],
      loader: async (getAuth) => {
        let key = "";
        try { key = keyOf(await getAuth?.()); } catch {}
        key ||= envKey();
        return {
          baseURL: base,
          fetch: async (requestURL, init = {}) => {
            try {
              const req = await readRequest(requestURL, init);
              let currentKey = key;
              if (!currentKey) {
                try { currentKey = keyOf(await getAuth?.()); } catch {}
              }
              currentKey ||= envKey();
              if (!currentKey) {
                return errorResponse(401, `尚未登录 FreeLLMAPI：请运行 \`magpie plugin login ${PROVIDER}\` 填入 FreeLLMAPI 的 API Key（默认地址 ${DEFAULT_BASE}）。`);
              }
              return await handleRequest({ req, key: currentKey });
            } catch (error) {
              const status = Number(error?.status) || 502;
              return errorResponse(status, safeMessage(error, key));
            }
          },
        };
      },
    },

    search,
    tool: tools,
  };
}

export const _internal = {
  PROVIDER,
  DEFAULT_BASE,
  normalizeBase,
  normalizeSize,
  explainUpstreamError,
  translationLanguages,
  buildCatalog,
  fallbackMediaRows,
};
