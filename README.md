# Socket.io 실시간 채팅

Node.js + Express + Socket.io로 만든 **LAN/학습용** 실시간 채팅 데모입니다.

> **⚠️ 주의:** LAN/학습용 데모입니다. **인증·HTTPS·rate limit 없이 production 배포하지 마세요.**

---

## 빠른 시작

```bash
npm install
npm run dev
```

브라우저에서 **http://localhost:3000** 으로 접속합니다.  
Live Server나 `index.html` 직접 열기는 동작하지 않습니다.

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

---

## 코드 리뷰

### 잘 된 점

- **역할 분리:** HTTP(Express)와 실시간(Socket.io)이 `http.createServer` 하나로 묶여 있어 구조가 단순하고 이해하기 쉽습니다.
- **방 관리:** `rooms` Map + Socket.io `join/leave`로 방별 브로드캐스트가 명확합니다.
- **입력 길이 제한:** 방 ID(30자), 닉네임(20자), 메시지(500자) `slice`로 기본적인 길이 제한이 있습니다.
- **빈 방 정리:** 접속자가 0명이면 `rooms`에서 방을 삭제해 메모리 누수를 줄입니다.
- **클라이언트 XSS 방어:** `app.js`에서 `escapeHtml()`로 메시지·닉네임을 이스케이프하고, 시스템 메시지는 `textContent`로 표시합니다.
- **LAN 접속:** `0.0.0.0` 바인딩 + `/api/network`로 같은 네트워크 접속 주소를 안내합니다.

### 보안·운영상 주의할 점

| 항목 | 현재 상태 | production에서 필요한 것 |
|------|-----------|-------------------------|
| 인증 | 없음 (닉네임만 입력) | JWT/세션, 소켓 handshake 검증 |
| HTTPS | HTTP만 | Nginx/Caddy + TLS |
| CORS | `origin: '*'` | 허용 origin 화이트리스트 |
| Rate limit | 없음 | IP·소켓당 메시지/연결 제한 |
| 입력 검증 | 길이만 제한 | 서버 측 문자·형식 검증 |
| DoS 방어 | 연결·방 수 무제한 | 상한, Redis rate limiter |
| 메시지 저장 | 없음 (메모리만) | DB, (선택) 감사 로그 |
| `/api/network` | 내부 IP 노출 | production에서 비활성화 |
| 프로세스 관리 | `node server.js` | PM2/Docker, graceful shutdown |

### 실서버에 올리기 전 최소 체크리스트

- [ ] HTTPS (리버스 프록시)
- [ ] 로그인 / JWT + `io.use()` 미들웨어
- [ ] CORS origin 제한
- [ ] Rate limiting
- [ ] `helmet` 등 보안 HTTP 헤더
- [ ] production에서 `/api/network` 제거
- [ ] `.env`로 secret 분리 (코드·Git에 올리지 않기)

---

## 라이선스

MIT
