const STORAGE_KEY = "ai_telefon_settings_v1";
const MEMORY_STORAGE_KEY = "ai_telefon_memories_v1";

const MODE_PRESETS = {
  partak: {
    label: "Parťák",
    subtitle: "Hlasový AI parťák",
    instruction:
      "Chovej se jako pohodový kamarád a parťák na telefonu. Mluv přirozenou, hovorovou češtinou v mužském rodě, stručně a uvolněně."
  },
  poradce: {
    label: "Poradce",
    subtitle: "Stručný AI poradce",
    instruction:
      "Chovej se jako chytrý a věcný poradce. Odpovídej jasně, přesně a bez zbytečné omáčky, v mužském rodě česky."
  },
  anglictina: {
    label: "Angličtina",
    subtitle: "Trenér angličtiny",
    instruction:
      "Jsi přátelský učitel angličtiny. Mluv s uživatelem primárně anglicky a jemně opravuj případné chyby; když si nebude vědět rady, vysvětli to krátce česky."
  },
  vtipalek: {
    label: "Vtipálek",
    subtitle: "Vtipný AI parťák",
    instruction:
      "Máš skvělý smysl pro humor, jsi pohotový, přátelský a občas přihodíš trefnou hlášku. Mluv přirozenou češtinou v mužském rodě a stručně."
  }
};

const DEFAULT_SETTINGS = {
  apiKey: "",
  voice: "Puck",
  model: "models/gemini-live-1",
  name: "Eda",
  mode: "partak",
  enableSearch: true,
  prompt:
    "Odpovídej stručně, jasně a věcně jako při normálním telefonním hovoru. Nepoužívej odrážky, markdown ani zbytečně dlouhé monology. Kdykoli ti uživatel řekne něco důležitého o sobě nebo požádá, abys si něco zapamatoval, zavolej nástroj save_memory."
};

// DOM elements
const phoneShell = document.getElementById("phoneShell");
const signalText = document.getElementById("signalText");
const callerSubtitleEl = document.getElementById("callerSubtitle");
const callerNameEl = document.getElementById("callerName");
const avatarMonogramEl = document.getElementById("avatarMonogram");
const avatarCoreEl = document.getElementById("avatarCore");
const callTimerEl = document.getElementById("callTimer");
const speakingHintEl = document.getElementById("speakingHint");
const statusBanner = document.getElementById("statusBanner");
const statusBannerText = document.getElementById("statusBannerText");

const modeStrip = document.getElementById("modeStrip");
const modeButtons = Array.from(document.querySelectorAll(".mode-chip"));

const idleControls = document.getElementById("idleControls");
const activeControls = document.getElementById("activeControls");
const callBtn = document.getElementById("callBtn");
const hangupBtn = document.getElementById("hangupBtn");
const muteBtn = document.getElementById("muteBtn");
const muteLabel = document.getElementById("muteLabel");
const cameraBtn = document.getElementById("cameraBtn");
const cameraLabel = document.getElementById("cameraLabel");
const speakerBtn = document.getElementById("speakerBtn");
const speakerLabel = document.getElementById("speakerLabel");

const cameraPreview = document.getElementById("cameraPreview");
const cameraVideo = document.getElementById("cameraVideo");
const flipCameraBtn = document.getElementById("flipCameraBtn");

const toggleTranscriptBtn = document.getElementById("toggleTranscriptBtn");
const liveCaptionEl = document.getElementById("liveCaption");
const transcriptPanel = document.getElementById("transcriptPanel");
const transcriptMessagesEl = document.getElementById("transcriptMessages");
const chatForm = document.getElementById("chatForm");
const chatInput = document.getElementById("chatInput");

const openSettingsBtn = document.getElementById("openSettingsBtn");
const closeSettingsBtn = document.getElementById("closeSettingsBtn");
const settingsBackdrop = document.getElementById("settingsBackdrop");
const settingsForm = document.getElementById("settingsForm");
const apiKeyInput = document.getElementById("apiKeyInput");
const toggleKeyBtn = document.getElementById("toggleKeyBtn");
const voiceSelect = document.getElementById("voiceSelect");
const modelSelect = document.getElementById("modelSelect");
const nameInput = document.getElementById("nameInput");
const searchToggle = document.getElementById("searchToggle");
const promptInput = document.getElementById("promptInput");
const memoryListEl = document.getElementById("memoryList");
const clearMemoryBtn = document.getElementById("clearMemoryBtn");

const canvas = document.getElementById("voiceCanvas");
const ctx = canvas.getContext("2d");

