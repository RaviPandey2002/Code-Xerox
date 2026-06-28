window.onload = function () {
    let socket;
    const documentId = new URL(window.location.href).pathname.split('/')[1] || '';
    let name = '';
    let user = '';
    let videoId = '';

    // On the landing page (no room UUID in URL), bail — nothing to wire up yet.
    if (!documentId || documentId.length < 8) return;

    const handle   = document.getElementById('handle');
    const register = document.getElementById('register');

    // Deferred CodeMirror — initialise only once the editor pane is visible
    let Codeeditor = null;
    function initCodeMirror() {
        if (Codeeditor) return;
        Codeeditor = CodeMirror.fromTextArea(document.getElementById('textarea'), {
            styleActiveLine: true,
            lineNumbers: true,
            matchBrackets: true,
            theme: 'cobalt',
            mode: 'text/x-csrc',
        });
        // Make the generated .CodeMirror div fill its parent wrapper
        Codeeditor.getWrapperElement().style.cssText =
            'position:absolute;inset:0;height:100%;width:100%;';
        let startingValue = '';
        for (let i = 0; i < 14; i++) startingValue += '\n';
        Codeeditor.setValue(startingValue);
        Codeeditor.on('change', () => {
            clearTimeout(timeout);
            keypressed = true;
            timeout = setTimeout(applyLocalChanges, 1000);
        });
        // Two-frame refresh: first frame lets the browser paint the flex layout,
        // second frame lets CodeMirror measure the now-visible container correctly.
        requestAnimationFrame(() => requestAnimationFrame(() => Codeeditor.refresh()));
    }

    let syncValue  = [];
    let keypressed = false;
    let timeout    = setTimeout(null, 0);
    const SESSION_KEY = 'cx_handle_' + documentId;

    /* ── Peer pill in top bar ── */
    function addEditor(writer) {
        const ul = document.getElementById('editors');
        if (!ul) return;
        const li = document.createElement('li');
        li.appendChild(document.createTextNode(writer.name));
        li.className = 'list-group-item';
        li.id = writer.id;
        ul.appendChild(li);
    }

    /* ── Remove peer pill + video ── */
    function removeElement(id) {
        if (videoId) {
            const v = document.getElementById(videoId);
            if (v && v.parentNode) v.parentNode.removeChild(v);
        }
        const el = document.getElementById(id);
        if (el && el.parentNode) el.parentNode.removeChild(el);
    }

    /* ── Send diff to server ── */
    function applyLocalChanges() {
        if (!Codeeditor || !keypressed) return;
        const currentData = Codeeditor.getValue();
        const input  = Array.from(syncValue);
        const output = Array.from(currentData);
        const changes = getChanges(input, output);
        applyChanges(input, changes);
        if (output.join('') === input.join('')) {
            socket.emit('content_change', { documentId, changes });
            syncValue = input;
        }
        keypressed = false;
    }

    /* ── Socket event bindings ── */
    function setSocketEvents() {
        socket.on('content_change', (incomingChanges) => {
            const input = Array.from(syncValue);
            applyChanges(input, incomingChanges);
            syncValue = input;
            applyLocalChanges();
            if (Codeeditor) Codeeditor.setValue(syncValue.join(''));
        });
        socket.on('register', (data) => { addEditor(data); videoId = data.id; });
        socket.on('user_left', (data) => { removeElement(data.id); });
        socket.on('members', (members) => {
            members.forEach(m => addEditor(m));
            socket.off('members');
        });
    }

    /* ── Register / enter the room ── */
    function registerUserListener() {
        if (!handle.value.trim()) {
            handle.focus();
            handle.style.borderColor = '#ffb4ab';
            setTimeout(() => handle.style.borderColor = '', 1500);
            return;
        }

        // Hide lobby → show editor
        const lobbyPage = document.getElementById('lobbyPage');
        if (lobbyPage) lobbyPage.style.display = 'none';
        const editorBlock = document.getElementById('editor-block');
        editorBlock.style.display = 'flex';

        // Init CodeMirror now that pane is visible
        initCodeMirror();

        // Update room label in editor topbar
        const roomEl    = document.getElementById('editorRoomName');
        const projectEl = document.getElementById('expProjectName');
        if (roomEl)    roomEl.textContent    = documentId;
        if (projectEl) projectEl.textContent = documentId;

        syncValue = [];
        name = handle.value.trim();
        user = name;
        sessionStorage.setItem(SESSION_KEY, name);

        socket.emit('register', { handle: name, documentId });
        setSocketEvents();

        // If PeerJS already opened before the user registered, send join-room now
        if (pendingPeerId) {
            socket.emit('join-room', documentId, pendingPeerId, name);
            pendingPeerId = null;
        }

        // Chat message handler — query after editor is shown
        const messages = document.querySelector('.messages');
        socket.on('createMessage', (message, userName) => {
            const isSelf = userName === user;
            const div = document.createElement('div');
            div.className = 'message' + (isSelf ? ' self' : '');
            div.innerHTML = `
                <b>
                  <span class="material-symbols-outlined" style="font-size:14px;vertical-align:middle">account_circle</span>
                  <span>${isSelf ? 'me' : userName}</span>
                </b>
                <span>${message}</span>`;
            messages.appendChild(div);
            const win = document.querySelector('.main__chat_window');
            if (win) win.scrollTop = win.scrollHeight;
        });
    }

    /* ── Diff helpers ── */
    function getChanges(input, output) {
        return diffToChanges(diff(input, output), output);
    }
    function applyChanges(input, changes) {
        changes.forEach(change => {
            if (change.type === 'insert')      input.splice(change.index, 0, ...change.values);
            else if (change.type === 'delete') input.splice(change.index, change.howMany);
        });
    }

    /* ══════════════════════════════════
       BOOT
    ══════════════════════════════════ */
    register.addEventListener('click', registerUserListener);

    socket = io('/');

    // Session persistence — auto re-enter room on refresh
    const savedHandle = sessionStorage.getItem(SESSION_KEY);
    if (savedHandle) {
        handle.value = savedHandle;
        registerUserListener();
    }

    /* ── PeerJS video ── */
    const videoGrid = document.getElementById('video-grid');
    const myVideo   = document.createElement('video');
    myVideo.muted   = true;

    // Use the same host+port the page was served from — works on both
    // localhost:3000 and any production domain without hardcoding port 443.
    var peer = new Peer(undefined, {
        path: '/peerjs',
        host: window.location.hostname,
        port: window.location.port || (window.location.protocol === 'https:' ? 443 : 80),
        secure: window.location.protocol === 'https:',
    });

    let myVideoStream;

    navigator.mediaDevices.getUserMedia({ audio: true, video: true })
        .then((stream) => {
            myVideoStream = stream;
            addVideoStream(myVideo, stream);

            peer.on('call', (call) => {
                call.answer(stream);
                const video = document.createElement('video');
                call.on('stream', (userVideoStream) => addVideoStream(video, userVideoStream));
            });

            socket.on('user-connected', (userId) => connectToNewUser(userId, stream));
        })
        .catch(() => {
            // Camera/mic denied — video controls will silently no-op
            console.warn('Camera/mic access denied.');
        });

    const connectToNewUser = (userId, stream) => {
        const call  = peer.call(userId, stream);
        const video = document.createElement('video');
        video.id = userId;
        call.on('stream', (userVideoStream) => addVideoStream(video, userVideoStream));
    };

    // Emit join-room only after the user has registered (name is set).
    // If register hasn't happened yet, store the peer id and emit on register.
    let pendingPeerId = null;
    peer.on('open', (id) => {
        if (name) {
            socket.emit('join-room', documentId, id, name);
        } else {
            // Register hasn't fired yet — defer until registerUserListener runs
            pendingPeerId = id;
        }
    });

    const addVideoStream = (video, stream) => {
        video.srcObject = stream;
        video.style.cssText = 'width:100%;height:100%;object-fit:cover;border-radius:8px;';
        video.addEventListener('loadedmetadata', () => {
            video.play();
            const wrap = document.createElement('div');
            wrap.className = 'relative aspect-video bg-surface-container-highest rounded-lg overflow-hidden border border-outline-variant/30';
            wrap.appendChild(video);
            videoGrid.appendChild(wrap);
        });
    };

    /* ── Chat send ── */
    const textInput = document.querySelector('#chat_message');
    const sendBtn   = document.getElementById('send');

    function sendMessage() {
        if (!textInput.value.trim()) return;
        socket.emit('message', { message: textInput.value, id: documentId, name });
        textInput.value = '';
    }

    sendBtn.addEventListener('click', sendMessage);
    textInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') sendMessage(); });

    /* ── Invite button (topbar) ── */
    document.getElementById('inviteButton').addEventListener('click', () => {
        prompt('Copy this link and send it to people you want to meet with', window.location.href);
    });

    /* ── Media controls ── */
    const muteBtn  = document.getElementById('muteButton');
    const stopVid  = document.getElementById('stopVideo');

    muteBtn.addEventListener('click', () => {
        if (!myVideoStream) return;
        const track   = myVideoStream.getAudioTracks()[0];
        track.enabled = !track.enabled;
        muteBtn.innerHTML = track.enabled
            ? '<span class="material-symbols-outlined text-[18px]">mic</span>'
            : '<span class="material-symbols-outlined text-[18px]">mic_off</span>';
        muteBtn.classList.toggle('background__red', !track.enabled);
    });

    stopVid.addEventListener('click', () => {
        if (!myVideoStream) return;
        const track   = myVideoStream.getVideoTracks()[0];
        track.enabled = !track.enabled;
        stopVid.innerHTML = track.enabled
            ? '<span class="material-symbols-outlined text-[18px]">videocam</span>'
            : '<span class="material-symbols-outlined text-[18px]">videocam_off</span>';
        stopVid.classList.toggle('background__red', !track.enabled);
    });

    /* ── Mobile chat panel toggle ── */
    const chatToggle = document.getElementById('chatToggle');
    const chatPanel  = document.getElementById('chatPanel');
    if (chatToggle && chatPanel) {
        chatToggle.addEventListener('click', () => {
            chatPanel.classList.toggle('chat--open');
            const open = chatPanel.classList.contains('chat--open');
            chatToggle.innerHTML = open
                ? '<span class="material-symbols-outlined">close</span>'
                : '<span class="material-symbols-outlined">chat</span>';
        });
    }
};
