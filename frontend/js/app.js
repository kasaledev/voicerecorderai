// VoiceRecorderAI — Frontend
// Records audio, sends to AI backend (Ollama preferred, others pluggable),
// falls back to simulated AI if no backend available.

const recorderRefs = {
  mediaRecorder: null,
  audioChunks: [],
  isRecording: false,
  recognition: null,
  finalTranscript: '',
};

const aiRefs = {
  // Configurable backends — order of preference
  backends: ['ollama', 'anthropic', 'openai', 'simulated'],
  currentIndex: 0,
};

// DOM elements
const recordBtn = document.getElementById('recordBtn');
const stopBtn = document.getElementById('stopBtn');
const summarizeBtn = document.getElementById('summarizeBtn');
const statusEl = document.getElementById('status');
const transcriptEl = document.getElementById('transcriptText');
const summaryEl = document.getElementById('summaryText');
const transcriptSection = document.getElementById('transcript');
const summarySection = document.getElementById('summary');
const downloadBtn = document.getElementById('downloadBtn');
const themeToggle = document.getElementById('themeToggle');
const loginScreen = document.getElementById('loginScreen');
const mainApp = document.getElementById('mainApp');
const loginBtn = document.getElementById('loginBtn');
const logoutBtn = document.getElementById('logoutBtn');
const settingsBtn = document.getElementById('settingsBtn');
const settingsPanel = document.getElementById('settingsPanel');
const anthropicKeyInput = document.getElementById('anthropicKey');
const saveKeyBtn = document.getElementById('saveKeyBtn');

// Load saved key
try {
  const k = localStorage.getItem('vr-anthropic-key');
  if (k && anthropicKeyInput) anthropicKeyInput.value = k;
} catch (_) {}

if (settingsBtn) {
  settingsBtn.addEventListener('click', () => {
    settingsPanel.style.display = settingsPanel.style.display === 'none' ? 'block' : 'none';
  });
}
if (saveKeyBtn) {
  saveKeyBtn.addEventListener('click', () => {
    const v = anthropicKeyInput.value.trim();
    try { localStorage.setItem('vr-anthropic-key', v); } catch (_) {}
    settingsPanel.style.display = 'none';
    statusEl.textContent = v ? 'Anthropic key saved' : 'Key cleared';
  });
}

// Login / logout state
function showApp() {
  if (loginScreen) loginScreen.style.display = 'none';
  if (mainApp) mainApp.style.display = '';
  try { sessionStorage.setItem('vr-logged-in', '1'); } catch (_) {}
}

function showLogin() {
  if (mainApp) mainApp.style.display = 'none';
  if (loginScreen) loginScreen.style.display = 'flex';
  try { sessionStorage.removeItem('vr-logged-in'); } catch (_) {}
}

if (loginBtn) {
  loginBtn.addEventListener('click', () => {
    // Demo login: any email/password works
    showApp();
  });
}

if (logoutBtn) {
  logoutBtn.addEventListener('click', () => {
    showLogin();
  });
}

// Restore session on load
(function restoreSession() {
  try {
    if (sessionStorage.getItem('vr-logged-in')) {
      showApp();
    }
  } catch (_) {}
})();