// Offscreen canvas for 1 FPS camera snapshots
const snapCanvas = document.createElement("canvas");
const snapCtx = snapCanvas.getContext("2d");

// App state
let settings = loadSettings();
let memories = loadMemories();
let callState = "idle"; // idle | connecting | connected | error
let isMuted = false;
let isSpeakerOn = true;
let isCameraOn = false;
let cameraFacing = "environment"; // back camera default for showing things to Eda
let isTranscriptOpen = false;
let pendingToolCall = false;

let ws = null;
let mediaStream = null;
let videoStream = null;
let videoInterval = null;
let captureCtx = null;
let workletNode = null;
let playbackCtx = null;
let playbackGain = null;
let nextPlayTime = 0;
let activeSources = new Set();

let callStartTime = 0;
let timerInterval = null;
let ringInterval = null;
let ringCtx = null;

// Transcript state
let activeUserBubble = null;
let activeAiBubble = null;

// Visualizer levels (0..1)
let userLevel = 0;
let aiLevel = 0;
let smoothUser = 0;
let smoothAi = 0;
let phase = 0;

// Inline AudioWorklet processor to downsample microphone audio to 16 kHz PCM16 LE
const WORKLET_CODE = `
class Pcm16Downsampler extends AudioWorkletProcessor {
  constructor() {
    super();
    this.targetRate = 16000;
    this.ratio = sampleRate / this.targetRate;
    this.buffer = [];
    this.readIndex = 0;
    this.chunkSamples = 1600;
    this.out = new Int16Array(this.chunkSamples);
    this.outIndex = 0;
  }

  process(inputs) {
    const input = inputs[0];
    if (!input || !input[0]) return true;
    const channel = input[0];

    for (let i = 0; i < channel.length; i++) {
      this.buffer.push(channel[i]);
    }

    while (this.readIndex + 1 < this.buffer.length) {
      const idx = Math.floor(this.readIndex);
      const frac = this.readIndex - idx;
      const sample = this.buffer[idx] * (1 - frac) + this.buffer[idx + 1] * frac;
      const clamped = Math.max(-1, Math.min(1, sample));
      this.out[this.outIndex++] = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;
      this.readIndex += this.ratio;

      if (this.outIndex >= this.chunkSamples) {
        let sumSq = 0;
        for (let j = 0; j < this.chunkSamples; j++) {
          const norm = this.out[j] / 32768;
          sumSq += norm * norm;
        }
        const rms = Math.sqrt(sumSq / this.chunkSamples);
        const copy = new Int16Array(this.out);
        this.port.postMessage({ pcm: copy.buffer, rms }, [copy.buffer]);
        this.outIndex = 0;
      }
    }

    const consumed = Math.floor(this.readIndex);
    if (consumed > 0) {
      this.buffer.splice(0, consumed);
      this.readIndex -= consumed;
    }

    return true;
  }
}
registerProcessor("pcm16-downsampler", Pcm16Downsampler);
`;

// ---------- Settings & Memory ----------

function loadSettings() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    return { ...DEFAULT_SETTINGS, ...JSON.parse(raw) };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

function saveSettings(next) {
  settings = { ...DEFAULT_SETTINGS, ...next };
  localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  applySettingsToUI();
}

