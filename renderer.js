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
        this.currentSelection = { type: 'track', id: 1 }; // track or sample
        this.samplePrompts = {};
        
        // AI naming service (Groq via Electron IPC)
        this.useGroqNaming = true;
        
        // Cloud service configuration
        this.cloudServiceUrl = 'http://35.238.253.45:8000';
        this.currentSession = null;
        this.websocket = null;
        
        // Initialize tracks and samples
        this.initializeTracks();
        this.initializeSamples();
        
        // Initialize UI and audio
        this.initializeUI();
        this.enumerateAudioDevices();
        
        // Initialize cloud connection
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
        
        // Debug: Check if we're getting any audio data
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
                    bufferSize: inputBuffer.length,
                    sampleRate: inputBuffer.sampleRate
                });
            }
        }
        
        // For now, just pass through the input with reduced volume
        const outputDataL = outputBuffer.getChannelData(0);
        const outputDataR = outputBuffer.getChannelData(1);
        
        // Send audio to cloud service for AI processing
        if (this.websocket && this.websocket.readyState === WebSocket.OPEN) {
            // Interleave stereo data for sending
            const interleavedData = new Float32Array(inputBuffer.length * 2);
            for (let i = 0; i < inputBuffer.length; i++) {
                interleavedData[i * 2] = inputDataL[i];
                interleavedData[i * 2 + 1] = inputDataR[i];
            }
            
            // Send to cloud periodically (every 10th buffer to avoid overwhelming)
            if (Math.random() < 0.1) {
                this.sendAudioToCloud(interleavedData);
            }
        }
        
        // For now, pass through input with reduced volume to prevent feedback
        const feedback = 0.05; // Very low to prevent feedback
        for (let i = 0; i < inputBuffer.length; i++) {
            outputDataL[i] = inputDataL[i] * feedback;
            outputDataR[i] = inputDataR[i] * feedback;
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

    updateWaveform() {
        if (!this.inputAnalyser) return;

        const canvas = document.getElementById('waveform-canvas');
        if (!canvas) return;
        
        const ctx = canvas.getContext('2d');
        const bufferLength = this.inputAnalyser.frequencyBinCount;
        const dataArray = new Uint8Array(bufferLength);
        
        this.inputAnalyser.getByteFrequencyData(dataArray);
        
        // Clear canvas
        ctx.fillStyle = '#000';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        
        // Draw waveform
        ctx.lineWidth = 1;
        ctx.strokeStyle = '#00ff41';
        ctx.beginPath();
        
        const sliceWidth = canvas.width / bufferLength;
        let x = 0;
        
        for (let i = 0; i < bufferLength; i++) {
            const v = dataArray[i] / 255.0;
            const y = v * canvas.height;
            
            if (i === 0) {
                ctx.moveTo(x, canvas.height - y);
            } else {
                ctx.lineTo(x, canvas.height - y);
            }
            
            x += sliceWidth;
        }
        
        ctx.stroke();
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
                break;
            case 'generated_audio':
                this.handleGeneratedAudio(message);
                break;
            case 'generated_sample':
                this.handleGeneratedSample(message);
                break;
            case 'error':
                console.error('Server error:', message.message);
                break;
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
    
    sendAudioToCloud(audioData) {
        if (!this.websocket || this.websocket.readyState !== WebSocket.OPEN) {
            return;
        }
        
        // Convert Float32Array to base64
        const bytes = new Uint8Array(audioData.buffer);
        const base64 = btoa(String.fromCharCode.apply(null, bytes));
        
        const message = {
            type: 'audio_chunk',
            data: base64,
            sampleRate: this.sampleRate,
            channels: 2,
            timestamp: Date.now()
        };
        
        this.websocket.send(JSON.stringify(message));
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
                // TODO: Open settings dialog
                console.log('Settings clicked');
            });
        }
        
        if (cloudBtn) {
            cloudBtn.addEventListener('click', () => {
                // TODO: Open cloud connection dialog
                console.log('Cloud clicked');
            });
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