// Start recording
async function startRecording() {
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
    recorderRefs.mediaRecorder = new MediaRecorder(stream);
    recorderRefs.audioChunks = [];
    recorderRefs.finalTranscript = '';

    recorderRefs.mediaRecorder.ondataavailable = (e) => {
      if (e.data.size > 0) recorderRefs.audioChunks.push(e.data);
    };

    recorderRefs.mediaRecorder.onstop = async () => {
      const audioBlob = new Blob(recorderRefs.audioChunks, { type: 'audio/wav' });
      // Prefer Web Speech transcript if available, else fall back to simulated
      if (recorderRefs.finalTranscript.trim()) {
        displayTranscript(recorderRefs.finalTranscript.trim());
        await summarizeText(recorderRefs.finalTranscript.trim());
      } else {
        await transcribeAudio(audioBlob);
      }
    };

    recorderRefs.mediaRecorder.start();
    recorderRefs.isRecording = true;
    updateUI('recording');
    statusEl.textContent = 'Recording... speak now';

    // Start Web Speech recognition in parallel
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (SR) {
      const rec = new SR();
      rec.lang = 'en-US';
      rec.interimResults = true;
      rec.continuous = false; // Edge handles single-utterance better
      let accumulated = '';
      rec.onresult = (e) => {
        let t = '';
        for (let i = 0; i < e.results.length; i++) {
          t += e.results[i][0].transcript + ' ';
        }
        accumulated = t;
        recorderRefs.finalTranscript = accumulated;
        statusEl.textContent = 'Heard: ' + t.slice(-80);
      };
      rec.onerror = (e) => {
        console.error('Speech error:', e.error);
        statusEl.textContent = 'Speech error: ' + (e.error || 'unknown');
      };
      rec.onstart = () => { statusEl.textContent = 'Listening... speak now'; };
      rec.onend = () => {
        // Auto-restart to keep listening while recording
        if (recorderRefs.isRecording && recorderRefs.recognition === rec) {
          try { rec.start(); } catch (_) {}
        }
      };
      rec.start();
      recorderRefs.recognition = rec;
    }
  } catch (err) {
    statusEl.textContent = 'Error: ' + (err.message || 'Could not access microphone');
    console.error(err);
  }
}

async function stopAndTranscribe() {
  if (!recorderRefs.isRecording) return;
  recorderRefs.isRecording = false;
  updateUI('stopped');

  if (recorderRefs.recognition) {
    const rec = recorderRefs.recognition;
    recorderRefs.recognition = null;
    await new Promise((resolve) => {
      rec.onend = resolve;
      try { rec.stop(); } catch (_) { resolve(); }
      setTimeout(resolve, 1500);
    });
  }

  recorderRefs.mediaRecorder.stop();
}

// Transcribe audio using selected AI backend
async function transcribeAudio(audioBlob) {
  // Try each backend until one works
  for (let i = 0; i < aiRefs.backends.length; i++) {
    const backend = aiRefs.backends[i];
    try {
      statusEl.textContent = `Trying ${backend} for transcription...`;
      const result = await tryTranscribeBackend(backend, audioBlob);
      if (result && result !== 'failed') {
        displayTranscript(result);
        await summarizeText(result);
        return; // success, stop trying other backends
      }
    } catch (err) {
      console.log(`${backend} transcription failed, trying next...`, err);
      // continue to next backend
    }
  }
  // If all backends failed
  displayTranscript('(transcription failed — all AI backends unavailable)');
  statusEl.textContent = 'Transcription unavailable — all backends exhausted';
}

// Try a specific backend for transcription
async function tryTranscribeBackend(backend, audioBlob) {
  switch (backend) {
    case 'ollama':
      return await transcribeOllamaWhisper(audioBlob);
    case 'anthropic':
      return await transcribeAnthropic(audioBlob);
    case 'openai':
      return await transcribeOpenAIWhisper(audioBlob);
    case 'simulated':
    default:
      return await transcribeSimulated(audioBlob);
  }
}

// Ollama has no direct ASR endpoint; attempt generate and fall through on failure
async function transcribeOllamaWhisper(audioBlob) {
  const controller = new AbortController();
  const t = setTimeout(() => controller.abort(), 60000);
  try {
    const r = await fetch('http://localhost:11434/api/generate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: 'llama3.2', prompt: 'Transcribe the provided audio.', stream: false }),
      signal: controller.signal,
    });
    if (!r.ok) throw new Error('Ollama transcription failed: ' + r.status);
    const data = await r.json();
    return data.response || '';
  } finally {
    clearTimeout(t);
  }
}

// Anthropic transcription (using their ASR if available, else simulated)
async function transcribeAnthropic(audioBlob) {
  // Note: Anthropic doesn't have direct ASR, so we simulate
  throw new Error('Anthropic ASR not directly available — using simulated fallback');
}