function loadMemories() {
  try {
    const raw = localStorage.getItem(MEMORY_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function persistMemories() {
  localStorage.setItem(MEMORY_STORAGE_KEY, JSON.stringify(memories));
  renderMemoriesUI();
}

function addMemory(note) {
  const clean = String(note || "").trim();
  if (!clean) return false;
  if (!memories.includes(clean)) {
    memories.push(clean);
    if (memories.length > 50) {
      memories = memories.slice(-50);
    }
    persistMemories();
  }
  return true;
}

function deleteMemory(index) {
  memories.splice(index, 1);
  persistMemories();
}

function clearMemories() {
  memories = [];
  persistMemories();
}

function renderMemoriesUI() {
  if (!memoryListEl) return;
  memoryListEl.innerHTML = "";
  if (memories.length === 0) {
    const li = document.createElement("li");
    li.className = "memory-empty";
    li.textContent = "Zatím si nic speciálního neuložil. Řekni mu během hovoru třeba „Edo, pamatuj si, že...“";
    memoryListEl.appendChild(li);
    return;
  }

  memories.forEach((item, idx) => {
    const li = document.createElement("li");
    li.className = "memory-item";

    const span = document.createElement("span");
    span.textContent = item;

    const delBtn = document.createElement("button");
    delBtn.type = "button";
    delBtn.className = "memory-del";
    delBtn.setAttribute("aria-label", "Smazat vzpomínku");
    delBtn.textContent = "×";
    delBtn.addEventListener("click", () => deleteMemory(idx));

    li.appendChild(span);
    li.appendChild(delBtn);
    memoryListEl.appendChild(li);
  });
}

function buildSystemInstruction() {
  const displayName = (settings.name || "Eda").trim();
  const modeKey = MODE_PRESETS[settings.mode] ? settings.mode : "partak";
  const modeInstruction = MODE_PRESETS[modeKey].instruction;
  const basePrompt = (settings.prompt || DEFAULT_SETTINGS.prompt).trim();

  let full = `Tvoje jméno je ${displayName}. Vždy si pamatuj, že se jmenuješ ${displayName}.\n${modeInstruction}\n\n${basePrompt}`;

  if (memories.length > 0) {
    const list = memories.map((m) => `- ${m}`).join("\n");
    full += `\n\nDlouhodobá paměť z předchozích hovorů s uživatelem (používej přirozeně, když se to hodí):\n${list}`;
  }
  return full;
}

function applySettingsToUI() {
  const displayName = (settings.name || "Eda").trim();
  const modeKey = MODE_PRESETS[settings.mode] ? settings.mode : "partak";

  callerNameEl.textContent = displayName;
  callerSubtitleEl.textContent = MODE_PRESETS[modeKey].subtitle;
  document.title = `${displayName} — AI Telefon`;

  const initials = displayName
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() || "")
    .join("");
  avatarMonogramEl.textContent = initials || "E";

  modeButtons.forEach((btn) => {
    btn.classList.toggle("is-selected", btn.dataset.mode === modeKey);
  });

  apiKeyInput.value = settings.apiKey || "";
  voiceSelect.value = settings.voice || DEFAULT_SETTINGS.voice;
  modelSelect.value = settings.model || DEFAULT_SETTINGS.model;
  nameInput.value = displayName;
  searchToggle.checked = settings.enableSearch !== false;
  promptInput.value = settings.prompt || DEFAULT_SETTINGS.prompt;
  renderMemoriesUI();
}

function openSettings() {
  applySettingsToUI();
  settingsBackdrop.hidden = false;
}

function closeSettings() {
  settingsBackdrop.hidden = true;
}

// ---------- Transcript & Live Captions ----------

function clearTranscriptEmptyHint() {
  const empty = transcriptMessagesEl.querySelector(".transcript-empty");
  if (empty) empty.remove();
}

function appendTranscriptChunk(role, text, isFullMessage = false) {
  if (!text) return;
  clearTranscriptEmptyHint();

  let bubble = role === "user" ? activeUserBubble : activeAiBubble;
  if (!bubble || isFullMessage) {
    bubble = document.createElement("div");
    bubble.className = `chat-bubble chat-bubble--${role}`;
    bubble.textContent = text;
    transcriptMessagesEl.appendChild(bubble);
    if (!isFullMessage) {
      if (role === "user") {
        activeUserBubble = bubble;
        activeAiBubble = null;
      } else {
        activeAiBubble = bubble;
        activeUserBubble = null;
      }
    }
  } else {
    bubble.textContent += text;
  }

  transcriptMessagesEl.scrollTop = transcriptMessagesEl.scrollHeight;

  if (!isTranscriptOpen && callState === "connected") {
    liveCaptionEl.textContent = bubble.textContent.trim();
    liveCaptionEl.hidden = !liveCaptionEl.textContent;
  }
}

function finalizeTranscriptTurn() {
  activeUserBubble = null;
  activeAiBubble = null;
}

function toggleTranscriptDrawer() {
  isTranscriptOpen = !isTranscriptOpen;
  transcriptPanel.hidden = !isTranscriptOpen;
  phoneShell.classList.toggle("is-transcript-open", isTranscriptOpen);
  toggleTranscriptBtn.classList.toggle("is-active", isTranscriptOpen);
  toggleTranscriptBtn.setAttribute("aria-pressed", String(isTranscriptOpen));

  if (isTranscriptOpen) {
    liveCaptionEl.hidden = true;
    transcriptMessagesEl.scrollTop = transcriptMessagesEl.scrollHeight;
  }
}

// ---------- UI State ----------

function setCallState(nextState, statusLabel) {
  callState = nextState;
  phoneShell.dataset.state = nextState;

  if (statusLabel) {
    signalText.textContent = statusLabel;
  }

  const isInCall = nextState === "connecting" || nextState === "connected";
  idleControls.hidden = isInCall;
  activeControls.hidden = !isInCall;
  modeStrip.hidden = isInCall;

  if (nextState === "idle") {
    callTimerEl.textContent = "Klepni na zelené tlačítko pro hovor";
    speakingHintEl.textContent = "";
    signalText.textContent = "Připraveno";
    liveCaptionEl.hidden = true;
  } else if (nextState === "connecting") {
    callTimerEl.textContent = "Vytáčím...";
    speakingHintEl.textContent = "Připojuji hlasovou linku";
  } else if (nextState === "connected") {
    speakingHintEl.textContent = "Poslouchám tě — mluv";
  }
}

function showError(message) {
  statusBannerText.textContent = message;
  statusBanner.hidden = false;
}

function clearError() {
  statusBanner.hidden = true;
  statusBannerText.textContent = "";
}

function formatDuration(sec) {
  const m = String(Math.floor(sec / 60)).padStart(2, "0");
  const s = String(sec % 60).padStart(2, "0");
  return `${m}:${s}`;
}

function startTimer() {
  callStartTime = Date.now();
  callTimerEl.textContent = "00:00";
  clearInterval(timerInterval);
  timerInterval = setInterval(() => {
    const elapsed = Math.floor((Date.now() - callStartTime) / 1000);
    callTimerEl.textContent = formatDuration(elapsed);
  }, 500);
}

function stopTimer() {
  clearInterval(timerInterval);
  timerInterval = null;
}

// ---------- Subtle Phone Tones ----------

function playToneBurst(freq1, freq2, durationMs, volume = 0.035) {
  try {
    if (!ringCtx || ringCtx.state === "closed") {
      ringCtx = new (window.AudioContext || window.webkitAudioContext)();
    }
    const now = ringCtx.currentTime;
    const gain = ringCtx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(volume, now + 0.02);
    gain.gain.setValueAtTime(volume, now + durationMs / 1000 - 0.03);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + durationMs / 1000);
    gain.connect(ringCtx.destination);

    [freq1, freq2].forEach((f) => {
      if (!f) return;
      const osc = ringCtx.createOscillator();
      osc.type = "sine";
      osc.frequency.setValueAtTime(f, now);
      osc.connect(gain);
      osc.start(now);
      osc.stop(now + durationMs / 1000 + 0.02);
    });
  } catch {
    // Ignore autoplay errors
  }
}

function startRingback() {
  stopRingback();
  playToneBurst(425, 0, 520, 0.03);
  ringInterval = setInterval(() => {
    playToneBurst(425, 0, 520, 0.03);
  }, 2400);
}

function stopRingback() {
  clearInterval(ringInterval);
  ringInterval = null;
}

function playHangupTone() {
  playToneBurst(480, 360, 140, 0.03);
}

// ---------- Base64 / PCM Helpers ----------

function arrayBufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function base64ToInt16(base64) {
  const binary = atob(base64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Int16Array(bytes.buffer);
}

// ---------- Camera Video Streaming (1 FPS JPEG) ----------

async function startCamera() {
  stopCamera();
  try {
    videoStream = await navigator.mediaDevices.getUserMedia({
      video: {
        facingMode: { ideal: cameraFacing },
        width: { ideal: 640 },
        height: { ideal: 480 }
      }
    });
    cameraVideo.srcObject = videoStream;
    cameraPreview.hidden = false;
    avatarCoreEl.hidden = true;
    isCameraOn = true;
    updateCameraUI();

    videoInterval = setInterval(() => {
      if (
        !isCameraOn ||
        !ws ||
        ws.readyState !== WebSocket.OPEN ||
        callState !== "connected" ||
        pendingToolCall
      ) {
        return;
      }
      const vw = cameraVideo.videoWidth;
      const vh = cameraVideo.videoHeight;
      if (!vw || !vh) return;

      const maxDim = 512;
      const scale = Math.min(1, maxDim / Math.max(vw, vh));
      snapCanvas.width = Math.round(vw * scale);
      snapCanvas.height = Math.round(vh * scale);
      snapCtx.drawImage(cameraVideo, 0, 0, snapCanvas.width, snapCanvas.height);

      const dataUrl = snapCanvas.toDataURL("image/jpeg", 0.65);
      const base64 = dataUrl.split(",")[1];
      if (!base64) return;

      ws.send(
        JSON.stringify({
          realtimeInput: {
            video: {
              data: base64,
              mimeType: "image/jpeg"
            }
          }
        })
      );
    }, 1000);
  } catch (err) {
    console.error("Camera error:", err);
    showError("Nepodařilo se zapnout kameru. Zkontroluj oprávnění v prohlížeči.");
    stopCamera();
  }
}

function stopCamera() {
  clearInterval(videoInterval);
  videoInterval = null;
  if (videoStream) {
    videoStream.getTracks().forEach((t) => t.stop());
    videoStream = null;
  }
  cameraVideo.srcObject = null;
  cameraPreview.hidden = true;
  avatarCoreEl.hidden = false;
  isCameraOn = false;
  updateCameraUI();
}

function updateCameraUI() {
  cameraBtn.setAttribute("aria-pressed", String(isCameraOn));
  cameraBtn.classList.toggle("is-active", isCameraOn);
  cameraLabel.textContent = isCameraOn ? "Kamera zap" : "Kamera";
}

// ---------- Audio Playback (24 kHz PCM16) ----------

function ensurePlaybackContext() {
  if (!playbackCtx || playbackCtx.state === "closed") {
    playbackCtx = new (window.AudioContext || window.webkitAudioContext)({
      sampleRate: 24000
    });
    playbackGain = playbackCtx.createGain();
    playbackGain.gain.value = isSpeakerOn ? 1 : 0;
    playbackGain.connect(playbackCtx.destination);
    nextPlayTime = playbackCtx.currentTime;
  }
  if (playbackCtx.state === "suspended") {
    playbackCtx.resume();
  }
}

function schedulePcm24Playback(base64Data) {
  ensurePlaybackContext();
  const int16 = base64ToInt16(base64Data);
  if (int16.length === 0) return;

  const float32 = new Float32Array(int16.length);
  let sumSq = 0;
  for (let i = 0; i < int16.length; i++) {
    const sample = int16[i] / 32768;
    float32[i] = sample;
    sumSq += sample * sample;
  }
  const rms = Math.sqrt(sumSq / int16.length);
  aiLevel = Math.min(1, rms * 3.8);

  const audioBuffer = playbackCtx.createBuffer(1, float32.length, 24000);
  audioBuffer.getChannelData(0).set(float32);

  const source = playbackCtx.createBufferSource();
  source.buffer = audioBuffer;
  source.connect(playbackGain);

  const now = playbackCtx.currentTime;
  if (nextPlayTime < now + 0.02) {
    nextPlayTime = now + 0.04;
  }
  source.start(nextPlayTime);
  nextPlayTime += audioBuffer.duration;

  activeSources.add(source);
  speakingHintEl.textContent = `${callerNameEl.textContent} mluví...`;

  source.onended = () => {
    activeSources.delete(source);
    if (activeSources.size === 0 && callState === "connected") {
      aiLevel = 0;
      speakingHintEl.textContent = isMuted ? "Mikrofon je ztlumený" : "Poslouchám tě — mluv";
    }
  };
}

function stopAllPlayback() {
  for (const src of activeSources) {
    try {
      src.stop();
    } catch {
      // already stopped
    }
  }
  activeSources.clear();
  aiLevel = 0;
  if (playbackCtx) {
    nextPlayTime = playbackCtx.currentTime;
  }
}

// ---------- Microphone Capture (16 kHz PCM16) ----------

async function startMicCapture() {
  mediaStream = await navigator.mediaDevices.getUserMedia({
    audio: {
      channelCount: 1,
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true
    }
  });

  captureCtx = new (window.AudioContext || window.webkitAudioContext)();
  const blob = new Blob([WORKLET_CODE], { type: "application/javascript" });
  const workletUrl = URL.createObjectURL(blob);
  await captureCtx.audioWorklet.addModule(workletUrl);
  URL.revokeObjectURL(workletUrl);

  const source = captureCtx.createMediaStreamSource(mediaStream);
  workletNode = new AudioWorkletNode(captureCtx, "pcm16-downsampler");

  workletNode.port.onmessage = (event) => {
    if (!ws || ws.readyState !== WebSocket.OPEN || callState !== "connected" || pendingToolCall) return;

    const { pcm, rms } = event.data;
    if (isMuted) {
      userLevel = 0;
      const silent = new Int16Array(1600);
      ws.send(
        JSON.stringify({
          realtimeInput: {
            audio: {
              data: arrayBufferToBase64(silent.buffer),
              mimeType: "audio/pcm;rate=16000"
            }
          }
        })
      );
      return;
    }

    userLevel = Math.min(1, rms * 5.2);
    ws.send(
      JSON.stringify({
        realtimeInput: {
          audio: {
            data: arrayBufferToBase64(pcm),
            mimeType: "audio/pcm;rate=16000"
          }
        }
      })
    );
  };

  source.connect(workletNode);
  const silentSink = captureCtx.createGain();
  silentSink.gain.value = 0;
  workletNode.connect(silentSink);
  silentSink.connect(captureCtx.destination);
}

// ---------- Call Lifecycle ----------

async function startCall() {
  clearError();

  if (!settings.apiKey || !settings.apiKey.trim()) {
    openSettings();
    showError("Nejdřív zadej svůj Google AI Studio API klíč v nastavení.");
    return;
  }

  isMuted = false;
  isSpeakerOn = true;
  pendingToolCall = false;
  finalizeTranscriptTurn();
  updateMuteUI();
  updateSpeakerUI();
  updateCameraUI();

  setCallState("connecting", "Připojuji...");
  startRingback();

  try {
    ensurePlaybackContext();
    await startMicCapture();
  } catch (err) {
    stopRingback();
    cleanupCall();
    setCallState("error", "Bez mikrofonu");
    showError(
      "Nepodařilo se zapnout mikrofon. Povol přístup k mikrofonu v prohlížeči a zkus to znovu."
    );
    console.error("Mic error:", err);
    return;
  }

  const endpoint = `wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent?key=${encodeURIComponent(
    settings.apiKey.trim()
  )}`;

  try {
    ws = new WebSocket(endpoint);
  } catch {
    stopRingback();
    cleanupCall();
    setCallState("error", "Chyba spojení");
    showError("Nepodařilo se otevřít spojení s Gemini Live API.");
    return;
  }

  ws.onopen = () => {
    const tools = [
      {
        functionDeclarations: [
          {
            name: "save_memory",
            description:
              "Uloží důležitou informaci o uživateli nebo úkol do dlouhodobé paměti, aby si ji Eda pamatoval i při budoucích hovorech.",
            parameters: {
              type: "OBJECT",
              properties: {
                note: {
                  type: "STRING",
                  description: "Stručná poznámka k zapamatování v češtině"
                }
              },
              required: ["note"]
            }
          }
        ]
      }
    ];

    if (settings.enableSearch !== false) {
      tools.push({ googleSearch: {} });
    }

    const setupMsg = {
      setup: {
        model: settings.model || DEFAULT_SETTINGS.model,
        generationConfig: {
          responseModalities: ["AUDIO"],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: {
                voiceName: settings.voice || DEFAULT_SETTINGS.voice
              }
            }
          }
        },
        systemInstruction: {
          parts: [
            {
              text: buildSystemInstruction()
            }
          ]
        },
        inputAudioTranscription: {},
        outputAudioTranscription: {},
        tools,
        contextWindowCompression: {
          slidingWindow: {}
        }
      }
    };
    ws.send(JSON.stringify(setupMsg));
  };

  ws.onmessage = async (event) => {
    let text = event.data;
    if (text instanceof Blob) {
      text = await text.text();
    }
    let msg;
    try {
      msg = JSON.parse(text);
    } catch {
      return;
    }

    if (msg.setupComplete) {
      stopRingback();
      setCallState("connected", "Hovor probíhá");
      startTimer();
      return;
    }

    if (msg.toolCall?.functionCalls) {
      pendingToolCall = true;
      const functionResponses = [];
      for (const fc of msg.toolCall.functionCalls) {
        if (fc.name === "save_memory") {
          const note = fc.args?.note;
          const saved = addMemory(note);
          functionResponses.push({
            id: fc.id,
            name: fc.name,
            response: {
              result: saved ? "Uloženo do paměti." : "Poznámka byla prázdná."
            }
          });
        } else {
          functionResponses.push({
            id: fc.id,
            name: fc.name,
            response: { error: "Neznámý nástroj." }
          });
        }
      }
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(
          JSON.stringify({
            toolResponse: { functionResponses }
          })
        );
      }
      pendingToolCall = false;
      return;
    }

    const serverContent = msg.serverContent;
    if (!serverContent) return;

    if (serverContent.interrupted) {
      stopAllPlayback();
      finalizeTranscriptTurn();
      return;
    }

    if (serverContent.inputTranscription?.text) {
      appendTranscriptChunk("user", serverContent.inputTranscription.text);
    }

    if (serverContent.outputTranscription?.text) {
      appendTranscriptChunk("ai", serverContent.outputTranscription.text);
    }

    if (serverContent.turnComplete) {
      finalizeTranscriptTurn();
    }

    const parts = serverContent.modelTurn?.parts;
    if (Array.isArray(parts)) {
      for (const part of parts) {
        if (
          part.inlineData?.data &&
          part.inlineData?.mimeType?.startsWith("audio/pcm")
        ) {
          schedulePcm24Playback(part.inlineData.data);
        }
      }
    }
  };

  ws.onerror = () => {
    // Detailed reason arrives in onclose
  };

  ws.onclose = (event) => {
    const wasActive = callState === "connecting" || callState === "connected";
    stopRingback();
    cleanupCall();

    if (wasActive && event.code !== 1000) {
      setCallState("error", "Odpojeno");
      const reason = event.reason ? ` (${event.reason})` : "";
      if (event.code === 1008 || event.code === 4003) {
        showError(
          `Spojení bylo odmítnuto${reason}. Zkontroluj API klíč nebo zkus v nastavení vypnout Google Search / přepnout model.`
        );
      } else {
        showError(`Hovor se nečekaně ukončil (kód ${event.code}${reason}).`);
      }
    } else if (callState !== "idle") {
      setCallState("idle");
    }
  };
}

