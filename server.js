// HTTP 서버·정적 파일·실시간 통신 라이브러리
const express = require('express');
const http = require('http');
const os = require('os');
const path = require('path');
const { Server } = require('socket.io');

// Express: 웹 페이지·API 요청 처리
const app = express();
// Node HTTP 서버: Express와 Socket.io가 함께 사용하는 기반
const server = http.createServer(app);
// Socket.io: 브라우저와 실시간 양방향 통신 (채팅·입장·타이핑)
const io = new Server(server, {
  cors: { origin: '*' }, // 다른 기기·포트에서도 소켓 연결 허용
});

const PORT = process.env.PORT || 3000;
// roomId → { users: Map<socketId, { id, username, joinedAt }> }
const rooms = new Map();

// public 폴더(HTML, CSS, JS)를 정적 파일로 제공
app.use(express.static(path.join(__dirname, 'public')));

// 브라우저 favicon 요청 시 404 로그 방지
app.get('/favicon.ico', (_req, res) => res.status(204).end());

/** 같은 Wi-Fi/LAN 접속용 IPv4 주소 목록 (localhost 제외) */
function getLocalAddresses() {
  const addresses = [];

  for (const interfaces of Object.values(os.networkInterfaces())) {
    for (const net of interfaces) {
      const isIPv4 = net.family === 'IPv4' || net.family === 4;
      if (isIPv4 && !net.internal) {
        addresses.push(net.address);
      }
    }
  }

  return addresses;
}

// 클라이언트 입장 화면에 LAN 접속 주소 표시용 API
app.get('/api/network', (_req, res) => {
  res.json({
    port: PORT,
    addresses: getLocalAddresses(),
  });
});

/** 방에 속한 접속자 목록 반환 */
function getRoomUsers(roomId) {
  const room = rooms.get(roomId);
  return room ? [...room.users.values()] : [];
}

/** 해당 방 전원에게 접속자 목록 갱신 이벤트 전송 */
function broadcastRoomUsers(roomId) {
  io.to(roomId).emit('room:users', getRoomUsers(roomId));
}

// 클라이언트가 Socket.io에 연결될 때마다 실행
io.on('connection', (socket) => {
  let currentRoom = null; // 이 소켓이 현재 들어가 있는 방 ID
  let username = null; // 이 소켓의 닉네임

  // 클라이언트: room:join → 방 입장·닉네임 등록
  socket.on('room:join', ({ roomId, name }) => {
    const trimmedRoom = String(roomId || 'general').trim().slice(0, 30) || 'general';
    const trimmedName = String(name || '익명').trim().slice(0, 20) || '익명';

    // 이미 다른 방에 있었다면 이전 방에서 퇴장 처리
    if (currentRoom) {
      socket.leave(currentRoom);
      const prevRoom = rooms.get(currentRoom);
      if (prevRoom) {
        prevRoom.users.delete(socket.id);
        if (prevRoom.users.size === 0) {
          rooms.delete(currentRoom);
        } else {
          broadcastRoomUsers(currentRoom);
        }
      }
    }

    currentRoom = trimmedRoom;
    username = trimmedName;

    // 방이 없으면 새로 만들고, 접속자 목록에 추가
    if (!rooms.has(currentRoom)) {
      rooms.set(currentRoom, { users: new Map() });
    }

    rooms.get(currentRoom).users.set(socket.id, {
      id: socket.id,
      username,
      joinedAt: Date.now(),
    });

    // Socket.io 방(room)에 소켓 가입 → io.to(roomId)로 브로드캐스트 가능
    socket.join(currentRoom);

    // 입장한 본인에게 방 정보·접속자 목록 전달
    socket.emit('room:joined', {
      roomId: currentRoom,
      username,
      users: getRoomUsers(currentRoom),
    });

    // 같은 방 다른 사람에게 입장 시스템 메시지
    socket.to(currentRoom).emit('chat:system', {
      message: `${username}님이 입장했습니다.`,
      timestamp: Date.now(),
    });

    broadcastRoomUsers(currentRoom);
  });

  // 클라이언트: chat:message → 채팅 메시지를 방 전원에게 전달
  socket.on('chat:message', ({ text }) => {
    if (!currentRoom || !username) return;

    const message = String(text || '').trim();
    if (!message) return;

    io.to(currentRoom).emit('chat:message', {
      id: `${socket.id}-${Date.now()}`,
      username,
      text: message.slice(0, 500),
      timestamp: Date.now(),
      self: false,
    });
  });

  // 클라이언트: chat:typing → "입력 중" 상태를 다른 사람에게만 전달
  socket.on('chat:typing', ({ isTyping }) => {
    if (!currentRoom || !username) return;

    socket.to(currentRoom).emit('chat:typing', {
      username,
      isTyping: Boolean(isTyping),
    });
  });

  // 브라우저 종료·네트워크 끊김 등 연결 해제 시
  socket.on('disconnect', () => {
    if (!currentRoom) return;

    const room = rooms.get(currentRoom);
    if (!room) return;

    room.users.delete(socket.id);

    socket.to(currentRoom).emit('chat:system', {
      message: `${username}님이 퇴장했습니다.`,
      timestamp: Date.now(),
    });

    // 빈 방은 메모리에서 제거
    if (room.users.size === 0) {
      rooms.delete(currentRoom);
    } else {
      broadcastRoomUsers(currentRoom);
    }
  });
});

// 0.0.0.0: 같은 LAN의 다른 기기에서도 접속 가능
server.listen(PORT, '0.0.0.0', () => {
  console.log(`채팅 서버 실행: http://localhost:${PORT}`);

  const addresses = getLocalAddresses();
  if (addresses.length > 0) {
    console.log('같은 Wi-Fi / LAN에서 접속:');
    addresses.forEach((address) => {
      console.log(`  http://${address}:${PORT}`);
    });
  } else {
    console.log('같은 네트워크: 이 PC의 IP 주소:3000 으로 접속');
  }
});