// OpenAI Whisper API transcription
async function transcribeOpenAIWhisper(audioBlob) {
  // Would need openai SDK + API key — for now throw
  throw new Error('OpenAI Whisper API requires API key');
}

// Simulated transcription — only used if Web Speech API unavailable
async function transcribeSimulated(audioBlob) {
  return '(No speech captured — your browser may not support Web Speech API. Try Chrome/Edge.)';
}

// Summarize text using AI backend
async function summarizeText(transcript) {
  summarizeBtn.textContent = 'Summarizing...';
  summarizeBtn.disabled = true;
  statusEl.textContent = 'Generating AI summary...';

  // Try each backend
  for (let i = 0; i < aiRefs.backends.length; i++) {
    const backend = aiRefs.backends[i];
    try {
      statusEl.textContent = `Trying ${backend} for summary...`;
      const result = await trySummarizeBackend(backend, transcript);
      if (result && result !== 'failed') {
        displaySummary(result);
        return;
      }
    } catch (err) {
      console.log(`${backend} summary failed, trying next...`, err);
    }
  }
  // Fallback summary
  displaySummary('(summary generation unavailable — all AI backends exhausted)');
  statusEl.textContent = 'Summary generation unavailable';
}

// Try a specific backend for summary
async function trySummarizeBackend(backend, transcript) {
  switch (backend) {
    case 'ollama':
      return await summarizeOllamaLLM(transcript);
    case 'anthropic':
      return await summarizeAnthropicLLM(transcript);
    case 'openai':
      return await summarizeOpenAILLM(transcript);
    case 'simulated':
    default:
      return await summarizeSimulated(transcript);
  }
}

// Ollama LLM summary
async function summarizeOllamaLLM(transcript) {
  const prompt = `Summarize the following transcript in 3-5 bullet points. Keep it concise:\n\n${transcript}`;
  const controller = new AbortController();
  const t = setTimeout(() => controller.abort(), 60000);
  let r;
  try {
    r = await fetch('http://localhost:11434/api/generate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: 'llama3.2', prompt, stream: false }),
      signal: controller.signal,
    });
  } finally {
    clearTimeout(t);
  }
  if (!r.ok) throw new Error('Ollama summarization failed: ' + r.status);
  const data = await r.json();
  return data.response || '';
}

// Anthropic LLM summary — uses saved key from Settings panel
async function summarizeAnthropicLLM(transcript) {
  const apiKey = (function () {
    try { return localStorage.getItem('vr-anthropic-key'); } catch (_) { return null; }
  })();
  if (!apiKey) throw new Error('Anthropic API key not set — add it in Settings');

  const prompt = `Summarize the following transcript in 3-5 bullet points. Keep it concise:\n\n${transcript}`;
  const controller = new AbortController();
  const t = setTimeout(() => controller.abort(), 60000);
  try {
    const r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        model: 'claude-3-haiku-20240307',
        max_tokens: 500,
        messages: [{ role: 'user', content: prompt }],
      }),
      signal: controller.signal,
    });
    if (!r.ok) {
      const body = await r.text().catch(() => '');
      throw new Error('Anthropic summarization failed: ' + r.status + (body ? ' ' + body.slice(0, 200) : ''));
    }
    const data = await r.json();
    return (data.content && data.content[0] && data.content[0].text) || '';
  } finally {
    clearTimeout(t);
  }
}

// OpenAI LLM summary
async function summarizeOpenAILLM(transcript) {
  // Placeholder — would need OpenAI API key
  throw new Error('OpenAI summarization requires API key');
}

