const express = require('express');
const rateLimit = require('express-rate-limit');
const helmet = require('helmet');
const http = require('http');
const os = require('os');
const path = require('path');
const { Server } = require('socket.io');

const IS_PRODUCTION = process.env.NODE_ENV === 'production';
const PORT = process.env.PORT || 3000;
const ALLOWED_ORIGINS = parseAllowedOrigins();

const app = express();
const server = http.createServer(app);

const io = new Server(server, {
  cors: {
    origin: getSocketCorsOrigin(),
    methods: ['GET', 'POST'],
  },
});

const rooms = new Map();

const MAX_CONNECTIONS = 200;
const MAX_CONNECTIONS_PER_IP = 15;
const MAX_ROOMS = 500;
const MAX_USERS_PER_ROOM = 50;

const ROOM_ID_PATTERN = /^[a-zA-Z0-9가-힣_\-\s]{1,30}$/;

const RATE_LIMITS = {
  connection: { windowMs: 60_000, max: 30 },
  'chat:message': { windowMs: 5_000, max: 3 },
  'chat:typing': { windowMs: 10_000, max: 40 },
  'room:join': { windowMs: 60_000, max: 10 },
};

const rateLimitBuckets = new Map();
const rateLimitWarnedAt = new Map();
const spamStrikeCount = new Map();
const ipConnectionCount = new Map();

let connectionCount = 0;
let isShuttingDown = false;

function parseAllowedOrigins() {
  const raw = process.env.ALLOWED_ORIGINS;
  if (!raw) return null;
  return raw.split(',').map((value) => value.trim()).filter(Boolean);
}

function getSocketCorsOrigin() {
  if (ALLOWED_ORIGINS) return ALLOWED_ORIGINS;
  if (IS_PRODUCTION) return false;
  return '*';
}

function isOriginAllowed(origin) {
  if (!origin) return true;
  if (ALLOWED_ORIGINS) return ALLOWED_ORIGINS.includes(origin);
  return !IS_PRODUCTION;
}

function getClientIp(socket) {
  const forwarded = socket.handshake.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.length > 0) {
    return forwarded.split(',')[0].trim();
  }
  return socket.handshake.address || 'unknown';
}

function getRequestIp(req) {
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.length > 0) {
    return forwarded.split(',')[0].trim();
  }
  return req.socket.remoteAddress || 'unknown';
}

function isRateLimited(key, event) {
  const config = RATE_LIMITS[event];
  if (!config) return false;

  const bucketKey = `${key}:${event}`;
  const now = Date.now();
  let bucket = rateLimitBuckets.get(bucketKey);

  if (!bucket || now >= bucket.resetAt) {
    bucket = { count: 0, resetAt: now + config.windowMs };
    rateLimitBuckets.set(bucketKey, bucket);
  }

  bucket.count += 1;
  return bucket.count > config.max;
}

function isEventRateLimited(socket, event) {
  const ip = getClientIp(socket);
  return isRateLimited(socket.id, event) || isRateLimited(ip, event);
}

function isMessageRateLimited(socket) {
  return isEventRateLimited(socket, 'chat:message');
}

function isJoinRateLimited(socket) {
  return isEventRateLimited(socket, 'room:join');
}

function clearRateLimitsForKey(key) {
  for (const bucketKey of rateLimitBuckets.keys()) {
    if (bucketKey.startsWith(`${key}:`)) {
      rateLimitBuckets.delete(bucketKey);
    }
  }
}

function clearRateLimits(socket) {
  clearRateLimitsForKey(socket.id);
  clearRateLimitsForKey(getClientIp(socket));
  rateLimitWarnedAt.delete(socket.id);
  spamStrikeCount.delete(socket.id);
}

function incrementIpConnections(ip) {
  ipConnectionCount.set(ip, (ipConnectionCount.get(ip) || 0) + 1);
}

function decrementIpConnections(ip) {
  const next = (ipConnectionCount.get(ip) || 1) - 1;
  if (next <= 0) {
    ipConnectionCount.delete(ip);
    return;
  }
  ipConnectionCount.set(ip, next);
}

