document.addEventListener('DOMContentLoaded', () => {
    const socket = io();

    // --- DOM Elements ---
    const screens = {
        username: document.getElementById('username-screen'),
        connect: document.getElementById('connect-screen'),
        chat: document.getElementById('chat-screen'),
    };
    const usernameInput = document.getElementById('username-input');
    const setUsernameBtn = document.getElementById('set-username-btn');
    const guestBtn = document.getElementById('guest-btn');
    const usernameError = document.getElementById('username-error');
    const yourUsernameDisplay = document.getElementById('your-username');
    const peerUsernameInput = document.getElementById('peer-username-input');
    const connectBtn = document.getElementById('connect-btn');
    const connectError = document.getElementById('connect-error');
    const incomingCallNotice = document.getElementById('incoming-call-notice');
    const callerUsernameDisplay = document.getElementById('caller-username');
    const acceptCallBtn = document.getElementById('accept-call-btn');
    const peerUsernameChatDisplay = document.getElementById('peer-username-display');
    const messagesContainer = document.getElementById('messages-container');
    const messageInput = document.getElementById('message-input');
    const sendBtn = document.getElementById('send-btn');
    const disconnectBtn = document.getElementById('disconnect-btn');
    const typingIndicator = document.getElementById('typing-indicator');
    const emojiBtn = document.getElementById('emoji-btn');
    const emojiPicker = document.querySelector('emoji-picker');
    const fileBtn = document.getElementById('file-btn');
    const fileInput = document.getElementById('file-input');
    
    // --- App State ---
    let myUsername = '';
    let targetUsername = '';
    let peerConnection;
    let dataChannel;
    let fileToSend;
    let receivingFile = {};
    let typingTimeout;

    const configuration = { iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] };
    const FILE_CHUNK_SIZE = 64 * 1024; // 64KB

    // --- UI Functions ---
    const switchScreen = (screenName) => {
        Object.values(screens).forEach(screen => screen.classList.remove('active'));
        screens[screenName].classList.add('active');
    };

    const appendMessage = (data) => {
        const wrapper = document.createElement('div');
        wrapper.id = data.id || `msg_${Date.now()}`; // Assign ID for receipts
        const message = document.createElement('div');
        const meta = document.createElement('div');
        const timestamp = document.createElement('span');
        
        wrapper.classList.add('message-wrapper', data.sender === myUsername ? 'sent' : 'received');
        message.classList.add('message', data.sender === myUsername ? 'sent' : 'received');
        meta.classList.add('message-meta');
        timestamp.classList.add('message-timestamp');
        
        if (data.type === 'text') {
            message.textContent = data.content;
            if (data.sender === myUsername) {
                const receipt = document.createElement('span');
                receipt.classList.add('read-receipt');
                receipt.textContent = '✓'; // Default to delivered
                meta.appendChild(receipt);
            }
        } else if (data.type === 'file-meta') {
             message.innerHTML = `Incoming file: <strong>${data.name}</strong> (${(data.size / 1024).toFixed(2)} KB). <button class="file-accept" data-filename="${data.name}" data-meta='${JSON.stringify(data)}'>Accept</button>`;
        } else if (data.type === 'file-transfer') {
            const blob = new Blob(data.content, {type: data.fileType});
            const url = URL.createObjectURL(blob);
            message.classList.add('file-message');
            message.innerHTML = `<a href="${url}" download="${data.name}">Download: <strong>${data.name}</strong></a>`;
        } else if (data.type === 'system') {
            message.textContent = data.content;
            message.classList.add('system');
        }

        timestamp.textContent = new Date(data.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
        meta.prepend(timestamp);

        wrapper.appendChild(message);
        wrapper.appendChild(meta);
        messagesContainer.appendChild(wrapper);
        messagesContainer.scrollTop = messagesContainer.scrollHeight;

        if (data.sender !== myUsername && data.type !== 'system') {
            sendData({ type: 'receipt', status: 'delivered', id: data.id });
            observeMessage(wrapper, data.id);
        }
    };

    const observeMessage = (messageElement, messageId) => {
        const observer = new IntersectionObserver((entries) => {
            if (entries[0].isIntersecting) {
                sendData({ type: 'receipt', status: 'seen', id: messageId });
                observer.disconnect();
            }
        }, { threshold: 1.0 });
        observer.observe(messageElement);
    };

    const resetChat = () => {
        if (peerConnection) {
            peerConnection.close();
            peerConnection = null;
        }
        dataChannel = null;
        targetUsername = '';
        messagesContainer.innerHTML = '';
        connectError.textContent = '';
        peerUsernameInput.value = '';
        incomingCallNotice.classList.add('hidden');
        typingIndicator.classList.add('hidden');
        switchScreen('connect');
    };

    // --- WebRTC & Data Channel Logic ---
    const createPeerConnection = () => {
        peerConnection = new RTCPeerConnection(configuration);
        peerConnection.onicecandidate = e => e.candidate && socket.emit('webrtc-ice-candidate', { to: targetUsername, candidate: e.candidate });
        peerConnection.ondatannel = e => {
            dataChannel = e.channel;
            setupDataChannelEvents();
        };
    };

    const setupDataChannelEvents = () => {
        dataChannel.onopen = () => {
            console.log('Data channel open');
            peerUsernameChatDisplay.textContent = targetUsername;
            switchScreen('chat');
        };

        dataChannel.onmessage = (event) => {
            if (event.data instanceof ArrayBuffer) {
                receivingFile.chunks.push(event.data);
                if (receivingFile.chunks.length === receivingFile.chunkCount) {
                    const fileData = {
                        type: 'file-transfer',
                        content: receivingFile.chunks,
                        name: receivingFile.name,
                        fileType: receivingFile.fileType,
                        sender: targetUsername,
                        timestamp: new Date()
                    };
                    appendMessage(fileData);
                    receivingFile = {};
                }
                return;
            }
            try {
                const data = JSON.parse(event.data);
                if (data.type === 'receipt') {
                    const receiptElement = document.querySelector(`#${data.id} .read-receipt`);
                    if (receiptElement) {
                        if (data.status === 'seen') {
                            receiptElement.textContent = '✓✓';
                            receiptElement.classList.add('seen');
                        }
                    }
                } else if (data.type === 'file-accept') {
                    sendFileChunks();
                } else {
                    appendMessage(data);
                }
            } catch (error) {
                console.error('Error parsing data channel message:', error);
            }
        };

        dataChannel.onclose = () => {
            console.log('Data channel closed');
            resetChat();
        };
    };
    
    const sendData = (data) => {
        if (dataChannel && dataChannel.readyState === 'open') {
            dataChannel.send(JSON.stringify(data));
        }
    };

    const sendFileChunks = () => {
        const reader = new FileReader();
        let offset = 0;
        
        reader.onload = (e) => {
            if (!e.target.error) {
                dataChannel.send(e.target.result);
                offset += e.target.result.byteLength;
                if (offset < fileToSend.size) {
                    readSlice(offset);
                }
            }
        };
        const readSlice = o => {
            const slice = fileToSend.slice(o, o + FILE_CHUNK_SIZE);
            reader.readAsArrayBuffer(slice);
        };
        readSlice(0);
    };

    // --- Socket.IO Event Handlers ---
    socket.on('connection-request', ({ from }) => {
        targetUsername = from;
        callerUsernameDisplay.textContent = from;
        incomingCallNotice.classList.remove('hidden');
    });

    socket.on('connection-accepted', async ({ with: connectedWith }) => {
        targetUsername = connectedWith;
        createPeerConnection();
        if (peerUsernameInput.value.trim() === targetUsername) {
            dataChannel = peerConnection.createDataChannel('chat');
            setupDataChannelEvents();
            const offer = await peerConnection.createOffer();
            await peerConnection.setLocalDescription(offer);
            socket.emit('webrtc-offer', { to: targetUsername, offer });
        }
    });

    socket.on('webrtc-offer', async ({ from, offer }) => {
        targetUsername = from;
        createPeerConnection();
        await peerConnection.setRemoteDescription(new RTCSessionDescription(offer));
        const answer = await peerConnection.createAnswer();
        await peerConnection.setLocalDescription(answer);
        socket.emit('webrtc-answer', { to: targetUsername, answer });
    });

    socket.on('webrtc-answer', ({ answer }) => peerConnection.setRemoteDescription(new RTCSessionDescription(answer)));
    socket.on('webrtc-ice-candidate', ({ candidate }) => peerConnection && peerConnection.addIceCandidate(new RTCIceCandidate(candidate)));
    socket.on('partner-disconnected', () => {
        appendMessage({type: 'system', content: 'Your partner has disconnected.', timestamp: new Date()});
        setTimeout(resetChat, 3000);
    });
    socket.on('partner-typing-status', (isTyping) => typingIndicator.classList.toggle('hidden', !isTyping));

    // --- DOM Event Listeners ---
    const registerUser = (username) => {
        socket.emit('register-user', username, ({ success, message }) => {
            if (success) {
                myUsername = username;
                yourUsernameDisplay.textContent = myUsername;
                usernameError.textContent = '';
                switchScreen('connect');
            } else {
                usernameError.textContent = message;
            }
        });
    };

    setUsernameBtn.addEventListener('click', () => registerUser(usernameInput.value.trim()));
    guestBtn.addEventListener('click', () => registerUser(`Guest_${Math.floor(1000 + Math.random() * 9000)}`));
    usernameInput.addEventListener('keypress', (e) => e.key === 'Enter' && setUsernameBtn.click());

    connectBtn.addEventListener('click', () => {
        const peerUsername = peerUsernameInput.value.trim();
        if (!peerUsername || peerUsername === myUsername) {
            connectError.textContent = 'Please enter a valid username.';
            return;
        }
        connectError.textContent = '';
        socket.emit('initiate-connection', peerUsername, ({ success, message }) => {
            if (success) connectError.textContent = `Calling ${peerUsername}...`;
            else connectError.textContent = message;
        });
    });

    acceptCallBtn.addEventListener('click', () => socket.emit('accept-connection', targetUsername));
    
    sendBtn.addEventListener('click', () => {
        const content = messageInput.value.trim();
        if (content) {
            const messageData = {
                id: `msg_${myUsername}_${Date.now()}`,
                type: 'text',
                content,
                sender: myUsername,
                timestamp: new Date()
            };
            sendData(messageData);
            appendMessage(messageData);
            messageInput.value = '';
        }
    });

    messageInput.addEventListener('keypress', (e) => e.key === 'Enter' && sendBtn.click());
    
    messageInput.addEventListener('input', () => {
        clearTimeout(typingTimeout);
        socket.emit('typing-status', true);
        typingTimeout = setTimeout(() => socket.emit('typing-status', false), 2000);
    });

    disconnectBtn.addEventListener('click', () => {
        socket.emit('disconnect-chat');
        resetChat();
    });

    emojiBtn.addEventListener('click', () => emojiPicker.classList.toggle('hidden'));
    emojiPicker.addEventListener('emoji-click', e => {
        messageInput.value += e.detail.unicode;
        emojiPicker.classList.add('hidden');
    });

    fileBtn.addEventListener('click', () => fileInput.click());
    fileInput.addEventListener('change', (e) => {
        fileToSend = e.target.files[0];
        if (fileToSend) {
            const fileMetaData = {
                type: 'file-meta',
                id: `file_${myUsername}_${Date.now()}`,
                name: fileToSend.name,
                size: fileToSend.size,
                fileType: fileToSend.type,
                chunkCount: Math.ceil(fileToSend.size / FILE_CHUNK_SIZE),
                sender: myUsername,
                timestamp: new Date()
            };
            sendData(fileMetaData);
            appendMessage({ ...fileMetaData, type: 'system', content: `Waiting for ${targetUsername} to accept ${fileMetaData.name}...` });
            fileInput.value = ''; // Reset input
        }
    });

    messagesContainer.addEventListener('click', (e) => {
        if (e.target.classList.contains('file-accept')) {
            const meta = JSON.parse(e.target.dataset.meta);
            receivingFile = { ...meta, chunks: [] };
            sendData({ type: 'file-accept', name: meta.name });
            e.target.parentElement.innerHTML = `Accepted file: <strong>${meta.name}</strong>. Receiving...`;
        }
    });
});