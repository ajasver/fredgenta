const { app, BrowserWindow, ipcMain, session } = require('electron');
const path = require('path');
const { Groq } = require('groq-sdk');

// Load environment variables
require('dotenv').config();

// Enable hot reloading for development
if (process.env.NODE_ENV === 'development' || !app.isPackaged) {
  try {
    require('electron-reload')(__dirname, {
      electron: path.join(__dirname, 'node_modules', '.bin', 'electron'),
      hardResetMethod: 'exit',
      ignored: /node_modules|[\/\\]\.|\.git/
    });
    console.log('Hot reloading enabled');
  } catch (e) {
    console.log('Hot reloading error:', e.message);
  }
}

let mainWindow;

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1200,
    height: 900,
    minWidth: 1200,
    minHeight: 700,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      enableRemoteModule: false,
      preload: path.join(__dirname, 'preload.js')
    },
    titleBarStyle: 'hiddenInset',
    title: 'Fredgenta - AI Music Companion'
  });

  mainWindow.loadFile('index.html');
  
  // Enable DevTools for development
  mainWindow.webContents.openDevTools();

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

app.whenReady().then(() => {
  // Set up permission handler for microphone access
  session.defaultSession.setPermissionRequestHandler((webContents, permission, callback) => {
    console.log('Permission requested:', permission);
    
    if (permission === 'media') {
      // Allow microphone access
      console.log('Granting media permission');
      callback(true);
    } else {
      console.log('Denying permission:', permission);
      callback(false);
    }
  });
  
  createWindow();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) {
    createWindow();
  }
});

// Initialize Groq client
const groq = new Groq({
  apiKey: process.env.GROQ_API_KEY || 'your-groq-api-key-here'
});

// Handle audio device requests
ipcMain.handle('get-audio-devices', async () => {
  // This will be implemented when we add audio device enumeration
  return [];
});

// Handle AI naming requests
ipcMain.handle('generate-smart-name', async (event, prompt, type) => {
  try {
    const systemPrompt = type === 'track' 
      ? `You must output your final answer as valid JSON in the content field, not in reasoning.

Analyze the musical prompt and choose the primary instrument:
- Guitar music (rock, folk, acoustic) → {"name": "ROCK", "icon": "fa-guitar"}
- Piano/keyboard (jazz, classical) → {"name": "PIANO", "icon": "fa-keyboard"} 
- Electronic/synth (house, techno, EDM) → {"name": "SYNTH", "icon": "fa-wave-square"}
- Drums/beats (trap, hip-hop, percussion) → {"name": "BEATS", "icon": "fa-drum"}
- Vocals (singing, rap) → {"name": "VOCAL", "icon": "fa-microphone"}
- Strings/orchestral (violin, cello, classical) → {"name": "ORCH", "icon": "fa-violin"}
- Bass/low-end focused → {"name": "BASS", "icon": "fa-sliders-h"}
- General/mixed → {"name": "MUSIC", "icon": "fa-music"}

Generate a 4-6 character name. Put your final JSON answer in the content field, not reasoning:`
      : `You are a music AI. Respond with ONLY valid JSON: {"name": "DRUM", "icon": "fa-icon"}

For drum samples, match the sound type:

KICK/BASS → fa-circle: kick, bass drum, 808, sub bass
SNARE/CLAP → fa-stop: snare, clap, snap, rimshot  
HIHAT/CYMBAL → fa-adjust: hihat, cymbal, ride, crash, shaker
PERCUSSION → fa-hand-paper: conga, bongo, tambourine, cowbell, woodblock
ELECTRONIC → fa-bolt: synth drums, electronic percussion, TR-808, digitalo

Name: 3-5 chars for the DRUM TYPE`;
    
    const chatCompletion = await groq.chat.completions.create({
      messages: [
        {
          role: "system",
          content: systemPrompt
        },
        {
          role: "user",
          content: `Musical prompt: "${prompt}"`
        }
      ],
      model: "openai/gpt-oss-20b",
      temperature: 0.3,
      max_completion_tokens: 1000,
      top_p: 1.0,
      stream: false
    });

    console.log('Full Groq response:', JSON.stringify(chatCompletion, null, 2));
    
    let response = chatCompletion.choices[0]?.message?.content?.trim() || '';
    console.log('Groq raw response:', JSON.stringify(response));
    console.log('Response length:', response.length);
    
    if (!response || response.length === 0) {
      console.log('ERROR: Empty response from Groq!');
      return {
        name: type === 'track' ? 'ERROR' : 'ERR',
        icon: type === 'track' ? 'fa-music' : 'fa-circle'
      };
    }
    
    try {
      // Try to parse JSON response
      const parsed = JSON.parse(response);
      console.log('Successfully parsed JSON:', parsed);
      
      // Handle different JSON structures from the model
      let generatedName = '';
      let iconClass = '';
      
      if (parsed.name && parsed.icon) {
        // Simple format: {"name":"JAZZ","icon":"fa-keyboard"}
        generatedName = parsed.name.toUpperCase();
        iconClass = parsed.icon;
      } else if (parsed.instrument?.name && parsed.instrument?.icon) {
        // Nested format: {"instrument":{"name":"JAZZ","icon":"fa-keyboard"},"title":"AURA"}
        generatedName = parsed.title?.toUpperCase() || parsed.instrument.name.toUpperCase();
        iconClass = parsed.instrument.icon;
      } else if (parsed.content) {
        // Wrapped format: {"content":"{\"name\":\"ROCK\",\"icon\":\"fa-guitar\"}"}
        try {
          const inner = JSON.parse(parsed.content);
          generatedName = inner.title?.toUpperCase() || inner.name?.toUpperCase() || '';
          iconClass = inner.icon || '';
        } catch (e) {
          console.log('Failed to parse nested content');
        }
      }
      
      // Fallbacks
      if (!generatedName) generatedName = '';
      if (!iconClass) iconClass = (type === 'track' ? 'fa-music' : 'fa-circle');
      
      // Clean name but preserve letters and numbers
      generatedName = generatedName.replace(/[^A-Z0-9]/g, '');
      
      // Ensure name is within length limits
      if (type === 'track') {
        generatedName = generatedName.substring(0, 6);
      } else {
        generatedName = generatedName.substring(0, 5);
      }
      
      console.log('Final result:', {
        name: generatedName || (type === 'track' ? 'STYLE' : 'SMP'),
        icon: iconClass
      });
      
      return {
        name: generatedName || (type === 'track' ? 'STYLE' : 'SMP'),
        icon: iconClass
      };
      
    } catch (parseError) {
      console.log('JSON parse failed, trying plain text. Error:', parseError.message);
      console.log('Raw response was:', response);
      
      // Fallback: treat as plain text
      let generatedName = response.replace(/[^A-Z0-9]/gi, '').toUpperCase();
      
      if (type === 'track') {
        generatedName = generatedName.substring(0, 6);
      } else {
        generatedName = generatedName.substring(0, 5);
      }
      
      return {
        name: generatedName || (type === 'track' ? 'STYLE' : 'SMP'),
        icon: type === 'track' ? 'fa-music' : 'fa-circle'
      };
    }
    
  } catch (error) {
    console.error('Groq API error:', error);
    throw error;
  }
});