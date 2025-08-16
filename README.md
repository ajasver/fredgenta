# Fredgenta - AI Music Production System

A powerful AI-driven music production system combining MPC-style hardware interface with Google's Magenta RT for real-time audio generation and Groq AI for intelligent track naming.

## Features

- **MPC-Style Interface**: Clean 4x2 grid of 8 control knobs with LED rings
- **Sample Trigger Pads**: 8 velocity-sensitive sample pads (2x4 grid) 
- **AI-Powered Naming**: Dynamic track and sample naming using Groq's fast inference
- **Magenta Integration**: Real-time connection to Google's Magenta RT for AI music generation
- **Dynamic Prompts**: Context-aware prompt editing for tracks and samples
- **Visual Feedback**: Font Awesome icons for instrument identification, yellow loading effects
- **Audio I/O**: Professional audio interface with VU meters and device selection
- **WebSocket Streaming**: Real-time audio generation and playback

## Quick Start

1. Clone the repository:
```bash
git clone https://github.com/ajasver/fredgenta.git
cd fredgenta
```

2. Install dependencies:
```bash
npm install
```

3. Set up environment variables:
```bash
cp .env.example .env
# Edit .env and add your Groq API key
```

4. Run the application:
```bash
npm start
```

## Development

For hot reloading during development:
```bash
NODE_ENV=development npm start
```

## Configuration

### Environment Variables

- `GROQ_API_KEY`: Your Groq API key for AI naming functionality

### Supported Models

- **Groq**: openai/gpt-oss-20b, openai/gpt-oss-120b for fast inference
- **Magenta**: MusicVAE, PerformanceRNN, DrumsRNN, MelodyRNN

## Architecture

- **Electron Framework**: Cross-platform desktop application
- **Web Audio API**: Low-latency audio processing
- **WebSocket**: Real-time communication with Magenta cloud service
- **IPC Security**: Secure inter-process communication with context isolation

## License

ISC

## Contributing

Pull requests welcome! This project aims to democratize AI music production tools.