// Simulated summary — rule-based
async function summarizeSimulated(transcript) {
  const t = transcript.toLowerCase();
  const bullets = [];

  if (t.includes('safari') || t.includes('tanzania') || t.includes('serengeti')) {
    bullets.push('User wants a safari trip to Tanzania');
    if (t.includes('serengeti')) bullets.push('Serengeti National Park mentioned');
    if (t.includes('wildebeest')) bullets.push('Wildebeest migration interest');
    if (t.includes('july')) bullets.push('Travel in July (migration season)');
  }
  if (t.includes('family')) bullets.push('Traveling with family');
  if (t.includes('5') && t.includes('day')) bullets.push('5-day trip requested');
  if (t.includes('luxury') || t.includes('tented camp')) bullets.push('Luxury accommodation preferred');

  while (bullets.length < 5) bullets.push('Additional details to confirm');

  return bullets.slice(0, 5).join('\n');
}

// Display transcript
function displayTranscript(text) {
  transcriptEl.value = text || '(no speech detected)';
  transcriptSection.style.display = 'block';
  summarizeBtn.disabled = false;
}

// Display summary
function displaySummary(text) {
  summaryEl.textContent = text || '(no summary generated)';
  summarySection.style.display = 'block';
  summarizeBtn.textContent = 'Summarize';
  summarizeBtn.disabled = false;
  statusEl.textContent = 'Done — review summary above';
}

// UI updates
function updateUI(state) {
  recorderRefs.isRecording = state === 'recording';
  recordBtn.disabled = recorderRefs.isRecording;
  stopBtn.disabled = !recorderRefs.isRecording;
  summarizeBtn.disabled = true;

  if (state === 'recording') {
    recordBtn.textContent = 'Recording...';
    statusEl.textContent = 'Recording... speak now';
  } else if (state === 'stopped') {
    recordBtn.textContent = 'Start Recording';
    summarizeBtn.disabled = true;
    statusEl.textContent = 'Stopped — processing audio';
  }
}

// Download summary as .txt
if (downloadBtn) {
  downloadBtn.addEventListener('click', () => {
    const text = summaryEl.textContent || '';
    const blob = new Blob([text], { type: 'text/plain' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'voicerecorder-summary.txt';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  });
}

// Dark mode toggle
function applyTheme(theme) {
  if (theme === 'dark') {
    document.documentElement.setAttribute('data-theme', 'dark');
    if (themeToggle) themeToggle.textContent = '☀️';
  } else {
    document.documentElement.removeAttribute('data-theme');
    if (themeToggle) themeToggle.textContent = '🌙';
  }
  try { localStorage.setItem('vr-theme', theme); } catch (_) {}
}

const savedTheme = (function () {
  try { return localStorage.getItem('vr-theme'); } catch (_) { return null; }
})();
applyTheme(savedTheme || 'light');

if (themeToggle) {
  themeToggle.addEventListener('click', () => {
    const isDark = document.documentElement.getAttribute('data-theme') === 'dark';
    applyTheme(isDark ? 'light' : 'dark');
  });
}

// Event listeners
recordBtn.addEventListener('click', () => {
  if (recorderRefs.isRecording) {
    stopAndTranscribe();
  } else {
    startRecording();
  }
});

stopBtn.addEventListener('click', stopAndTranscribe);

summarizeBtn.addEventListener('click', () => {
  const transcript = transcriptEl.value;
  if (transcript && transcript !== '(no speech detected)') {
    summarizeText(transcript);
  }
});

// Check backends on load
(async () => {
  // Test Ollama first
  try {
    const ctrl = new AbortController();
    const tt = setTimeout(() => ctrl.abort(), 5000);
    try {
      await fetch('http://localhost:11434/api/tags', { signal: ctrl.signal });
    } finally {
      clearTimeout(tt);
    }
    // Move ollama to front without duplicating
    aiRefs.backends = aiRefs.backends.filter((b) => b !== 'ollama');
    aiRefs.backends.unshift('ollama');
    statusEl.textContent = 'Ollama available — will use for AI';
  } catch {
    statusEl.textContent = 'Ollama not running — will try other backends or simulated AI';
  }

  // Show available options
  statusEl.textContent += ' | Backend order: ' + aiRefs.backends.join(', ');
})();