function emitRateLimitWarning(socket, event) {
  const now = Date.now();
  const lastWarned = rateLimitWarnedAt.get(socket.id) || 0;
  if (now - lastWarned < 3_000) return;

  rateLimitWarnedAt.set(socket.id, now);
  socket.emit('chat:error', {
    message: '요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.',
    event,
    timestamp: now,
  });
}

function emitChatError(socket, message) {
  socket.emit('chat:error', { message, timestamp: Date.now() });
}

function registerSpamStrike(socket) {
  const strikes = (spamStrikeCount.get(socket.id) || 0) + 1;
  spamStrikeCount.set(socket.id, strikes);

  if (strikes >= 5) {
    emitChatError(socket, '반복적인 스팸으로 연결이 종료됩니다.');
    socket.disconnect(true);
  }
}

function sanitizeRoomId(value) {
  const trimmed = String(value || 'general').trim().slice(0, 30);
  if (!trimmed || !ROOM_ID_PATTERN.test(trimmed)) return null;
  return trimmed.replace(/\s+/g, ' ');
}

function sanitizeUsername(value) {
  const trimmed = String(value || '익명')
    .trim()
    .slice(0, 20)
    .replace(/[<>"'&]/g, '')
    .replace(/[\x00-\x1f\x7f]/g, '');

  return trimmed || '익명';
}

function sanitizeMessage(value) {
  return String(value || '')
    .trim()
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '')
    .slice(0, 500);
}

app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        connectSrc: ["'self'", 'ws:', 'wss:'],
        imgSrc: ["'self'"],
        objectSrc: ["'none'"],
        frameAncestors: ["'none'"],
      },
    },
  })
);

app.use(
  rateLimit({
    windowMs: 60_000,
    max: 60,
    standardHeaders: true,
    legacyHeaders: false,
    skip: (req) => req.path.startsWith('/socket.io'),
  })
);

app.get('/health', (_req, res) => {
  res.json({
    status: isShuttingDown ? 'shutting_down' : 'ok',
    connections: connectionCount,
    rooms: rooms.size,
  });
});

app.get('/favicon.ico', (_req, res) => res.status(204).end());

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

if (!IS_PRODUCTION) {
  app.get('/api/network', (req, res) => {
    res.json({
      port: PORT,
      addresses: getLocalAddresses(),
      clientIp: getRequestIp(req),
    });
  });
}

app.use(express.static(path.join(__dirname, 'public')));

function getRoomUsers(roomId) {
  const room = rooms.get(roomId);
  return room ? [...room.users.values()] : [];
}

function broadcastRoomUsers(roomId) {
  io.to(roomId).emit('room:users', getRoomUsers(roomId));
}

io.use((socket, next) => {
  if (isShuttingDown) {
    return next(new Error('Server is shutting down'));
  }

  const origin = socket.handshake.headers.origin;
  if (!isOriginAllowed(origin)) {
    return next(new Error('Forbidden origin'));
  }

  const ip = getClientIp(socket);
  if (isRateLimited(ip, 'connection')) {
    return next(new Error('Too many connection attempts'));
  }

  if ((ipConnectionCount.get(ip) || 0) >= MAX_CONNECTIONS_PER_IP) {
    return next(new Error('Too many connections from this IP'));
  }

  next();
});