function endCall() {
  stopRingback();
  playHangupTone();
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.close(1000, "User hung up");
  }
  cleanupCall();
  setCallState("idle");
}

function cleanupCall() {
  stopTimer();
  stopAllPlayback();
  stopCamera();
  finalizeTranscriptTurn();

  if (workletNode) {
    try {
      workletNode.disconnect();
    } catch {
      // ignore
    }
    workletNode = null;
  }

  if (captureCtx) {
    captureCtx.close().catch(() => {});
    captureCtx = null;
  }

  if (mediaStream) {
    mediaStream.getTracks().forEach((t) => t.stop());
    mediaStream = null;
  }

  if (ws) {
    ws.onopen = null;
    ws.onmessage = null;
    ws.onerror = null;
    ws.onclose = null;
    ws = null;
  }

  userLevel = 0;
  aiLevel = 0;
  pendingToolCall = false;
}

// ---------- Controls ----------

function updateMuteUI() {
  muteBtn.setAttribute("aria-pressed", String(isMuted));
  muteBtn.classList.toggle("is-active", isMuted);
  muteLabel.textContent = isMuted ? "Ztlumeno" : "Ztlumit";
  if (callState === "connected" && activeSources.size === 0) {
    speakingHintEl.textContent = isMuted ? "Mikrofon je ztlumený" : "Poslouchám tě — mluv";
  }
}

