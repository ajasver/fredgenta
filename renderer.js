class FredgentaAPC {
    constructor() {
        this.audioContext = null;
        this.inputStream = null;
        this.outputGain = null;
        this.inputGain = null;
        this.inputAnalyser = null;
        this.outputAnalyser = null;
        this.scriptProcessor = null;
        this.isRunning = false;
        this.cloudConnection = null;
        this.animationId = null;
        
        // Audio parameters
        this.sampleRate = 48000;
        this.bufferSize = 4096;
        this.inputVolume = 0.8;
        this.outputVolume = 0.6;
        
        // Dual waveform display parameters
        this.inputWaveformData = new Array(320).fill(0); // Side-scrolling buffer
        this.outputWaveformData = new Array(320).fill(0);
        this.waveformSampleCounter = 0;
        
        // Magenta RT Audio Injection parameters
        this.chunkDurationSeconds = 2.0;
        this.chunkSamples = this.sampleRate * this.chunkDurationSeconds; // 96,000 samples
        this.audioChunkBuffer = new Float32Array(this.chunkSamples * 2); // Stereo
        this.chunkBufferPosition = 0;
        this.generatedAudioQueue = []; // Queue for received audio chunks
        this.isRecordingChunk = false;
        this.playbackPosition = 0; // Current playback position in current chunk
        this.currentGeneratedChunk = null; // Currently playing generated chunk
        this.crossfadeSamples = 1920; // 40ms crossfade at 48kHz (matches Magenta RT)
        
        // Device lists
        this.audioInputDevices = [];
        this.audioOutputDevices = [];
        this.selectedInputDevice = null;
        this.selectedOutputDevice = null;
        
        // Track management
        this.tracks = [];
        this.selectedTrack = 1;
        
        // Tempo management
        this.bpm = 120;
        this.tapTimes = [];
        this.lastTapTime = 0;
        
        // Dynamic prompt management
        this.currentSelection = { type: 'track', id: 1 }; // track only (samples hidden for now)
        // this.samplePrompts = {}; // Commented out - samples hidden for simplicity
        
        // AI naming service (Groq via Electron IPC)
        this.useGroqNaming = true;
        
        // Cloud service configuration
        this.cloudServiceUrl = 'http://35.238.253.45:8000';
        this.currentSession = null;
        this.websocket = null;
        
        // Initialize tracks (samples hidden for now)
        this.initializeTracks();
        // this.initializeSamples(); // Commented out - samples hidden for simplicity
        
        // Load saved settings
        this.loadSettings();
        
        // Initialize UI and audio
        this.initializeUI();
        this.enumerateAudioDevices();
        
        // Initialize cloud connection and status
        this.updateCloudStatus('disconnected');
        this.initializeCloudConnection();
    }

    initializeTracks() {
        const defaultPrompts = [
            'lofi hip hop beat with vinyl crackle',
            'jazz piano with walking bass',
            'ambient pad with reverb',
            'trap drums with 808s',
            'acoustic guitar fingerpicking',
            'synth lead melody',
            'orchestral strings section',
            'electronic bass with filter'
        ];
        
        for (let i = 1; i <= 8; i++) {
            this.tracks[i] = {
                id: i,
                name: `Track ${i}`,
                prompt: defaultPrompts[i-1] || `magenta track ${i}`,
                volume: 75,
                knobValue: 50,
                solo: false,
                mute: false,
                active: false,
                ledLevel: 0,
                magentaModel: 'music_vae', // Default model
                temperature: 0.8, // Controlled by knob
                generationActive: false
            };
        }
    }
    
    initializeSamples() {
        const defaultSamplePrompts = {
            1: 'powerful kick drum, deep bass, hip hop style',
            2: 'crisp snare drum, tight sound, trap style',
            3: 'closed hi-hat, sharp attack, rhythmic',
            4: 'percussion element, shaker or tamb',
            5: 'crash cymbal, explosive sound, rock style',
            6: 'ride cymbal, sustained ring, jazz style',
            7: 'hand clap, tight snap, human element',
            8: 'shaker percussion, rhythmic texture'
        };
        
        for (let i = 1; i <= 8; i++) {
            this.samplePrompts[i] = {
                id: i,
                prompt: defaultSamplePrompts[i] || `sample ${i}`,
                active: false,
                generationActive: false
            };
        }
    }

    async enumerateAudioDevices() {
        try {
            console.log('Requesting microphone permission...');
            this.updateSystemStatus('system-latency', 'Initializing...');
            
            // Request permission first
            const stream = await navigator.mediaDevices.getUserMedia({ 
                audio: {
                    sampleRate: 48000,
                    channelCount: 2,
                    echoCancellation: false,
                    noiseSuppression: false,
                    autoGainControl: false
                }
            });
            
            console.log('Microphone permission granted');
            console.log('Audio stream tracks:', stream.getTracks().map(track => ({
                kind: track.kind,
                label: track.label,
                enabled: track.enabled,
                readyState: track.readyState,
                muted: track.muted,
                settings: track.getSettings ? track.getSettings() : 'N/A',
                constraints: track.getConstraints ? track.getConstraints() : 'N/A'
            })));
            
            stream.getTracks().forEach(track => track.stop());
            
            // Now enumerate devices
            const devices = await navigator.mediaDevices.enumerateDevices();
            
            this.audioInputDevices = devices.filter(device => device.kind === 'audioinput');
            this.audioOutputDevices = devices.filter(device => device.kind === 'audiooutput');
            
            console.log('All devices:', devices);
            console.log('Input devices:', this.audioInputDevices);
            console.log('Output devices:', this.audioOutputDevices);
            
            this.populateDeviceSelectors();
            
            this.updateSystemStatus('system-latency', '--ms');
            
        } catch (error) {
            console.error('Failed to enumerate audio devices:', error);
            this.updateSystemStatus('system-latency', 'ERROR');
            
            if (error.name === 'NotAllowedError') {
                alert('Microphone permission was denied. Please allow microphone access and reload the app.');
            } else if (error.name === 'NotFoundError') {
                alert('No microphone found. Please connect a microphone and reload the app.');
            }
        }
    }

    populateDeviceSelectors() {
        const inputSelect = document.getElementById('inputDevice');
        const outputSelect = document.getElementById('outputDevice');
        
        if (!inputSelect || !outputSelect) return;
        
        // Clear existing options
        inputSelect.innerHTML = '';
        outputSelect.innerHTML = '';
        
        // Add default option
        inputSelect.appendChild(new Option('Default Input', ''));
        outputSelect.appendChild(new Option('Default Output', ''));
        
        // Add input devices
        this.audioInputDevices.forEach(device => {
            const option = new Option(device.label || `Input ${device.deviceId.slice(0, 8)}...`, device.deviceId);
            inputSelect.appendChild(option);
        });
        
        // Add output devices
        this.audioOutputDevices.forEach(device => {
            const option = new Option(device.label || `Output ${device.deviceId.slice(0, 8)}...`, device.deviceId);
            outputSelect.appendChild(option);
        });
        
        // Set up device change handlers
        inputSelect.addEventListener('change', (e) => {
            this.selectedInputDevice = e.target.value || null;
            console.log('Selected input device:', this.selectedInputDevice);
        });
        
        outputSelect.addEventListener('change', (e) => {
            this.selectedOutputDevice = e.target.value || null;
            console.log('Selected output device:', this.selectedOutputDevice);
        });
    }

    async initializeAudio() {
        try {
            console.log('=== Starting audio initialization ===');
            this.updateSystemStatus('cloud-status', 'INITIALIZING');
            
            const audioConstraints = {
                audio: {
                    sampleRate: this.sampleRate,
                    channelCount: 2,
                    echoCancellation: false,
                    noiseSuppression: false,
                    autoGainControl: false
                }
            };
            
            if (this.selectedInputDevice) {
                audioConstraints.audio.deviceId = { exact: this.selectedInputDevice };
                console.log('Using selected input device:', this.selectedInputDevice);
            } else {
                console.log('Using default input device');
            }

            console.log('Requesting audio stream with constraints:', audioConstraints);

            // Request microphone access
            this.inputStream = await navigator.mediaDevices.getUserMedia(audioConstraints);
            
            console.log('Audio stream obtained:', {
                id: this.inputStream.id,
                active: this.inputStream.active,
                tracks: this.inputStream.getTracks().map(track => ({
                    kind: track.kind,
                    label: track.label,
                    enabled: track.enabled,
                    readyState: track.readyState,
                    muted: track.muted,
                    settings: track.getSettings ? track.getSettings() : 'N/A',
                    constraints: track.getConstraints ? track.getConstraints() : 'N/A'
                }))
            });

            // Test if track is actually producing audio
            const audioTrack = this.inputStream.getAudioTracks()[0];
            console.log('Audio track details:', {
                enabled: audioTrack.enabled,
                muted: audioTrack.muted,
                readyState: audioTrack.readyState,
                label: audioTrack.label
            });

            // Create audio context
            const audioContextOptions = {
                sampleRate: this.sampleRate,
                latencyHint: 'interactive'
            };

            this.audioContext = new (window.AudioContext || window.webkitAudioContext)(audioContextOptions);
            console.log('Audio context created:', {
                state: this.audioContext.state,
                sampleRate: this.audioContext.sampleRate,
                baseLatency: this.audioContext.baseLatency,
                outputLatency: this.audioContext.outputLatency
            });

            // Set sink if supported and output device selected
            if (this.selectedOutputDevice && this.audioContext.setSinkId) {
                try {
                    await this.audioContext.setSinkId(this.selectedOutputDevice);
                    console.log('Audio output set to:', this.selectedOutputDevice);
                } catch (error) {
                    console.warn('Failed to set audio output device:', error);
                }
            }

            // Create audio nodes
            const inputSource = this.audioContext.createMediaStreamSource(this.inputStream);
            this.inputGain = this.audioContext.createGain();
            this.outputGain = this.audioContext.createGain();
            
            // Create separate analysers for input and output
            this.inputAnalyser = this.audioContext.createAnalyser();
            this.outputAnalyser = this.audioContext.createAnalyser();
            
            // Configure analysers for better visualization
            this.inputAnalyser.fftSize = 512;
            this.inputAnalyser.smoothingTimeConstant = 0.1;
            this.outputAnalyser.fftSize = 512;
            this.outputAnalyser.smoothingTimeConstant = 0.1;

            console.log('Audio nodes created');

            // Create script processor for real-time audio processing
            this.scriptProcessor = this.audioContext.createScriptProcessor(this.bufferSize, 2, 2);
            
            console.log('Connecting audio graph...');
            
            // Connect the audio graph
            inputSource.connect(this.inputAnalyser);  // For input visualization
            inputSource.connect(this.inputGain);
            this.inputGain.connect(this.scriptProcessor);
            this.scriptProcessor.connect(this.outputAnalyser); // For output visualization
            this.scriptProcessor.connect(this.outputGain);
            this.outputGain.connect(this.audioContext.destination);

            console.log('Audio graph connected');

            // Set initial volumes
            this.inputGain.gain.value = this.inputVolume;
            this.outputGain.gain.value = this.outputVolume;

            console.log('Volumes set:', {
                input: this.inputVolume,
                output: this.outputVolume
            });

            // Process audio in real-time
            this.scriptProcessor.onaudioprocess = (event) => {
                this.processAudioBuffer(event);
            };

            console.log('Audio processing callback set');

            // Start visualization loop
            this.startVisualization();

            console.log('=== Audio initialization complete ===');
            console.log('Final audio context state:', this.audioContext.state);
            this.updateSystemStatus('cloud-status', 'READY');
            return true;

        } catch (error) {
            console.error('=== Audio initialization failed ===');
            console.error('Error details:', {
                name: error.name,
                message: error.message,
                stack: error.stack
            });
            this.updateSystemStatus('cloud-status', 'ERROR');
            return false;
        }
    }

    processAudioBuffer(event) {
        const inputBuffer = event.inputBuffer;
        const outputBuffer = event.outputBuffer;
        
        // Get input audio data
        const inputDataL = inputBuffer.getChannelData(0);
        const inputDataR = inputBuffer.getChannelData(1);
        
        // Get output audio data for playback
        const outputDataL = outputBuffer.getChannelData(0);
        const outputDataR = outputBuffer.getChannelData(1);
        
        // Process 2-second chunk buffering for Magenta RT
        this.bufferAudioChunk(inputDataL, inputDataR);
        
        // Mix input with generated audio from queue
        this.mixGeneratedAudio(outputDataL, outputDataR, inputDataL, inputDataR);
        
        // Capture waveform data for visualization (downsample for display)
        this.captureWaveformData(inputDataL, outputDataL);
        
        // Debug audio levels occasionally
        if (Math.random() < 0.005) { // 0.5% of frames
            let maxL = 0, maxR = 0;
            for (let i = 0; i < inputBuffer.length; i++) {
                maxL = Math.max(maxL, Math.abs(inputDataL[i]));
                maxR = Math.max(maxR, Math.abs(inputDataR[i]));
            }
            if (maxL > 0.001 || maxR > 0.001) {
                console.log('Buffer audio levels:', { 
                    maxL: maxL.toFixed(4), 
                    maxR: maxR.toFixed(4),
                    bufferPosition: this.chunkBufferPosition,
                    chunkProgress: (this.chunkBufferPosition / this.chunkSamples * 100).toFixed(1) + '%'
                });
            }
        }
    }
    
    bufferAudioChunk(inputDataL, inputDataR) {
        const bufferSize = inputDataL.length;
        
        // Copy input data into chunk buffer (interleaved stereo)
        for (let i = 0; i < bufferSize; i++) {
            if (this.chunkBufferPosition < this.chunkSamples) {
                const stereoIndex = this.chunkBufferPosition * 2;
                this.audioChunkBuffer[stereoIndex] = inputDataL[i];
                this.audioChunkBuffer[stereoIndex + 1] = inputDataR[i];
                this.chunkBufferPosition++;
            }
        }
        
        // When we have a complete 2-second chunk, send it to Magenta RT
        if (this.chunkBufferPosition >= this.chunkSamples) {
            this.sendAudioChunkToMagenta();
            this.resetChunkBuffer();
        }
    }
    
    resetChunkBuffer() {
        this.chunkBufferPosition = 0;
        this.audioChunkBuffer.fill(0);
        console.log('Reset audio chunk buffer for next 2-second chunk');
    }
    
    mixGeneratedAudio(outputDataL, outputDataR, inputDataL, inputDataR) {
        const bufferSize = outputDataL.length;
        
        // Mix settings
        const inputFeedback = 0.05; // Low input feedback to prevent loops
        const generatedVolume = 0.8; // Generated audio volume
        
        // Start with low-volume input feedback
        for (let i = 0; i < bufferSize; i++) {
            outputDataL[i] = inputDataL[i] * inputFeedback;
            outputDataR[i] = inputDataR[i] * inputFeedback;
        }
        
        // Mix in generated audio from queue
        this.playGeneratedAudio(outputDataL, outputDataR, bufferSize, generatedVolume);
    }
    
    playGeneratedAudio(outputDataL, outputDataR, bufferSize, volume) {
        // If no current chunk and queue has audio, start playing next chunk
        if (!this.currentGeneratedChunk && this.generatedAudioQueue.length > 0) {
            this.currentGeneratedChunk = this.generatedAudioQueue.shift();
            this.playbackPosition = 0;
            console.log('Started playing new generated audio chunk');
        }
        
        // If we have a current chunk, mix it into the output
        if (this.currentGeneratedChunk && this.currentGeneratedChunk.playbackData) {
            const chunkData = this.currentGeneratedChunk.playbackData;
            const chunkSamples = chunkData.length / 2; // Stereo interleaved
            
            for (let i = 0; i < bufferSize; i++) {
                if (this.playbackPosition < chunkSamples) {
                    // Get stereo sample from chunk (interleaved format)
                    const sampleIndex = this.playbackPosition * 2;
                    const leftSample = chunkData[sampleIndex] || 0;
                    const rightSample = chunkData[sampleIndex + 1] || 0;
                    
                    // Mix with existing output
                    outputDataL[i] += leftSample * volume;
                    outputDataR[i] += rightSample * volume;
                    
                    this.playbackPosition++;
                } else {
                    // Current chunk finished, prepare for next
                    this.currentGeneratedChunk = null;
                    this.playbackPosition = 0;
                    break;
                }
            }
        }
    }

    startVisualization() {
        if (this.animationId) {
            cancelAnimationFrame(this.animationId);
        }

        const animate = () => {
            this.updateVUMeters();
            this.updateWaveform();
            this.updateTrackLEDs();
            this.animationId = requestAnimationFrame(animate);
        };
        
        animate();
    }

    stopVisualization() {
        if (this.animationId) {
            cancelAnimationFrame(this.animationId);
            this.animationId = null;
        }
    }

    updateVUMeters() {
        this.updateInputVUMeter();
        this.updateOutputVUMeter();
    }

    updateInputVUMeter() {
        if (!this.inputAnalyser) return;

        const bufferLength = this.inputAnalyser.frequencyBinCount;
        const dataArray = new Uint8Array(bufferLength);
        this.inputAnalyser.getByteFrequencyData(dataArray);
        
        // Calculate average level
        const average = dataArray.reduce((sum, value) => sum + value, 0) / bufferLength;
        const level = Math.floor((average / 255) * 10) + 1; // 1-10 scale
        
        // Update VU meter bars
        const vuMeter = document.getElementById('input-vu');
        if (vuMeter) {
            const bars = vuMeter.querySelectorAll('.vu-bar');
            bars.forEach((bar, index) => {
                const barLevel = index + 1;
                if (barLevel <= level) {
                    bar.classList.add('active');
                } else {
                    bar.classList.remove('active');
                }
            });
        }
    }

    updateOutputVUMeter() {
        if (!this.outputAnalyser) return;

        const bufferLength = this.outputAnalyser.frequencyBinCount;
        const dataArray = new Uint8Array(bufferLength);
        this.outputAnalyser.getByteFrequencyData(dataArray);
        
        // Calculate average level
        const average = dataArray.reduce((sum, value) => sum + value, 0) / bufferLength;
        const level = Math.floor((average / 255) * 10) + 1; // 1-10 scale
        
        // Update VU meter bars
        const vuMeter = document.getElementById('output-vu');
        if (vuMeter) {
            const bars = vuMeter.querySelectorAll('.vu-bar');
            bars.forEach((bar, index) => {
                const barLevel = index + 1;
                if (barLevel <= level) {
                    bar.classList.add('active');
                } else {
                    bar.classList.remove('active');
                }
            });
        }
    }

    captureWaveformData(inputData, outputData) {
        const bufferSize = inputData.length;
        const downsample = Math.floor(bufferSize / 32); // Reduce 4096 samples to ~128 points
        
        // Downsample audio data for waveform display
        for (let i = 0; i < bufferSize; i += downsample) {
            if (this.waveformSampleCounter % 2 === 0) { // Every other sample for smoother scroll
                // Shift arrays left and add new data point
                this.inputWaveformData.shift();
                this.outputWaveformData.shift();
                
                // Calculate RMS for this downsample window
                let inputSum = 0, outputSum = 0;
                for (let j = 0; j < downsample && (i + j) < bufferSize; j++) {
                    inputSum += inputData[i + j] * inputData[i + j];
                    outputSum += outputData[i + j] * outputData[i + j];
                }
                
                const inputRMS = Math.sqrt(inputSum / downsample);
                const outputRMS = Math.sqrt(outputSum / downsample);
                
                this.inputWaveformData.push(inputRMS);
                this.outputWaveformData.push(outputRMS);
            }
            this.waveformSampleCounter++;
        }
    }
    
    updateWaveform() {
        this.updateDualWaveform();
    }
    
    updateDualWaveform() {
        const inputCanvas = document.getElementById('input-waveform-canvas');
        const outputCanvas = document.getElementById('output-waveform-canvas');
        
        if (!inputCanvas || !outputCanvas) return;
        
        this.drawWaveform(inputCanvas, this.inputWaveformData, '#00ff41', 'INPUT');
        this.drawWaveform(outputCanvas, this.outputWaveformData, '#ff6b00', 'OUTPUT');
    }
    
    drawWaveform(canvas, waveformData, color, label) {
        const ctx = canvas.getContext('2d');
        const width = canvas.width;
        const height = canvas.height;
        const centerY = height / 2;
        
        // Clear canvas
        ctx.fillStyle = '#000';
        ctx.fillRect(0, 0, width, height);
        
        // Draw center line
        ctx.strokeStyle = '#333';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(0, centerY);
        ctx.lineTo(width, centerY);
        ctx.stroke();
        
        // Draw waveform
        ctx.strokeStyle = color;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        
        const stepX = width / waveformData.length;
        
        for (let i = 0; i < waveformData.length; i++) {
            const x = i * stepX;
            const amplitude = waveformData[i] * centerY * 8; // Scale amplitude
            const y = centerY - amplitude;
            
            if (i === 0) {
                ctx.moveTo(x, y);
            } else {
                ctx.lineTo(x, y);
            }
        }
        
        ctx.stroke();
        
        // Draw amplitude mirror (below center line)
        ctx.beginPath();
        for (let i = 0; i < waveformData.length; i++) {
            const x = i * stepX;
            const amplitude = waveformData[i] * centerY * 8;
            const y = centerY + amplitude;
            
            if (i === 0) {
                ctx.moveTo(x, y);
            } else {
                ctx.lineTo(x, y);
            }
        }
        ctx.stroke();
        
        // Add subtle glow effect
        ctx.shadowColor = color;
        ctx.shadowBlur = 2;
        ctx.stroke();
        ctx.shadowBlur = 0;
    }

    updateTrackLEDs() {
        // Update LED rings around track knobs based on activity
        for (let trackId = 1; trackId <= 8; trackId++) {
            const track = this.tracks[trackId];
            if (!track) continue;
            
            const ledRing = document.querySelector(`.track-strip[data-track="${trackId}"] .led-ring`);
            if (!ledRing) continue;
            
            const leds = ledRing.querySelectorAll('.led');
            const activeLedsCount = Math.floor((track.knobValue / 100) * 8);
            
            leds.forEach((led, index) => {
                if (index < activeLedsCount) {
                    led.classList.add('active');
                } else {
                    led.classList.remove('active');
                }
            });
            
            // Update status LED
            const statusLed = document.getElementById(`track${trackId}-status`);
            if (statusLed) {
                if (track.active) {
                    statusLed.classList.add('active');
                } else {
                    statusLed.classList.remove('active');
                }
            }
        }
    }

    async startAudio() {
        if (this.isRunning) return;
        
        const success = await this.initializeAudio();
        if (!success) return;
        
        // Resume audio context if suspended
        if (this.audioContext.state === 'suspended') {
            await this.audioContext.resume();
        }
        
        this.isRunning = true;
        this.updateSystemStatus('cloud-status', 'RUNNING');
        
        console.log('Audio started successfully');
        console.log('Input device:', this.selectedInputDevice || 'default');
        console.log('Output device:', this.selectedOutputDevice || 'default');
    }

    stopAudio() {
        if (!this.isRunning) return;
        
        this.stopVisualization();
        
        if (this.scriptProcessor) {
            this.scriptProcessor.disconnect();
            this.scriptProcessor = null;
        }
        
        if (this.audioContext) {
            this.audioContext.close();
            this.audioContext = null;
        }
        
        if (this.inputStream) {
            this.inputStream.getTracks().forEach(track => track.stop());
            this.inputStream = null;
        }
        
        this.isRunning = false;
        this.updateSystemStatus('cloud-status', 'STOPPED');
        
        console.log('Audio stopped');
    }

    // Cloud service connection methods
    async initializeCloudConnection() {
        try {
            console.log('=== Initializing cloud connection ===');
            this.updateSystemStatus('system-latency', 'Connecting...');
            
            // Test health endpoint
            const response = await fetch(`${this.cloudServiceUrl}/api/v1/health`);
            const health = await response.json();
            
            if (health.status === 'operational') {
                console.log('Cloud service is operational:', health);
                this.updateSystemStatus('system-latency', 'Connected');
                return await this.createSession();
            } else {
                throw new Error('Cloud service not operational');
            }
            
        } catch (error) {
            console.error('Failed to connect to cloud service:', error);
            this.updateSystemStatus('system-latency', 'Offline');
            return false;
        }
    }
    
    async createSession() {
        try {
            const response = await fetch(`${this.cloudServiceUrl}/api/v1/sessions`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify({
                    style_prompt: 'ambient electronic music',
                    temperature: 1.2
                })
            });
            
            const session = await response.json();
            this.currentSession = session;
            
            console.log('Session created:', session);
            this.connectWebSocket();
            
            return true;
        } catch (error) {
            console.error('Failed to create session:', error);
            return false;
        }
    }
    
    connectWebSocket() {
        if (!this.currentSession) return;
        
        const wsUrl = `ws://35.238.253.45:8000/ws/audio-generation/${this.currentSession.session_id}`;
        console.log('Connecting WebSocket:', wsUrl);
        
        this.websocket = new WebSocket(wsUrl);
        
        this.websocket.onopen = () => {
            console.log('WebSocket connected');
            this.updateSystemStatus('system-latency', 'Ready');
        };
        
        this.websocket.onmessage = (event) => {
            try {
                const message = JSON.parse(event.data);
                this.handleWebSocketMessage(message);
            } catch (error) {
                console.error('WebSocket message parse error:', error);
            }
        };
        
        this.websocket.onclose = () => {
            console.log('WebSocket disconnected');
            this.updateSystemStatus('system-latency', 'Disconnected');
        };
        
        this.websocket.onerror = (error) => {
            console.error('WebSocket error:', error);
            this.updateSystemStatus('system-latency', 'Error');
        };
    }
    
    handleWebSocketMessage(message) {
        console.log('WebSocket message:', message);
        
        switch (message.type) {
            case 'status':
                console.log('Status:', message.message);
                if (message.state) {
                    this.updateSystemStatus('cloud-status', message.state.toUpperCase());
                }
                break;
            case 'generated_audio':
                this.handleGeneratedAudioChunk(message);
                break;
            case 'generated_sample':
                this.handleGeneratedSample(message);
                break;
            case 'audio_injection_response':
                this.handleMagentaRTResponse(message);
                break;
            case 'error':
                console.error('Server error:', message.message);
                this.updateSystemStatus('cloud-status', 'ERROR');
                break;
        }
    }
    
    handleMagentaRTResponse(message) {
        console.log('Received Magenta RT audio response:', {
            latency_ms: message.latency_ms,
            chunk_duration: message.chunk_duration,
            data_size: message.data ? message.data.length : 0
        });
        
        if (!message.data) {
            console.error('No audio data in Magenta RT response');
            return;
        }
        
        try {
            // Decode base64 audio data
            const binaryString = atob(message.data);
            const bytes = new Uint8Array(binaryString.length);
            for (let i = 0; i < binaryString.length; i++) {
                bytes[i] = binaryString.charCodeAt(i);
            }
            
            // Convert bytes back to Float32Array (stereo interleaved)
            const audioData = new Float32Array(bytes.buffer);
            
            // Add to playback queue with metadata
            const audioChunk = {
                data: audioData,
                duration: message.chunk_duration || this.chunkDurationSeconds,
                timestamp: message.timestamp || Date.now(),
                latency: message.latency_ms || 0,
                crossfadeData: null // Will be populated from crossfade portion
            };
            
            // Extract crossfade data (first 40ms of the chunk)
            if (audioData.length >= this.crossfadeSamples * 2) {
                audioChunk.crossfadeData = audioData.slice(0, this.crossfadeSamples * 2);
                audioChunk.playbackData = audioData.slice(this.crossfadeSamples * 2);
            } else {
                audioChunk.playbackData = audioData;
            }
            
            this.generatedAudioQueue.push(audioChunk);
            console.log(`Added audio chunk to queue. Queue length: ${this.generatedAudioQueue.length}`);
            
            // Update status to show successful generation
            this.updateSystemStatus('cloud-status', 'READY');
            if (message.latency_ms) {
                this.updateSystemStatus('system-latency', `${message.latency_ms}ms`);
            }
            
        } catch (error) {
            console.error('Error processing Magenta RT response:', error);
            this.updateSystemStatus('cloud-status', 'ERROR');
        }
    }
    
    handleGeneratedSample(message) {
        try {
            const padId = message.pad_id;
            console.log(`Received generated sample for pad ${padId}`);
            
            // Remove generating state
            const pad = document.getElementById(`pad${padId}`);
            if (pad) {
                pad.classList.remove('generating');
            }
            
            // Decode the base64 audio data
            const audioData = atob(message.data);
            const audioArray = new Float32Array(audioData.length / 4);
            
            for (let i = 0; i < audioArray.length; i++) {
                const bytes = audioData.slice(i * 4, (i + 1) * 4);
                const view = new DataView(new ArrayBuffer(4));
                for (let j = 0; j < 4; j++) {
                    view.setUint8(j, bytes.charCodeAt(j));
                }
                audioArray[i] = view.getFloat32(0, true);
            }
            
            // Create audio buffer and play it
            const audioBuffer = this.audioContext.createBuffer(1, audioArray.length, message.sampleRate || 44100);
            audioBuffer.copyToChannel(audioArray, 0);
            
            const source = this.audioContext.createBufferSource();
            source.buffer = audioBuffer;
            source.connect(this.outputGain);
            source.start();
            
            console.log(`Played generated sample for pad ${padId}: ${audioArray.length} samples`);
            
        } catch (error) {
            console.error('Error playing generated sample:', error);
            
            // Remove generating state on error
            const pad = document.getElementById(`pad${padId}`);
            if (pad) {
                pad.classList.remove('generating');
            }
        }
    }
    
    handleGeneratedAudio(message) {
        try {
            // Decode the base64 audio data
            const audioData = atob(message.data);
            const audioArray = new Float32Array(audioData.length / 4);
            
            for (let i = 0; i < audioArray.length; i++) {
                const bytes = audioData.slice(i * 4, (i + 1) * 4);
                const view = new DataView(new ArrayBuffer(4));
                for (let j = 0; j < 4; j++) {
                    view.setUint8(j, bytes.charCodeAt(j));
                }
                audioArray[i] = view.getFloat32(0, true);
            }
            
            // Create audio buffer and play it
            const audioBuffer = this.audioContext.createBuffer(1, audioArray.length, message.sampleRate);
            audioBuffer.copyToChannel(audioArray, 0);
            
            const source = this.audioContext.createBufferSource();
            source.buffer = audioBuffer;
            source.connect(this.outputGain);
            source.start();
            
            console.log(`Played generated audio: ${audioArray.length} samples, ${message.latency_ms}ms latency`);
            this.updateSystemStatus('system-latency', `${message.latency_ms}ms`);
            
        } catch (error) {
            console.error('Error playing generated audio:', error);
        }
    }
    
    sendAudioChunkToMagenta() {
        if (!this.websocket || this.websocket.readyState !== WebSocket.OPEN) {
            console.warn('WebSocket not connected - cannot send audio chunk to Magenta RT');
            return;
        }
        
        console.log('Sending 2-second audio chunk to Magenta RT service');
        
        // Convert Float32Array to base64 for transmission
        const bytes = new Uint8Array(this.audioChunkBuffer.buffer);
        const base64 = btoa(String.fromCharCode.apply(null, bytes));
        
        // Collect active track prompts with weights (like Magenta RT notebook multi-prompt system)
        const activePrompts = [];
        for (let trackId = 1; trackId <= 8; trackId++) {
            const track = this.tracks[trackId];
            // Include tracks that have knob value > 0 AND are not muted
            if (track && track.knobValue > 0 && !track.mute) {
                const weight = track.knobValue / 100.0; // Convert 0-100 to 0.0-1.0
                activePrompts.push({
                    prompt: track.prompt,
                    weight: weight,
                    track_id: trackId
                });
            }
        }
        
        // If no tracks are active (all muted or zero), use the selected track if not muted
        if (activePrompts.length === 0) {
            const selectedTrack = this.tracks[this.selectedTrack];
            if (selectedTrack && !selectedTrack.mute) {
                activePrompts.push({
                    prompt: selectedTrack.prompt,
                    weight: Math.max(0.1, selectedTrack.knobValue / 100.0), // Minimum 10% if selected
                    track_id: this.selectedTrack
                });
            } else {
                // Fallback: use a default prompt if all tracks are muted
                activePrompts.push({
                    prompt: 'ambient background texture',
                    weight: 0.1,
                    track_id: 0 // Special ID for fallback
                });
                console.log('All tracks muted - using fallback ambient prompt');
            }
        }
        
        // Debug: Show muted vs active tracks
        const mutedTracks = [];
        for (let trackId = 1; trackId <= 8; trackId++) {
            const track = this.tracks[trackId];
            if (track && track.mute) {
                mutedTracks.push(trackId);
            }
        }
        
        console.log(`Sending ${activePrompts.length} style prompts to Magenta RT:`, 
                    activePrompts.map(p => `Track ${p.track_id}: ${p.prompt} (${(p.weight*100).toFixed(0)}%)`));
        
        if (mutedTracks.length > 0) {
            console.log(`Muted tracks (weight = 0):`, mutedTracks);
        }
        
        // Send Magenta RT Audio Injection message with multiple prompts
        const message = {
            type: 'audio_injection',
            data: base64,
            format: 'float32',
            sampleRate: this.sampleRate,
            channels: 2,
            chunkDuration: this.chunkDurationSeconds,
            timestamp: Date.now(),
            // Multi-prompt system (like Magenta RT notebook)
            style_prompts: activePrompts, // Array of {prompt, weight, track_id}
            temperature: this.magentaTemperature || 1.2,
            guidance_weight: this.magentaGuidanceWeight || 1.5,
            topk: 30,
            beats_per_loop: this.magentaBeatsPerLoop || 8,
            bpm: this.bpm || 120,
            model_feedback: 0.0, // Start with no feedback, increase after intro
            input_volume: 1.0,
            model_volume: 0.0 // Will be increased by server after intro loops
        };
        
        this.websocket.send(JSON.stringify(message));
        
        // Show visual feedback that chunk was sent
        this.updateSystemStatus('cloud-status', 'PROCESSING');
        
        // Reset status after expected processing time
        setTimeout(() => {
            if (this.websocket && this.websocket.readyState === WebSocket.OPEN) {
                this.updateSystemStatus('cloud-status', 'READY');
            }
        }, 500); // Reset after 500ms
    }
    
    // Legacy method - keep for backwards compatibility but update
    sendAudioToCloud(audioData) {
        // This method is now deprecated in favor of sendAudioChunkToMagenta
        // But we'll keep it for any existing code that might call it
        console.log('Legacy sendAudioToCloud called - consider using sendAudioChunkToMagenta instead');
    }

    // Track management methods
    selectTrack(trackId) {
        this.selectedTrack = trackId;
        
        // Update visual selection
        document.querySelectorAll('.knob-unit').forEach(unit => {
            unit.classList.remove('selected');
        });
        
        const selectedUnit = document.querySelector(`.knob-unit[data-track="${trackId}"]`);
        if (selectedUnit) {
            selectedUnit.classList.add('selected');
        }
        
        // Update style prompt with selected track's prompt
        const track = this.tracks[trackId];
        if (track) {
            const promptTextarea = document.getElementById('style-prompt');
            if (promptTextarea) {
                promptTextarea.value = track.prompt || '';
            }
        }
        
        console.log('Selected track:', trackId);
    }

    updateTrackPrompt(trackId, prompt) {
        if (this.tracks[trackId]) {
            this.tracks[trackId].prompt = prompt;
            console.log(`Updated track ${trackId} prompt:`, prompt);
        }
    }

    // Simplified track management for MPC-style interface
    toggleTrackActive(trackId) {
        if (!this.tracks[trackId]) return;
        
        this.tracks[trackId].active = !this.tracks[trackId].active;
        
        console.log(`Track ${trackId} active:`, this.tracks[trackId].active);
        
        // Update Magenta generation
        if (this.tracks[trackId].active) {
            this.updateMagentaTrack(trackId);
        }
    }

    updateTrackKnob(trackId, value) {
        if (!this.tracks[trackId]) return;
        
        this.tracks[trackId].knobValue = value;
        // Convert knob value (0-100) to Magenta temperature (0.1-1.5)
        this.tracks[trackId].temperature = 0.1 + (value / 100) * 1.4;
        
        // Update knob pointer rotation
        const knob = document.getElementById(`track${trackId}-knob`);
        if (knob) {
            const pointer = knob.querySelector('.knob-pointer');
            if (pointer) {
                const rotation = (value / 100) * 270 - 135; // -135 to +135 degrees
                pointer.style.transform = `translateX(-50%) rotate(${rotation}deg)`;
            }
        }
        
        console.log(`Track ${trackId} knob: ${value}% (temp: ${this.tracks[trackId].temperature.toFixed(2)})`);
        
        // Update Magenta generation if track is active
        if (this.tracks[trackId].active) {
            this.updateMagentaTrack(trackId);
        }
    }

    // System status updates
    updateSystemStatus(elementId, value) {
        const element = document.getElementById(elementId);
        if (element) {
            element.textContent = value;
            
            // Add status-specific classes
            if (elementId === 'cloud-status') {
                element.classList.remove('offline');
                if (value === 'OFFLINE' || value === 'ERROR' || value === 'STOPPED') {
                    element.classList.add('offline');
                }
            }
        }
    }

    // Initialize all UI event handlers
    initializeUI() {
        this.initializeTransportControls();
        this.initializeTrackControls();
        this.initializeGlobalControls();
        this.initializeStyleControls();
        
        // Initialize system status
        this.updateSystemStatus('system-latency', '--ms');
        this.updateSystemStatus('cloud-status', 'OFFLINE');
        this.updateSystemStatus('active-tracks', '0/8');
        
        // Select first track by default
        this.selectTrack(1);
    }

    initializeTransportControls() {
        const playBtn = document.getElementById('play-btn');
        const stopBtn = document.getElementById('stop-btn');
        const recordBtn = document.getElementById('record-btn');
        
        if (playBtn) {
            playBtn.addEventListener('click', () => {
                if (!this.isRunning) {
                    this.startAudio();
                    playBtn.classList.add('active');
                    stopBtn.classList.remove('active');
                }
            });
        }
        
        if (stopBtn) {
            stopBtn.addEventListener('click', () => {
                if (this.isRunning) {
                    this.stopAudio();
                    stopBtn.classList.add('active');
                    playBtn.classList.remove('active');
                }
            });
        }
        
        if (recordBtn) {
            recordBtn.addEventListener('click', () => {
                // TODO: Implement recording functionality
                recordBtn.classList.toggle('active');
                console.log('Record toggled');
            });
        }
    }

    initializeTrackControls() {
        for (let trackId = 1; trackId <= 8; trackId++) {
            // Track selection (using new knob-unit structure)
            const knobUnit = document.querySelector(`.knob-unit[data-track="${trackId}"]`);
            if (knobUnit) {
                knobUnit.addEventListener('click', (e) => {
                    // Don't select track if clicking on knob specifically
                    if (!e.target.closest('.knob')) {
                        this.selectTrack(trackId);
                    }
                });
            }
            
            // Knob interaction
            const knob = document.getElementById(`track${trackId}-knob`);
            if (knob) {
                let isDragging = false;
                let startY = 0;
                let startValue = this.tracks[trackId].knobValue;
                
                knob.addEventListener('mousedown', (e) => {
                    isDragging = true;
                    startY = e.clientY;
                    startValue = this.tracks[trackId].knobValue;
                    e.preventDefault();
                });
                
                document.addEventListener('mousemove', (e) => {
                    if (!isDragging) return;
                    
                    const deltaY = startY - e.clientY; // Inverted for natural feel
                    const newValue = Math.max(0, Math.min(100, startValue + deltaY * 0.5));
                    
                    this.updateTrackKnob(trackId, newValue);
                });
                
                document.addEventListener('mouseup', () => {
                    isDragging = false;
                });
            }
        }
        
        // Initialize sample pads
        this.initializeSamplePads();
    }
    
    initializeSamplePads() {
        for (let padId = 1; padId <= 8; padId++) {
            const pad = document.getElementById(`pad${padId}`);
            if (pad) {
                // Right-click to select for editing
                pad.addEventListener('contextmenu', (e) => {
                    e.preventDefault();
                    this.selectSample(padId);
                });
                
                // Regular click to trigger
                pad.addEventListener('click', () => {
                    this.triggerSamplePad(padId);
                });
                
                // Visual feedback
                pad.addEventListener('mousedown', () => {
                    pad.classList.add('triggered');
                });
                
                pad.addEventListener('mouseup', () => {
                    setTimeout(() => {
                        pad.classList.remove('triggered');
                    }, 150);
                });
            }
        }
    }
    
    triggerSamplePad(padId) {
        console.log(`Sample pad ${padId} triggered`);
        
        // Select this sample to update prompt bar
        this.selectSample(padId);
        
        // Get the sample prompt for this pad
        const samplePrompt = this.samplePrompts[padId] || `${padLabel} drum sample`;
        
        console.log(`Triggering Magenta sample generation for pad ${padId}: ${samplePrompt}`);
        
        // Visual feedback - triggered state
        const pad = document.getElementById(`pad${padId}`);
        if (pad) {
            pad.classList.add('triggered');
            setTimeout(() => {
                pad.classList.remove('triggered');
            }, 150);
        }
        
        // Request sample generation from Magenta cloud service
        this.requestSampleGeneration(padId, samplePrompt);
    }

    requestSampleGeneration(padId, prompt) {
        if (!this.websocket || this.websocket.readyState !== WebSocket.OPEN) {
            console.warn('WebSocket not connected - cannot generate sample');
            return;
        }

        console.log(`Requesting sample generation for pad ${padId}: ${prompt}`);
        
        // Add generating visual state
        const pad = document.getElementById(`pad${padId}`);
        if (pad) {
            pad.classList.add('generating');
        }

        // Send sample generation request to Magenta cloud service
        const message = {
            type: 'generate_sample',
            pad_id: padId,
            prompt: prompt,
            style: 'drum_sample',
            duration: 1.0, // 1 second sample
            temperature: 1.0,
            timestamp: Date.now()
        };

        this.websocket.send(JSON.stringify(message));
        
        // Remove generating state after timeout (in case no response)
        setTimeout(() => {
            if (pad) {
                pad.classList.remove('generating');
            }
        }, 5000);
    }

    initializeGlobalControls() {
        const powerBtn = document.getElementById('power-btn');
        const settingsBtn = document.getElementById('settings-btn');
        const cloudBtn = document.getElementById('cloud-btn');
        
        if (powerBtn) {
            powerBtn.addEventListener('click', () => {
                if (this.isRunning) {
                    this.stopAudio();
                } else {
                    this.startAudio();
                }
            });
        }
        
        if (settingsBtn) {
            settingsBtn.addEventListener('click', () => {
                this.showSettingsModal();
            });
        }
        
        if (cloudBtn) {
            cloudBtn.addEventListener('click', () => {
                this.toggleCloudConnection();
            });
        }
        
        // Initialize Magenta RT parameter controls
        this.initializeMagentaControls();
    }
    
    showSettingsModal() {
        const modal = document.getElementById('settings-modal');
        if (modal) {
            modal.style.display = 'block';
            this.initializeSettingsModal();
        }
    }
    
    initializeSettingsModal() {
        // Populate current device selections
        const inputSelect = document.getElementById('inputDevice');
        const outputSelect = document.getElementById('outputDevice');
        
        // Settings modal event listeners
        const closeBtn = document.getElementById('settings-modal-close');
        const cancelBtn = document.getElementById('settings-cancel');
        const saveBtn = document.getElementById('settings-save');
        
        if (closeBtn) {
            closeBtn.addEventListener('click', () => {
                document.getElementById('settings-modal').style.display = 'none';
            });
        }
        
        if (cancelBtn) {
            cancelBtn.addEventListener('click', () => {
                document.getElementById('settings-modal').style.display = 'none';
            });
        }
        
        if (saveBtn) {
            saveBtn.addEventListener('click', () => {
                this.applySettings();
                document.getElementById('settings-modal').style.display = 'none';
            });
        }
    }
    
    applySettings() {
        const inputDevice = document.getElementById('inputDevice').value;
        const outputDevice = document.getElementById('outputDevice').value;
        const sampleRate = parseInt(document.getElementById('sampleRate').value);
        const bufferSize = parseInt(document.getElementById('bufferSize').value);
        const serverUrl = document.getElementById('serverUrl').value;
        const apiKey = document.getElementById('apiKey').value;
        
        // Apply audio settings
        if (sampleRate !== this.sampleRate || bufferSize !== this.bufferSize) {
            this.sampleRate = sampleRate;
            this.bufferSize = bufferSize;
            
            // Restart audio with new settings if running
            if (this.isRunning) {
                this.stopAudio();
                setTimeout(() => this.startAudio(), 100);
            }
        }
        
        // Store settings in localStorage
        localStorage.setItem('fredgenta_settings', JSON.stringify({
            inputDevice,
            outputDevice,
            sampleRate,
            bufferSize,
            serverUrl,
            apiKey
        }));
        
        console.log('Settings applied:', { inputDevice, outputDevice, sampleRate, bufferSize });
    }
    
    loadSettings() {
        const saved = localStorage.getItem('fredgenta_settings');
        if (saved) {
            try {
                const settings = JSON.parse(saved);
                if (settings.sampleRate) this.sampleRate = settings.sampleRate;
                if (settings.bufferSize) this.bufferSize = settings.bufferSize;
                return settings;
            } catch (e) {
                console.warn('Failed to load settings:', e);
            }
        }
        return {};
    }
    
    toggleCloudConnection() {
        if (this.cloudConnection && this.cloudConnection.readyState === WebSocket.OPEN) {
            this.disconnectFromCloud();
        } else {
            this.connectToCloud();
        }
    }
    
    updateCloudStatus(status) {
        const cloudBtn = document.getElementById('cloud-btn');
        if (cloudBtn) {
            cloudBtn.classList.remove('connected', 'disconnected', 'connecting');
            cloudBtn.classList.add(status);
            
            const statusDisplay = document.getElementById('cloud-status');
            if (statusDisplay) {
                switch (status) {
                    case 'connected':
                        statusDisplay.textContent = 'ONLINE';
                        statusDisplay.style.color = '#00ff41';
                        break;
                    case 'connecting':
                        statusDisplay.textContent = 'CONNECTING';
                        statusDisplay.style.color = '#ffaa00';
                        break;
                    case 'disconnected':
                    default:
                        statusDisplay.textContent = 'OFFLINE';
                        statusDisplay.style.color = '#ff4444';
                        break;
                }
            }
        }
    }
    
    connectToCloud() {
        const settings = this.loadSettings();
        const serverUrl = settings.serverUrl || 'ws://localhost:8080/ws';
        
        this.updateCloudStatus('connecting');
        
        try {
            this.cloudConnection = new WebSocket(serverUrl);
            
            this.cloudConnection.onopen = () => {
                console.log('Connected to Magenta RT service');
                this.updateCloudStatus('connected');
            };
            
            this.cloudConnection.onmessage = (event) => {
                this.handleCloudMessage(event);
            };
            
            this.cloudConnection.onclose = () => {
                console.log('Disconnected from Magenta RT service');
                this.updateCloudStatus('disconnected');
                this.cloudConnection = null;
            };
            
            this.cloudConnection.onerror = (error) => {
                console.error('Cloud connection error:', error);
                this.updateCloudStatus('disconnected');
            };
        } catch (error) {
            console.error('Failed to connect to cloud:', error);
            this.updateCloudStatus('disconnected');
        }
    }
    
    disconnectFromCloud() {
        if (this.cloudConnection) {
            this.cloudConnection.close();
            this.cloudConnection = null;
        }
        this.updateCloudStatus('disconnected');
    }
    
    initializeMagentaControls() {
        const temperatureSlider = document.getElementById('temperature-slider');
        const temperatureValue = document.getElementById('temperature-value');
        const guidanceSlider = document.getElementById('guidance-slider');
        const guidanceValue = document.getElementById('guidance-value');
        const beatsPerLoop = document.getElementById('beats-per-loop');
        
        // Temperature control
        if (temperatureSlider && temperatureValue) {
            temperatureSlider.addEventListener('input', (e) => {
                const value = parseFloat(e.target.value);
                temperatureValue.textContent = value.toFixed(1);
                // Store in global parameters for next audio chunk
                this.magentaTemperature = value;
                console.log('Temperature updated:', value);
            });
        }
        
        // Guidance weight control  
        if (guidanceSlider && guidanceValue) {
            guidanceSlider.addEventListener('input', (e) => {
                const value = parseFloat(e.target.value);
                guidanceValue.textContent = value.toFixed(1);
                // Store in global parameters
                this.magentaGuidanceWeight = value;
                console.log('Guidance weight updated:', value);
            });
        }
        
        // Beats per loop control
        if (beatsPerLoop) {
            beatsPerLoop.addEventListener('change', (e) => {
                const value = parseInt(e.target.value);
                this.magentaBeatsPerLoop = value;
                console.log('Beats per loop updated:', value);
            });
        }
        
        // Initialize default values
        this.magentaTemperature = 1.2;
        this.magentaGuidanceWeight = 1.5;
        this.magentaBeatsPerLoop = 8;
        
        // Initialize preset bank system
        this.initializePresetBanks();
    }
    
    initializePresetBanks() {
        const bankSelect = document.getElementById('preset-bank-select');
        const loadBtn = document.getElementById('load-bank');
        const saveBtn = document.getElementById('save-bank');
        
        // Preset slot buttons
        for (let slot = 1; slot <= 4; slot++) {
            const presetBtn = document.getElementById(`preset-${slot}`);
            if (presetBtn) {
                presetBtn.addEventListener('click', () => {
                    this.loadPresetSlot(slot);
                });
            }
        }
        
        if (loadBtn) {
            loadBtn.addEventListener('click', () => {
                const selectedBank = bankSelect?.value || '1';
                this.loadPresetBank(selectedBank);
            });
        }
        
        if (saveBtn) {
            saveBtn.addEventListener('click', () => {
                const selectedBank = bankSelect?.value || '1';
                this.savePresetBank(selectedBank);
            });
        }
        
        // Initialize bank storage
        this.presetBanks = this.loadPresetBanksFromStorage();
    }
    
    savePresetBank(bankId) {
        // Capture current state of all tracks
        const bankData = {
            tracks: {},
            audioParams: {
                bpm: this.bpm,
                temperature: this.magentaTemperature,
                guidance: this.magentaGuidanceWeight,
                beatsPerLoop: this.magentaBeatsPerLoop
            },
            timestamp: Date.now()
        };
        
        // Save all 8 track states
        for (let trackId = 1; trackId <= 8; trackId++) {
            const track = this.tracks[trackId];
            if (track) {
                bankData.tracks[trackId] = {
                    name: track.name,
                    prompt: track.prompt,
                    knobValue: track.knobValue,
                    mute: track.mute,
                    volume: track.volume
                };
            }
        }
        
        // Save to storage
        this.presetBanks[`bank_${bankId}`] = bankData;
        this.savePresetBanksToStorage();
        
        console.log(`Saved preset bank ${bankId}:`, bankData);
        
        // Visual feedback
        const saveBtn = document.getElementById('save-bank');
        if (saveBtn) {
            const originalText = saveBtn.textContent;
            saveBtn.textContent = 'SAVED!';
            saveBtn.style.color = '#00ff00';
            setTimeout(() => {
                saveBtn.textContent = originalText;
                saveBtn.style.color = '';
            }, 1000);
        }
    }
    
    loadPresetBank(bankId) {
        const bankData = this.presetBanks[`bank_${bankId}`];
        if (!bankData) {
            console.log(`No data found for bank ${bankId}`);
            return;
        }
        
        console.log(`Loading preset bank ${bankId}:`, bankData);
        
        // Restore all track states
        for (let trackId = 1; trackId <= 8; trackId++) {
            const trackData = bankData.tracks[trackId];
            if (trackData && this.tracks[trackId]) {
                const track = this.tracks[trackId];
                track.name = trackData.name;
                track.prompt = trackData.prompt;
                track.knobValue = trackData.knobValue;
                track.mute = trackData.mute;
                track.volume = trackData.volume;
                
                // Update UI elements
                this.updateTrackUI(trackId);
            }
        }
        
        // Restore audio parameters
        if (bankData.audioParams) {
            this.setBPM(bankData.audioParams.bpm || 120);
            this.magentaTemperature = bankData.audioParams.temperature || 1.2;
            this.magentaGuidanceWeight = bankData.audioParams.guidance || 1.5;
            this.magentaBeatsPerLoop = bankData.audioParams.beatsPerLoop || 8;
            
            // Update UI controls
            this.updateAudioParamUI();
        }
        
        // Visual feedback
        const loadBtn = document.getElementById('load-bank');
        if (loadBtn) {
            const originalText = loadBtn.textContent;
            loadBtn.textContent = 'LOADED!';
            loadBtn.style.color = '#00ff00';
            setTimeout(() => {
                loadBtn.textContent = originalText;
                loadBtn.style.color = '';
            }, 1000);
        }
    }
    
    loadPresetSlot(slot) {
        // For now, slots are just shortcuts to banks
        // This could be expanded to have multiple presets per bank
        const bankId = slot.toString();
        this.loadPresetBank(bankId);
        
        // Update preset button visual state
        document.querySelectorAll('.preset-btn').forEach(btn => btn.classList.remove('active'));
        const slotBtn = document.getElementById(`preset-${slot}`);
        if (slotBtn) {
            slotBtn.classList.add('active');
            setTimeout(() => slotBtn.classList.remove('active'), 2000);
        }
    }
    
    updateTrackUI(trackId) {
        const track = this.tracks[trackId];
        
        // Update track label
        const label = document.querySelector(`[data-track="${trackId}"] .track-label`);
        if (label) label.textContent = track.name;
        
        // Update knob position (visual representation would need CSS transform)
        // Update mute state
        const icon = document.getElementById(`track${trackId}-icon`);
        if (icon) {
            icon.style.opacity = track.mute ? '0.3' : '1.0';
        }
    }
    
    updateAudioParamUI() {
        // Update BPM display
        const tempoInput = document.getElementById('tempo-value');
        if (tempoInput) tempoInput.value = this.bpm;
        
        // Update sliders
        const tempSlider = document.getElementById('temperature-slider');
        const tempValue = document.getElementById('temperature-value');
        if (tempSlider && tempValue) {
            tempSlider.value = this.magentaTemperature;
            tempValue.textContent = this.magentaTemperature.toFixed(1);
        }
        
        const guidanceSlider = document.getElementById('guidance-slider');
        const guidanceValue = document.getElementById('guidance-value');
        if (guidanceSlider && guidanceValue) {
            guidanceSlider.value = this.magentaGuidanceWeight;
            guidanceValue.textContent = this.magentaGuidanceWeight.toFixed(1);
        }
        
        const loopSelect = document.getElementById('beats-per-loop');
        if (loopSelect) {
            loopSelect.value = this.magentaBeatsPerLoop;
        }
    }
    
    savePresetBanksToStorage() {
        try {
            localStorage.setItem('fredgenta_preset_banks', JSON.stringify(this.presetBanks));
        } catch (error) {
            console.error('Failed to save preset banks:', error);
        }
    }
    
    loadPresetBanksFromStorage() {
        try {
            const stored = localStorage.getItem('fredgenta_preset_banks');
            return stored ? JSON.parse(stored) : {};
        } catch (error) {
            console.error('Failed to load preset banks:', error);
            return {};
        }
    }

    initializeStyleControls() {
        const stylePrompt = document.getElementById('style-prompt');
        const styleBank = document.getElementById('style-bank');
        
        if (stylePrompt) {
            stylePrompt.addEventListener('input', (e) => {
                this.updateTrackPrompt(this.selectedTrack, e.target.value);
            });
        }
        
        if (styleBank) {
            styleBank.addEventListener('change', (e) => {
                // TODO: Load different prompt banks
                console.log('Style bank changed:', e.target.value);
            });
        }
        
        // Initialize tempo controls
        this.initializeTempoControls();
        
        // Initialize modal controls
        this.initializeModalControls();
        
        // Initialize dynamic prompt controls
        this.initializeDynamicPromptControls();
        
        // Initialize icon mute controls
        this.initializeIconControls();
    }
    
    initializeTempoControls() {
        const tempoInput = document.getElementById('tempo-value');
        const tapTempoBtn = document.getElementById('tap-tempo');
        
        if (tempoInput) {
            // Direct BPM input
            tempoInput.addEventListener('change', (e) => {
                const newBPM = Math.max(60, Math.min(200, parseInt(e.target.value) || 120));
                this.setBPM(newBPM);
                e.target.value = newBPM;
            });
            
            // Enter key support
            tempoInput.addEventListener('keypress', (e) => {
                if (e.key === 'Enter') {
                    e.target.blur();
                }
            });
        }
        
        if (tapTempoBtn) {
            // Tap tempo functionality
            tapTempoBtn.addEventListener('click', () => {
                this.handleTapTempo();
            });
            
            // Visual feedback for tap
            tapTempoBtn.addEventListener('mousedown', () => {
                tapTempoBtn.classList.add('tapping');
            });
            
            tapTempoBtn.addEventListener('mouseup', () => {
                setTimeout(() => {
                    tapTempoBtn.classList.remove('tapping');
                }, 100);
            });
        }
    }
    
    setBPM(newBPM) {
        this.bpm = newBPM;
        const tempoInput = document.getElementById('tempo-value');
        if (tempoInput) {
            tempoInput.value = newBPM;
        }
        console.log('BPM set to:', newBPM);
        
        // TODO: Update Magenta generation tempo for all tracks
        this.updateTempoForAllTracks(newBPM);
    }
    
    handleTapTempo() {
        const currentTime = Date.now();
        
        // Reset if more than 3 seconds since last tap
        if (currentTime - this.lastTapTime > 3000) {
            this.tapTimes = [];
        }
        
        this.tapTimes.push(currentTime);
        this.lastTapTime = currentTime;
        
        // Need at least 2 taps to calculate BPM
        if (this.tapTimes.length >= 2) {
            // Keep only last 8 taps for more stable BPM
            if (this.tapTimes.length > 8) {
                this.tapTimes.shift();
            }
            
            // Calculate average interval between taps
            const intervals = [];
            for (let i = 1; i < this.tapTimes.length; i++) {
                intervals.push(this.tapTimes[i] - this.tapTimes[i-1]);
            }
            
            const avgInterval = intervals.reduce((sum, interval) => sum + interval, 0) / intervals.length;
            const newBPM = Math.round(60000 / avgInterval); // Convert ms to BPM
            
            // Constrain to reasonable BPM range
            if (newBPM >= 60 && newBPM <= 200) {
                this.setBPM(newBPM);
            }
        }
        
        console.log('Tap tempo - taps:', this.tapTimes.length, 'BPM:', this.bpm);
    }
    
    updateTempoForAllTracks(bpm) {
        // Update tempo for all active tracks
        for (let trackId = 1; trackId <= 8; trackId++) {
            const track = this.tracks[trackId];
            if (track && track.active) {
                // TODO: Send BPM update to Magenta service for this track
                console.log(`Updated track ${trackId} tempo to ${bpm} BPM`);
            }
        }
    }
    
    initializeModalControls() {
        // Track label double-click to open modal
        for (let trackId = 1; trackId <= 8; trackId++) {
            const trackLabel = document.querySelector(`.track-label[data-track="${trackId}"]`);
            if (trackLabel) {
                trackLabel.addEventListener('dblclick', (e) => {
                    e.stopPropagation();
                    this.openTrackPromptModal(trackId);
                });
            }
        }
        
        // Modal controls
        const modal = document.getElementById('track-prompt-modal');
        const modalClose = document.getElementById('modal-close');
        const modalCancel = document.getElementById('modal-cancel');
        const modalSave = document.getElementById('modal-save');
        
        if (modalClose) {
            modalClose.addEventListener('click', () => this.closeTrackPromptModal());
        }
        
        if (modalCancel) {
            modalCancel.addEventListener('click', () => this.closeTrackPromptModal());
        }
        
        if (modalSave) {
            modalSave.addEventListener('click', () => this.saveTrackPrompt());
        }
        
        // Click outside modal to close
        if (modal) {
            modal.addEventListener('click', (e) => {
                if (e.target === modal) {
                    this.closeTrackPromptModal();
                }
            });
        }
        
        // ESC key to close modal
        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape') {
                const modal = document.getElementById('track-prompt-modal');
                if (modal && modal.style.display !== 'none') {
                    this.closeTrackPromptModal();
                }
            }
        });
    }
    
    openTrackPromptModal(trackId) {
        const track = this.tracks[trackId];
        if (!track) return;
        
        const modal = document.getElementById('track-prompt-modal');
        const trackNumberSpan = document.getElementById('modal-track-number');
        const trackNameInput = document.getElementById('track-name-input');
        const trackPromptInput = document.getElementById('track-prompt-input');
        const trackModelSelect = document.getElementById('track-model-select');
        
        if (trackNumberSpan) trackNumberSpan.textContent = trackId;
        if (trackNameInput) trackNameInput.value = track.name;
        if (trackPromptInput) trackPromptInput.value = track.prompt;
        if (trackModelSelect) trackModelSelect.value = track.magentaModel;
        
        this.currentEditingTrack = trackId;
        
        if (modal) {
            modal.style.display = 'flex';
            // Focus on the prompt input
            setTimeout(() => {
                if (trackPromptInput) trackPromptInput.focus();
            }, 100);
        }
        
        console.log(`Opened prompt modal for track ${trackId}`);
    }
    
    closeTrackPromptModal() {
        const modal = document.getElementById('track-prompt-modal');
        if (modal) {
            modal.style.display = 'none';
        }
        this.currentEditingTrack = null;
        console.log('Closed track prompt modal');
    }
    
    saveTrackPrompt() {
        if (!this.currentEditingTrack) return;
        
        const trackId = this.currentEditingTrack;
        const track = this.tracks[trackId];
        if (!track) return;
        
        const trackNameInput = document.getElementById('track-name-input');
        const trackPromptInput = document.getElementById('track-prompt-input');
        const trackModelSelect = document.getElementById('track-model-select');
        
        // Update track data
        if (trackNameInput) {
            track.name = trackNameInput.value || `Track ${trackId}`;
        }
        
        if (trackPromptInput) {
            track.prompt = trackPromptInput.value || '';
        }
        
        if (trackModelSelect) {
            track.magentaModel = trackModelSelect.value;
        }
        
        // Update track label display
        const trackLabel = document.querySelector(`.track-label[data-track="${trackId}"]`);
        if (trackLabel) {
            // Show abbreviated name (first 6 characters)
            const displayName = track.name.length > 6 ? track.name.substring(0, 6) : track.name;
            trackLabel.textContent = displayName.toUpperCase();
        }
        
        this.closeTrackPromptModal();
        
        console.log(`Saved track ${trackId}:`, {
            name: track.name,
            prompt: track.prompt,
            model: track.magentaModel
        });
        
        // TODO: Send updated prompt to Magenta service
        this.updateMagentaTrack(trackId);
    }
    
    updateMagentaTrack(trackId) {
        const track = this.tracks[trackId];
        if (!track) return;
        
        // TODO: Connect to cloud Magenta service with track-specific settings
        console.log(`Updating Magenta generation for track ${trackId}:`, {
            prompt: track.prompt,
            model: track.magentaModel,
            temperature: track.knobValue / 100, // Use knob value as temperature
            bpm: this.bpm
        });
    }
    
    // Dynamic Prompt System
    initializeDynamicPromptControls() {
        const dynamicPrompt = document.getElementById('dynamic-prompt');
        const applyBtn = document.getElementById('apply-prompt');
        const clearBtn = document.getElementById('clear-prompt');
        
        if (applyBtn) {
            applyBtn.addEventListener('click', () => {
                this.applyCurrentPrompt();
            });
        }
        
        if (clearBtn) {
            clearBtn.addEventListener('click', () => {
                this.clearCurrentPrompt();
            });
        }
        
        if (dynamicPrompt) {
            // Auto-apply on Enter
            dynamicPrompt.addEventListener('keypress', (e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    this.applyCurrentPrompt();
                }
            });
        }
        
        // Initialize with first track selected
        this.updateDynamicPromptDisplay();
    }
    
    selectSample(sampleId) {
        this.currentSelection = { type: 'sample', id: sampleId };
        
        // Visual feedback - highlight selected pad
        document.querySelectorAll('.sample-pad').forEach(pad => {
            pad.classList.remove('selected');
        });
        
        const selectedPad = document.getElementById(`pad${sampleId}`);
        if (selectedPad) {
            selectedPad.classList.add('selected');
        }
        
        this.updateDynamicPromptDisplay();
        console.log(`Selected sample ${sampleId} for editing`);
    }
    
    selectTrack(trackId) {
        this.selectedTrack = trackId;
        this.currentSelection = { type: 'track', id: trackId };
        
        // Update visual selection
        document.querySelectorAll('.knob-unit').forEach(unit => {
            unit.classList.remove('selected');
        });
        
        const selectedUnit = document.querySelector(`.knob-unit[data-track="${trackId}"]`);
        if (selectedUnit) {
            selectedUnit.classList.add('selected');
        }
        
        // Remove sample selection
        document.querySelectorAll('.sample-pad').forEach(pad => {
            pad.classList.remove('selected');
        });
        
        this.updateDynamicPromptDisplay();
        console.log('Selected track:', trackId);
    }
    
    updateDynamicPromptDisplay() {
        const promptTarget = document.getElementById('prompt-target');
        const promptType = document.getElementById('prompt-type');
        const dynamicPrompt = document.getElementById('dynamic-prompt');
        
        if (!promptTarget || !promptType || !dynamicPrompt) return;
        
        if (this.currentSelection.type === 'track') {
            const track = this.tracks[this.currentSelection.id];
            if (track) {
                promptTarget.textContent = `TRACK ${this.currentSelection.id}`;
                promptType.textContent = 'MAGENTA PROMPT';
                dynamicPrompt.value = track.prompt || '';
            }
        } else if (this.currentSelection.type === 'sample') {
            const sample = this.samplePrompts[this.currentSelection.id];
            if (sample) {
                promptTarget.textContent = `SAMPLE ${this.currentSelection.id}`;
                promptType.textContent = 'SAMPLE PROMPT';
                dynamicPrompt.value = sample.prompt || '';
            }
        }
    }
    
    
    clearCurrentPrompt() {
        const dynamicPrompt = document.getElementById('dynamic-prompt');
        if (dynamicPrompt) {
            dynamicPrompt.value = '';
            dynamicPrompt.focus();
        }
    }
    
    updateSamplePrompt(sampleId, prompt) {
        if (this.samplePrompts[sampleId]) {
            this.samplePrompts[sampleId].prompt = prompt;
            console.log(`Updated sample ${sampleId} prompt:`, prompt);
            
            // TODO: Create new Magenta generation for this sample
            this.generateSample(sampleId);
        }
    }
    
    generateSample(sampleId) {
        const sample = this.samplePrompts[sampleId];
        if (!sample) return;
        
        console.log(`Generating new sample ${sampleId} with prompt:`, sample.prompt);
        sample.generationActive = true;
        
        // TODO: Connect to Magenta service for sample generation
        // This would create a new audio sample based on the prompt
        
        // Visual feedback
        const pad = document.getElementById(`pad${sampleId}`);
        if (pad) {
            pad.classList.add('generating');
            setTimeout(() => {
                pad.classList.remove('generating');
                sample.generationActive = false;
            }, 2000);
        }
    }
    
    // AI-powered naming system using Groq
    async generateSmartName(prompt, type = 'track') {
        try {
            if (this.useGroqNaming && window.electronAPI?.generateSmartName) {
                console.log(`Requesting Groq AI name and icon for ${type}: "${prompt}"`);
                const result = await window.electronAPI.generateSmartName(prompt, type);
                console.log(`Groq generated:`, result);
                return result;
            }
        } catch (error) {
            console.log('Groq AI naming failed, using fallback:', error.message);
        }
        
        // Fallback naming
        const fallbackName = this.generateFallbackName(prompt, type);
        const fallbackIcon = type === 'track' ? 'fa-music' : 'fa-circle'; // Simple defaults
        return { name: fallbackName, icon: fallbackIcon };
    }
    
    generateFallbackName(prompt, type = 'track') {
        const words = prompt.toLowerCase().split(/\s+/);
        let name = '';
        
        // Style-focused musical terms
        const styleTerms = {
            track: {
                // Genres/Styles
                'lofi': 'LOFI', 'lo-fi': 'LOFI', 'lowfi': 'LOFI',
                'jazz': 'JAZZ', 'jazzy': 'JAZZ',
                'trap': 'TRAP', 'trappy': 'TRAP',
                'hip hop': 'HIPHP', 'hiphop': 'HIPHP', 'hip-hop': 'HIPHP',
                'ambient': 'AMBNT', 'dreamy': 'DREAM',
                'dark': 'DARK', 'darker': 'DARK', 'gritty': 'GRIT',
                'chill': 'CHILL', 'chilled': 'CHILL', 'mellow': 'MELLW',
                'funk': 'FUNK', 'funky': 'FUNK',
                'soul': 'SOUL', 'soulful': 'SOUL',
                'retro': 'RETRO', 'vintage': 'VINTG', 'classic': 'CLASIC',
                'deep': 'DEEP', 'heavy': 'HEAVY', 'thick': 'THICK',
                'smooth': 'SMTH', 'soft': 'SOFT', 'gentle': 'GENTL',
                'hard': 'HARD', 'aggressive': 'AGGRO', 'intense': 'INTENS',
                'groove': 'GROVE', 'groovy': 'GROVE', 'rhythm': 'RHYTH'
            },
            sample: {
                // Style-focused sample names
                'trap': 'TRAP', 'trappy': 'TRAP',
                'jazz': 'JAZZ', 'jazzy': 'JAZZ', 
                'lofi': 'LOFI', 'lo-fi': 'LOFI', 'vinyl': 'VINYL',
                '808': '808', 'eight': '808',
                'crisp': 'CRISP', 'sharp': 'SHARP', 'tight': 'TIGHT',
                'deep': 'DEEP', 'thick': 'THICK', 'fat': 'FAT',
                'dark': 'DARK', 'gritty': 'GRIT',
                'smooth': 'SMTH', 'soft': 'SOFT',
                'hard': 'HARD', 'heavy': 'HEAVY',
                'crack': 'CRACK', 'snap': 'SNAP', 'pop': 'POP'
            }
        };
        
        const relevantTerms = styleTerms[type] || styleTerms.track;
        
        // Look for style terms first (prioritize longer phrases)
        const promptLower = prompt.toLowerCase();
        
        // Check for multi-word terms first
        for (const [term, shortName] of Object.entries(relevantTerms)) {
            if (term.includes(' ') && promptLower.includes(term)) {
                return shortName;
            }
        }
        
        // Then check individual words
        for (const word of words) {
            if (relevantTerms[word]) {
                return relevantTerms[word];
            }
        }
        
        // Fallback: create style-focused name from first descriptive word
        const descriptiveWords = words.filter(word => 
            word.length > 3 && 
            !['with', 'and', 'the', 'that', 'this', 'from', 'beat', 'drum', 'sound'].includes(word)
        );
        
        if (descriptiveWords[0]) {
            name = descriptiveWords[0].substring(0, type === 'track' ? 5 : 4).toUpperCase();
        }
        
        return name || (type === 'track' ? 'STYLE' : 'VIBE');
    }
    
    
    async applyCurrentPrompt() {
        const dynamicPrompt = document.getElementById('dynamic-prompt');
        const applyBtn = document.getElementById('apply-prompt');
        
        if (!dynamicPrompt) return;
        
        const newPrompt = dynamicPrompt.value.trim();
        if (!newPrompt) return;
        
        // Show generating state
        if (applyBtn) {
            applyBtn.textContent = 'AI NAMING...';
            applyBtn.disabled = true;
        }
        
        // Add generating effect to selected knob/pad
        let selectedElement = null;
        if (this.currentSelection.type === 'track') {
            selectedElement = document.querySelector(`.knob-unit[data-track="${this.currentSelection.id}"]`);
        } else if (this.currentSelection.type === 'sample') {
            selectedElement = document.getElementById(`pad${this.currentSelection.id}`);
        }
        
        if (selectedElement) {
            selectedElement.classList.add('generating');
        }
        
        try {
            // Generate smart name and icon using AI
            const result = await this.generateSmartName(newPrompt, this.currentSelection.type);
            const smartName = result.name || result; // Handle both object and string responses
            const smartIcon = result.icon;
        
            if (this.currentSelection.type === 'track') {
                this.updateTrackPrompt(this.currentSelection.id, newPrompt);
                this.updateTrackName(this.currentSelection.id, smartName);
                if (smartIcon) this.updateTrackIcon(this.currentSelection.id, smartIcon);
                this.updateMagentaTrack(this.currentSelection.id);
            } else if (this.currentSelection.type === 'sample') {
                this.updateSamplePrompt(this.currentSelection.id, newPrompt);
                this.updateSampleName(this.currentSelection.id, smartName);
                if (smartIcon) this.updateSampleIcon(this.currentSelection.id, smartIcon);
            }
            
            console.log(`Applied prompt to ${this.currentSelection.type} ${this.currentSelection.id}:`, newPrompt);
            console.log(`Generated smart name: ${smartName}`, smartIcon ? `with icon: ${smartIcon}` : '');
            
            // Remove generating state
            if (selectedElement) {
                selectedElement.classList.remove('generating');
            }
            
            // Success feedback
            if (applyBtn) {
                applyBtn.textContent = 'APPLIED!';
                applyBtn.style.background = 'linear-gradient(145deg, #00cc00, #009900)';
                applyBtn.disabled = false;
            }
            
        } catch (error) {
            console.error('Error applying prompt:', error);
            
            // Remove generating state on error too
            if (selectedElement) {
                selectedElement.classList.remove('generating');
            }
            
            // Error feedback
            if (applyBtn) {
                applyBtn.textContent = 'ERROR';
                applyBtn.style.background = 'linear-gradient(145deg, #cc0000, #990000)';
                applyBtn.disabled = false;
            }
        } finally {
            // Reset button after delay
            if (applyBtn) {
                setTimeout(() => {
                    applyBtn.textContent = 'APPLY';
                    applyBtn.style.background = '';
                    applyBtn.disabled = false;
                }, 2000);
            }
        }
    }
    
    updateTrackName(trackId, name) {
        if (this.tracks[trackId]) {
            this.tracks[trackId].name = name;
            
            // Update visual label
            const trackLabel = document.querySelector(`.track-label[data-track="${trackId}"]`);
            if (trackLabel) {
                trackLabel.textContent = name;
            }
        }
    }
    
    updateSampleName(sampleId, name) {
        const pad = document.getElementById(`pad${sampleId}`);
        if (pad) {
            const padLabel = pad.querySelector('.pad-label');
            if (padLabel) {
                padLabel.textContent = name;
            }
        }
    }
    
    updateTrackIcon(trackId, iconClass) {
        const trackIcon = document.getElementById(`track${trackId}-icon`);
        if (trackIcon) {
            // Remove all existing fa- classes and add new one
            trackIcon.className = `fas ${iconClass} track-icon`;
            
            // Maintain muted state if it was muted
            if (this.tracks[trackId] && this.tracks[trackId].mute) {
                trackIcon.classList.add('muted');
            }
        }
    }
    
    updateSampleIcon(sampleId, iconClass) {
        const pad = document.getElementById(`pad${sampleId}`);
        if (pad) {
            const padIcon = pad.querySelector('.pad-icon');
            if (padIcon) {
                padIcon.className = `fas ${iconClass} pad-icon`;
            }
        }
    }
    
    // Initialize icon click handlers for mute functionality
    initializeIconControls() {
        for (let trackId = 1; trackId <= 8; trackId++) {
            const trackIcon = document.getElementById(`track${trackId}-icon`);
            if (trackIcon) {
                trackIcon.addEventListener('click', (e) => {
                    e.stopPropagation();
                    this.toggleTrackMute(trackId);
                });
            }
        }
    }
    
    toggleTrackMute(trackId) {
        if (!this.tracks[trackId]) return;
        
        this.tracks[trackId].mute = !this.tracks[trackId].mute;
        
        const trackIcon = document.getElementById(`track${trackId}-icon`);
        if (trackIcon) {
            if (this.tracks[trackId].mute) {
                trackIcon.classList.add('muted');
            } else {
                trackIcon.classList.remove('muted');
            }
        }
        
        console.log(`Track ${trackId} mute:`, this.tracks[trackId].mute);
    }
}

// Initialize the APC system when the page loads
let fredgentaAPC;

document.addEventListener('DOMContentLoaded', () => {
    fredgentaAPC = new FredgentaAPC();
    console.log('Fredgenta APC System initialized');
});