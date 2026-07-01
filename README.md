# Socket.io 실시간 채팅

Node.js + Express + Socket.io로 만든 **LAN/학습용** 실시간 채팅 데모입니다.

> **⚠️ 주의:** LAN/학습용 데모입니다. **HTTPS·JWT 인증 없이 production 배포하지 마세요.**

---

## 빠른 시작

```bash
npm install
npm run dev
```

브라우저에서 **http://localhost:3000** 으로 접속합니다.  
Live Server나 `index.html` 직접 열기는 동작하지 않습니다.

---

## 환경 변수

`.env.example` 참고:

| 변수 | 설명 |
|------|------|
| `NODE_ENV` | `development` (기본) / `production` |
| `PORT` | 서버 포트 (기본 3000) |
| `ALLOWED_ORIGINS` | production CORS 허용 origin (쉼표 구분) |

---

## 같은 Wi-Fi / LAN에서 접속

1. 서버 PC에서 `npm run dev` 실행
2. 터미널에 출력되는 LAN 주소 확인 (예: `http://192.168.x.x:3000`)
3. 다른 기기 브라우저에서 해당 주소로 접속
4. **같은 채팅방 이름**으로 입장

Windows 방화벽에서 3000 포트가 막히면 접속이 안 될 수 있습니다.

---

## 프로젝트 구조

```
socket-chat/
├── server.js          # Express + Socket.io 서버
├── public/
│   ├── index.html     # 입장·채팅 UI
│   ├── css/style.css
│   └── js/app.js      # 클라이언트 소켓 로직
├── .env.example
└── package.json
```

---

## Socket 이벤트

| 이벤트 | 방향 | 설명 |
|--------|------|------|
| `room:join` | Client → Server | 방 입장, 닉네임 등록 |
| `room:joined` | Server → Client | 입장 완료, 접속자 목록 |
| `room:users` | Server → Client | 접속자 목록 갱신 |
| `chat:message` | 양방향 | 채팅 메시지 |
| `chat:typing` | Client → Server → Others | 입력 중 표시 |
| `chat:system` | Server → Client | 입장/퇴장 시스템 메시지 |
| `chat:error` | Server → Client | rate limit·한도 초과 등 오류 |

---

## 보안 방어 (구현됨)

| 항목 | 내용 |
|------|------|
| Rate limit | 메시지 5초당 3회 (소켓+IP), join/typing/연결 시도 제한 |
| IP 연결 상한 | IP당 동시 연결 **15**, 연결 시도 **30회/분** |
| 전역 상한 | 접속 200, 방 500, 방당 50명 |
| 스팸 차단 | 반복 위반 5회 시 disconnect |
| 입력 검증 | 방/닉네임/메시지 서버 측 sanitize |
| CORS | production + `ALLOWED_ORIGINS`, dev는 LAN용 완화 |
| Socket origin | `io.use()` handshake origin 검사 |
| Helmet | CSP 등 HTTP 보안 헤더 |
| HTTP rate limit | express-rate-limit (60req/분) |
| `/api/network` | **development만** 노출 |
| Graceful shutdown | SIGTERM / SIGINT 처리 |
| `/health` | 상태 확인 API |

---

## production 배포 시 추가 필요

- [ ] HTTPS (Nginx/Caddy + TLS)
- [ ] JWT / 로그인 + `io.use()` 토큰 검증
- [ ] Redis rate limiter (다중 서버)
- [ ] PM2 / Docker

---

## 라이선스

MIT
