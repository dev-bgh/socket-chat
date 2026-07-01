const joinScreen = document.getElementById('join-screen');
const chatScreen = document.getElementById('chat-screen');
const joinForm = document.getElementById('join-form');
const usernameInput = document.getElementById('username-input');
const roomInput = document.getElementById('room-input');
const leaveBtn = document.getElementById('leave-btn');
const roomTitle = document.getElementById('room-title');
const connectionStatus = document.getElementById('connection-status');
const userCount = document.getElementById('user-count');
const userList = document.getElementById('user-list');
const messagesEl = document.getElementById('messages');
const typingIndicator = document.getElementById('typing-indicator');
const messageForm = document.getElementById('message-form');
const messageInput = document.getElementById('message-input');

let socket = null;
let currentUsername = '';
let currentRoom = '';
let typingTimeout = null;
const typingUsers = new Set();

function formatTime(timestamp) {
  return new Date(timestamp).toLocaleTimeString('ko-KR', {
    hour: '2-digit',
    minute: '2-digit',
  });
}

function appendMessage({ username, text, timestamp, type = 'message', self = false }) {
  const item = document.createElement('div');
  item.className = `message ${type}${self ? ' self' : ''}`;

  if (type === 'system') {
    item.textContent = text;
  } else {
    item.innerHTML = `
      <div class="message-meta">
        <strong>${escapeHtml(username)}</strong>
        <span>${formatTime(timestamp)}</span>
      </div>
      <div class="message-text">${escapeHtml(text)}</div>
    `;
  }

  messagesEl.appendChild(item);
  messagesEl.scrollTop = messagesEl.scrollHeight;
}

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function renderUsers(users) {
  userList.innerHTML = '';
  users.forEach((user) => {
    const li = document.createElement('li');
    li.textContent = user.username;
    userList.appendChild(li);
  });
  userCount.textContent = String(users.length);
}

function updateTypingIndicator() {
  if (typingUsers.size === 0) {
    typingIndicator.classList.add('hidden');
    typingIndicator.textContent = '';
    return;
  }

  const names = [...typingUsers];
  let text = '';

  if (names.length === 1) {
    text = `${names[0]}님이 입력 중...`;
  } else if (names.length === 2) {
    text = `${names[0]}님, ${names[1]}님이 입력 중...`;
  } else {
    text = `${names.length}명이 입력 중...`;
  }

  typingIndicator.textContent = text;
  typingIndicator.classList.remove('hidden');
}

function setConnected(connected) {
  connectionStatus.textContent = connected ? '연결됨' : '연결 끊김';
  connectionStatus.classList.toggle('connected', connected);
  if (connected) {
    connectionStatus.removeAttribute('title');
  }
  messageInput.disabled = !connected;
  messageForm.querySelector('button').disabled = !connected;
}

function showChatScreen() {
  joinScreen.classList.add('hidden');
  chatScreen.classList.remove('hidden');
  document.body.style.overflow = 'hidden';
  messageInput.focus();
}

function showJoinScreen() {
  chatScreen.classList.add('hidden');
  joinScreen.classList.remove('hidden');
  document.body.style.overflow = '';
  messagesEl.innerHTML = '';
  typingUsers.clear();
  updateTypingIndicator();
}

function getSocketServerUrl() {
  const port = window.location.port;
  if (port === '3000' || port === '') {
    return undefined;
  }
  return `${window.location.protocol}//${window.location.hostname}:3000`;
}

function connectSocket() {
  if (typeof io === 'undefined') {
    alert(
      'Socket.io 클라이언트를 불러오지 못했습니다.\n' +
        '서버 PC 주소(예: http://192.168.0.10:3000)로 접속해 주세요.'
    );
    showJoinScreen();
    return;
  }

  if (socket) {
    socket.disconnect();
  }

  socket = io(getSocketServerUrl(), { path: '/socket.io' });

  socket.on('connect', () => {
    setConnected(true);
    socket.emit('room:join', {
      roomId: currentRoom,
      name: currentUsername,
    });
  });

  socket.on('disconnect', () => {
    setConnected(false);
  });

  socket.on('connect_error', () => {
    setConnected(false);
    connectionStatus.textContent = '연결 실패';
    connectionStatus.title = 'npm run dev 실행 후 http://localhost:3000 으로 접속해 주세요.';
    appendMessage({
      type: 'system',
      text: '서버에 연결하지 못했습니다. 터미널에서 npm run dev 가 실행 중인지 확인하세요.',
      timestamp: Date.now(),
    });
  });

  socket.on('room:joined', ({ roomId, users }) => {
    roomTitle.textContent = `# ${roomId}`;
    renderUsers(users);
    appendMessage({
      type: 'system',
      text: `${roomId} 방에 입장했습니다.`,
      timestamp: Date.now(),
    });
  });

  socket.on('room:users', renderUsers);

  socket.on('chat:system', ({ message, timestamp }) => {
    appendMessage({ type: 'system', text: message, timestamp });
  });

  socket.on('chat:error', ({ message, timestamp }) => {
    appendMessage({ type: 'system', text: message, timestamp: timestamp || Date.now() });
  });

  socket.on('chat:message', (payload) => {
    appendMessage({
      ...payload,
      self: payload.username === currentUsername,
    });
  });

  socket.on('chat:typing', ({ username, isTyping }) => {
    if (username === currentUsername) return;

    if (isTyping) {
      typingUsers.add(username);
    } else {
      typingUsers.delete(username);
    }

    updateTypingIndicator();
  });
}

joinForm.addEventListener('submit', (event) => {
  event.preventDefault();

  currentUsername = usernameInput.value.trim() || '익명';
  currentRoom = roomInput.value.trim() || 'general';

  showChatScreen();
  connectSocket();
});

leaveBtn.addEventListener('click', () => {
  if (socket) {
    socket.disconnect();
    socket = null;
  }

  showJoinScreen();
});

messageForm.addEventListener('submit', (event) => {
  event.preventDefault();

  const text = messageInput.value.trim();
  if (!text || !socket) return;

  socket.emit('chat:message', { text });
  messageInput.value = '';
  socket.emit('chat:typing', { isTyping: false });
});

messageInput.addEventListener('input', () => {
  if (!socket) return;

  socket.emit('chat:typing', { isTyping: true });

  clearTimeout(typingTimeout);
  typingTimeout = setTimeout(() => {
    socket.emit('chat:typing', { isTyping: false });
  }, 1200);
});

const accessHint = document.getElementById('access-hint');

fetch('/api/network')
  .then((res) => res.json())
  .then(({ port, addresses }) => {
    if (!accessHint) return;

    if (addresses.length === 0) {
      accessHint.textContent = '같은 Wi-Fi에서는 서버 PC의 IP 주소로 접속하세요.';
      return;
    }

    const links = addresses.map((address) => `http://${address}:${port}`).join(' · ');
    accessHint.textContent = `같은 Wi-Fi 접속: ${links}`;
  })
  .catch(() => {});