io.on('connection', (socket) => {
  const ip = getClientIp(socket);

  if (connectionCount >= MAX_CONNECTIONS) {
    emitChatError(socket, '서버 접속 한도에 도달했습니다.');
    socket.disconnect(true);
    return;
  }

  connectionCount += 1;
  incrementIpConnections(ip);

  let currentRoom = null;
  let username = null;

  socket.on('room:join', ({ roomId, name }) => {
    if (isJoinRateLimited(socket)) {
      emitRateLimitWarning(socket, 'room:join');
      return;
    }

    const trimmedRoom = sanitizeRoomId(roomId);
    if (!trimmedRoom) {
      emitChatError(socket, '사용할 수 없는 채팅방 이름입니다.');
      return;
    }

    const trimmedName = sanitizeUsername(name);

    const isNewRoom = !rooms.has(trimmedRoom);
    if (isNewRoom && rooms.size >= MAX_ROOMS) {
      emitChatError(socket, '채팅방 생성 한도에 도달했습니다.');
      return;
    }

    const targetRoom = rooms.get(trimmedRoom);
    if (
      targetRoom &&
      targetRoom.users.size >= MAX_USERS_PER_ROOM &&
      !targetRoom.users.has(socket.id)
    ) {
      emitChatError(socket, '이 방은 인원이 가득 찼습니다.');
      return;
    }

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

    if (!rooms.has(currentRoom)) {
      rooms.set(currentRoom, { users: new Map() });
    }

    rooms.get(currentRoom).users.set(socket.id, {
      id: socket.id,
      username,
      joinedAt: Date.now(),
    });

    socket.join(currentRoom);

    socket.emit('room:joined', {
      roomId: currentRoom,
      username,
      users: getRoomUsers(currentRoom),
    });

    socket.to(currentRoom).emit('chat:system', {
      message: `${username}님이 입장했습니다.`,
      timestamp: Date.now(),
    });

    broadcastRoomUsers(currentRoom);
  });

  socket.on('chat:message', ({ text }) => {
    if (!currentRoom || !username) return;

    if (isMessageRateLimited(socket)) {
      registerSpamStrike(socket);
      emitRateLimitWarning(socket, 'chat:message');
      return;
    }

    spamStrikeCount.set(socket.id, 0);

    const message = sanitizeMessage(text);
    if (!message) return;

    io.to(currentRoom).emit('chat:message', {
      id: `${socket.id}-${Date.now()}`,
      username,
      text: message,
      timestamp: Date.now(),
      self: false,
    });
  });

  socket.on('chat:typing', ({ isTyping }) => {
    if (!currentRoom || !username) return;
    if (isEventRateLimited(socket, 'chat:typing')) return;

    socket.to(currentRoom).emit('chat:typing', {
      username,
      isTyping: Boolean(isTyping),
    });
  });

  socket.on('disconnect', () => {
    connectionCount = Math.max(0, connectionCount - 1);
    decrementIpConnections(ip);
    clearRateLimits(socket);

    if (!currentRoom) return;

    const room = rooms.get(currentRoom);
    if (!room) return;

    room.users.delete(socket.id);

    socket.to(currentRoom).emit('chat:system', {
      message: `${username}님이 퇴장했습니다.`,
      timestamp: Date.now(),
    });

    if (room.users.size === 0) {
      rooms.delete(currentRoom);
    } else {
      broadcastRoomUsers(currentRoom);
    }
  });
});

function shutdown(signal) {
  if (isShuttingDown) return;
  isShuttingDown = true;

  console.log(`${signal} 수신 — 연결 종료 중...`);

  io.close(() => {
    server.close(() => {
      console.log('서버 종료 완료');
      process.exit(0);
    });
  });

  setTimeout(() => {
    console.error('강제 종료');
    process.exit(1);
  }, 10_000).unref();
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

server.listen(PORT, '0.0.0.0', () => {
  console.log(`채팅 서버 실행: http://localhost:${PORT}`);
  console.log(`환경: ${IS_PRODUCTION ? 'production' : 'development'}`);

  if (IS_PRODUCTION && !ALLOWED_ORIGINS) {
    console.warn('경고: production에서 ALLOWED_ORIGINS가 설정되지 않았습니다.');
  }

  if (!IS_PRODUCTION) {
    const addresses = getLocalAddresses();
    if (addresses.length > 0) {
      console.log('같은 Wi-Fi / LAN에서 접속:');
      addresses.forEach((address) => {
        console.log(`  http://${address}:${PORT}`);
      });
    }
  }
});