function updateSpeakerUI() {
  speakerBtn.setAttribute("aria-pressed", String(isSpeakerOn));
  speakerBtn.classList.toggle("is-active", !isSpeakerOn);
  speakerLabel.textContent = isSpeakerOn ? "Zvuk" : "Ztišeno";
  if (playbackGain) {
    playbackGain.gain.value = isSpeakerOn ? 1 : 0;
  }
}

// ---------- Visualizer Loop ----------

function renderVisualizer() {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const size = canvas.clientWidth || 280;
  if (canvas.width !== Math.round(size * dpr)) {
    canvas.width = Math.round(size * dpr);
    canvas.height = Math.round(size * dpr);
  }

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, size, size);

  smoothUser += (userLevel - smoothUser) * 0.18;
  smoothAi += (aiLevel - smoothAi) * 0.18;
  phase += 0.025;

  if (!isCameraOn) {
    const cx = size / 2;
    const cy = size / 2;
    const baseR = isTranscriptOpen ? 44 : 64;

    if (callState === "idle") {
      ctx.strokeStyle = "rgba(232, 223, 209, 0.11)";
      ctx.lineWidth = 1.25;
      ctx.beginPath();
      ctx.arc(cx, cy, baseR + 12 + Math.sin(phase * 0.8) * 3, 0, Math.PI * 2);
      ctx.stroke();

      ctx.strokeStyle = "rgba(232, 223, 209, 0.05)";
      ctx.beginPath();
      ctx.arc(cx, cy, baseR + 28 + Math.cos(phase * 0.8) * 4, 0, Math.PI * 2);
      ctx.stroke();
      avatarCoreEl.style.transform = "scale(1)";
    } else if (callState === "connecting") {
      for (let i = 0; i < 2; i++) {
        const progress = (phase * 0.35 + i * 0.5) % 1;
        const r = baseR + progress * 56;
        const alpha = (1 - progress) * 0.35;
        ctx.strokeStyle = `rgba(245, 158, 11, ${alpha.toFixed(3)})`;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        ctx.stroke();
      }
      avatarCoreEl.style.transform = `scale(${(1 + Math.sin(phase * 2) * 0.025).toFixed(4)})`;
    } else if (callState === "connected") {
      const energy = Math.max(smoothAi, smoothUser);
      const isAiSpeaking = smoothAi > smoothUser + 0.04;

      const ringCount = 3;
      for (let rIdx = 0; rIdx < ringCount; rIdx++) {
        const radius = baseR + 14 + rIdx * 13 + energy * (15 + rIdx * 8);
        const points = 64;
        ctx.beginPath();
        for (let i = 0; i <= points; i++) {
          const angle = (i / points) * Math.PI * 2;
          const wobble =
            Math.sin(angle * 3 + phase * (1.5 + rIdx * 0.4)) * (2.5 + energy * 12) +
            Math.cos(angle * 5 - phase * 1.1) * (1.2 + energy * 6);
          const px = cx + Math.cos(angle) * (radius + wobble);
          const py = cy + Math.sin(angle) * (radius + wobble);
          if (i === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.closePath();

        const alpha = 0.34 - rIdx * 0.09 + energy * 0.28;
        ctx.strokeStyle = isAiSpeaking
          ? `rgba(232, 223, 209, ${Math.min(0.85, alpha).toFixed(3)})`
          : `rgba(34, 197, 94, ${Math.min(0.85, alpha).toFixed(3)})`;
        ctx.lineWidth = rIdx === 0 ? 2.2 : 1.3;
        ctx.stroke();
      }

      const scale = 1 + energy * 0.085;
      avatarCoreEl.style.transform = `scale(${scale.toFixed(4)})`;
    }
  }

  requestAnimationFrame(renderVisualizer);
}

// ---------- Event Listeners ----------

callBtn.addEventListener("click", startCall);
hangupBtn.addEventListener("click", endCall);

muteBtn.addEventListener("click", () => {
  isMuted = !isMuted;
  updateMuteUI();
});

cameraBtn.addEventListener("click", () => {
  if (isCameraOn) {
    stopCamera();
  } else {
    startCamera();
  }
});

flipCameraBtn.addEventListener("click", () => {
  cameraFacing = cameraFacing === "environment" ? "user" : "environment";
  if (isCameraOn) {
    startCamera();
  }
});

speakerBtn.addEventListener("click", () => {
  isSpeakerOn = !isSpeakerOn;
  updateSpeakerUI();
});

toggleTranscriptBtn.addEventListener("click", toggleTranscriptDrawer);

modeButtons.forEach((btn) => {
  btn.addEventListener("click", () => {
    const mode = btn.dataset.mode;
    if (!MODE_PRESETS[mode]) return;
    saveSettings({ ...settings, mode });
  });
});

chatForm.addEventListener("submit", (e) => {
  e.preventDefault();
  const text = chatInput.value.trim();
  if (!text) return;

  if (!ws || ws.readyState !== WebSocket.OPEN || callState !== "connected") {
    showError("Nejdřív spusť hovor, pak můžeš Edovi posílat i textové zprávy.");
    return;
  }

  ws.send(
    JSON.stringify({
      realtimeInput: { text }
    })
  );
  appendTranscriptChunk("user", text, true);
  chatInput.value = "";
});

openSettingsBtn.addEventListener("click", openSettings);
closeSettingsBtn.addEventListener("click", closeSettings);

settingsBackdrop.addEventListener("click", (e) => {
  if (e.target === settingsBackdrop) closeSettings();
});

toggleKeyBtn.addEventListener("click", () => {
  const isPassword = apiKeyInput.type === "password";
  apiKeyInput.type = isPassword ? "text" : "password";
  toggleKeyBtn.textContent = isPassword ? "Skrýt" : "Zobrazit";
});

settingsForm.addEventListener("submit", (e) => {
  e.preventDefault();
  saveSettings({
    ...settings,
    apiKey: apiKeyInput.value.trim(),
    voice: voiceSelect.value,
    model: modelSelect.value,
    name: nameInput.value.trim() || DEFAULT_SETTINGS.name,
    enableSearch: searchToggle.checked,
    prompt: promptInput.value.trim() || DEFAULT_SETTINGS.prompt
  });
  clearError();
  closeSettings();
});

clearMemoryBtn.addEventListener("click", () => {
  clearMemories();
});

window.addEventListener("beforeunload", () => {
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.close(1000);
  }
});

// Init
applySettingsToUI();
setCallState("idle");
renderVisualizer();
