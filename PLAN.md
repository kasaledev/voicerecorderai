# VoiceRecorderAI — Plan (Updated)

## Goal
Build a voice recording app that captures audio, transcribes it (with fallback), and generates an AI summary — designed to work even when Ollama models aren't fully available.

## Features
- 🎤 Record audio (browser MediaRecorder) 
- 📝 Transcribe with offline Whisper (if Ollama available) or rule-based fallback
- 🤖 AI summary generation (if Ollama LLM available) or rule-based fallback
- 📥 Download summary as .txt
- 🌙 Dark mode optional
- 📡 Works with any local AI backend (Ollama, OpenAI, Anthropic, or simulated)

## Tech Stack
- HTML5 Audio API for recording
- Modular AI backend (Ollama preferred, others pluggable)
- Frontend can simulate AI if no local model runs

## Structure
```
voicerecorderai/
├── PLAN.md
├── index.html
├── css/styles.css
├── js/app.js
├── service-worker.js (offline cache)
└── manifest.json (PWA)
```