# Candy Chat

Candy Chat is a real-time messaging web application built with a **Node.js / Express / Socket.IO / MongoDB** backend and a **pure HTML5, CSS3, and Vanilla ES6+ JavaScript** frontend featuring the **Blue Slate & Sage** design system and **Google Gemini AI** integration.

---

## Features

- **Email & OTP Authentication**: Secure signup with 6-digit email OTP verification, bcrypt password hashing, and JWT-authenticated REST & Socket.IO sessions.
- **Real-Time Messaging & Rich Interactions**: Instant 1-on-1 DMs, private friend groups, and public Global Group via Socket.IO with online presence, typing indicators, message reactions, quote replies, forwarding, message editing (`Edited` tag), read receipts (`Sent` / `Delivered` / `Seen`), pinning, per-user message bookmarking, and advanced search/filtering.
- **Friends, Groups & Profile Management**: Send, accept, and decline friend requests by email, create private group chats with friends (add members or leave anytime), update your display name, and upload or delete your profile avatar.
- **Voice-to-Text Input**: Click the microphone button in the message composer to dictate messages directly into the input using the browser Web Speech API.
- **File & Media Sharing**: Share images (with lightbox preview) and documents (`.pdf`, `.doc`, `.docx`, `.txt`) in real time.
- **Categorized Emoji Picker**: Built-in emoji picker with 8 categories (`Smileys and emotions`, `People`, `Animals and nature`, `Food and drinks`, `Activities`, `Travel and places`, `Objects`, `Symbols`), keyword search, recently used persistence, and large standalone emoji bubbles.
- **Google Gemini AI Integration** (`@google/genai` SDK):
  - **AI Message Translation**: Translate any text message into 12+ languages (English, Hindi, Spanish, French, German, Japanese, Chinese, Arabic, Portuguese, Bengali, Korean, Tamil, or custom) without altering stored messages, complete with a `Show Original / Show Translation` toggle.
  - **AI Conversation Summarizer**: Summarize long conversations into an overview, key discussion points, decisions, pending questions, and action items with automatic chunking and partial-coverage indicators.
  - **AI Smart Reply Generator**: Generate three contextual reply suggestions (`Friendly`, `Professional`, and `Casual`) that populate the composer for editing before sending.
- **Desktop & Mobile-First Responsive UI**: Polished two-column desktop workspace and dedicated mobile experience (Inbox, Contacts, AI Assistant, Profile bottom navigation, full-screen chat view, and touch-friendly bottom sheets) tested across `320px` to `1440px+`.

---

## Technologies Used

### Frontend
- **HTML5** (semantic layout, mobile `viewport-fit=cover` safe-area support)
- **CSS3** (custom properties, Flexbox/Grid, responsive breakpoints, Outfit & Inter fonts)
- **Vanilla JavaScript (ES6+ Modules)** (no React, no JSX, no frontend frameworks)
- **Socket.IO Client ESM** (`socket.io.esm.min.js`)

### Backend
- **Node.js** & **Express 5**
- **Socket.IO** (`^4.8.3`) for real-time messaging and presence
- **MongoDB** & **Mongoose** (`^9.4.1`)
- **Google Gen AI SDK** (`@google/genai`)
- **JWT** (`jsonwebtoken`) & **bcryptjs**
- **Brevo HTTP API** / **Nodemailer** for OTP email delivery

---

## Project Structure

```text
candy-chat/
├── README.md
├── backend/
│   ├── .env.example
│   ├── package.json
│   ├── server.js
│   ├── controllers/
│   │   ├── aiController.js
│   │   └── authController.js
│   ├── middleware/
│   │   ├── authMiddleware.js
│   │   └── rateLimiter.js
│   ├── models/
│   │   ├── Group.js
│   │   ├── Message.js
│   │   └── User.js
│   ├── routes/
│   │   ├── aiRoutes.js
│   │   ├── authRoutes.js
│   │   ├── groupRoutes.js
│   │   └── userRoutes.js
│   └── services/
│       └── gemini.service.js
└── frontend/
    ├── .env.example
    ├── dev-server.js
    ├── index.html
    ├── package.json
    ├── assets/
    │   └── logo_.png
    ├── css/
    │   ├── auth.css
    │   ├── base.css
    │   ├── chat.css
    │   ├── landing.css
    │   ├── mobile.css
    │   └── tokens.css
    └── js/
        ├── ai-features.js
        ├── api.js
        ├── app.js
        ├── auth.js
        ├── chat.js
        ├── config.js
        ├── emoji-data.js
        ├── emoji-picker.js
        ├── icons.js
        ├── landing.js
        ├── messages.js
        ├── state.js
        ├── ui.js
        └── vendor/
            └── socket.io.esm.min.js
```

---

## Installation & Setup

### Prerequisites
- **Node.js** `v22+` recommended (`@google/genai` requires Node 22+)
- **MongoDB** (MongoDB Atlas URI or local MongoDB instance)
- **Google Gemini API Key** from Google AI Studio (for AI features)
- **Email Provider** (Brevo API key or Gmail SMTP App Password for signup OTP emails)

### 1. Backend Setup

```bash
cd backend
npm install
```

Create `backend/.env` based on `backend/.env.example`:

```env
PORT=5000
MONGO_URI=your_mongodb_connection_string
JWT_SECRET=your_long_random_jwt_secret
FRONTEND_URL=http://localhost:5173

# Email OTP transport (configure Brevo OR SMTP credentials)
BREVO_API_KEY=your_brevo_api_key_optional
EMAIL_USER=your_sender_email_optional
EMAIL_PASS=your_app_password_optional

# Google Gemini AI
GEMINI_API_KEY=your_gemini_api_key_here
GEMINI_MODEL=gemini-3.5-flash-lite
# Optional comma-separated fallback models
# GEMINI_FALLBACK_MODELS=gemini-3.1-flash-lite,gemini-3.8-flash
```

Start the backend server:

```bash
npm start
# or for development auto-reload:
npm run dev
```

The backend runs on `http://localhost:5000`.

### 2. Frontend Setup

No build step or React toolchain is required.

Optionally create `frontend/.env` from `frontend/.env.example` if your backend runs on a custom URL:

```env
BACKEND_URL=http://localhost:5000
PORT=5173
```

Start the frontend static server:

```bash
cd frontend
npm start
```

Open `http://localhost:5173` in your browser. You can also deploy the `frontend/` directory directly to any static host (Vercel, Netlify, Nginx, etc.) and configure the backend URL via `<meta name="backend-url" content="https://your-backend-url">` in `frontend/index.html` or `window.__CANDY_CONFIG__`.

---

## Gemini API Configuration

1. Obtain an API key from [Google AI Studio](https://aistudio.google.com/apikey).
2. Add `GEMINI_API_KEY=your_key_here` and `GEMINI_MODEL=gemini-3.5-flash-lite` (or `gemini-3.8-flash`) to `backend/.env` or your server environment variables.
3. Optionally configure `GEMINI_FALLBACK_MODELS` as a comma-separated list in env (for example `gemini-3.1-flash-lite,gemini-3.8-flash`).
4. Restart the backend server.

> **Security Note:** `GEMINI_API_KEY` is read exclusively by the backend (`backend/services/gemini.service.js`) and is never exposed to the frontend or browser requests.

---

## API Endpoint Documentation

### Authentication (`/api/auth`)
- `POST /api/auth/signup` — Register a new user and send a 6-digit OTP email.
- `POST /api/auth/verify-otp` — Verify the 6-digit OTP to activate the account.
- `POST /api/auth/login` — Authenticate with email/password and receive a JWT (`7d` expiry).
- `GET /api/auth/me` *(Bearer JWT)* — Validate session and return current user metadata.

### Users, Friends & Groups (`/api/users`, `/api/groups`) *(Bearer JWT required)*
- `GET /api/users/:email` — Fetch the authenticated user's profile, friends, and friend requests.
- `POST /api/users/request` — Send a friend request by target email.
- `POST /api/users/accept` — Accept a pending friend request.
- `POST /api/users/decline` — Decline a pending friend request.
- `PUT /api/users/update` — Update display name, upload avatar, or delete existing avatar (`removeAvatar: true` / `avatar: ""`).
- `GET /api/groups` — List group chats the authenticated user belongs to.
- `POST /api/groups` — Create a new group chat with selected friends (`{ name, description?, memberIds }`).
- `POST /api/groups/:groupId/members` — Add friends to an existing group chat.
- `POST /api/groups/:groupId/leave` — Leave a group chat.

### Messages (`/api/messages` & Socket.IO) *(Bearer JWT required)*
- `GET /api/messages/:chatId` — Fetch chronological history for `'global'`, authorized DM room, or authorized group (`group_<id>`).
- `GET /api/messages/:chatId/search` — Search messages by text/sender/filename with filters (`all`, `media`, `links`, `mine`, `others`, `pinned`, `saved`) and optional date range (`dateFrom`, `dateTo`).
- `POST /api/messages/:chatId/read` — Mark unread messages in the conversation as read.
- `PUT /api/messages/:messageId` — Edit your own message text (`edited: true`).
- `POST /api/messages/:messageId/react` — Toggle an emoji reaction on a message.
- `POST /api/messages/:messageId/pin` — Pin or unpin a message in the conversation.
- `POST /api/messages/:messageId/save` — Save or unsave a message privately for your account.
- `GET /api/messages/saved/list` — List all messages saved by the authenticated user.
- `POST /api/messages/forward` — Forward a message to one or more authorized conversations.
- **Socket.IO Events** (authenticated via `socket.handshake.auth.token`):
  - `join_room`, `send_message`, `receive_message`, `edit_message`, `message_edited`, `toggle_reaction`, `message_reacted`, `toggle_pin`, `message_pinned`, `message_saved`, `mark_read`, `messages_read`, `delete_message`, `message_deleted`, `clear_chat`, `chat_cleared`, `typing`, `user_typing`, `stop_typing`, `user_stopped_typing`, `online_users`, `friend_request_received`, `friend_request_accepted`, `group_created`, `group_updated`, `group_removed`.

### AI Features (`/api/ai`) *(Bearer JWT + chat access check + rate limiting)*
- `GET /api/ai/status` — Check whether Gemini AI is configured and which model is active.
- `POST /api/ai/translate` — Body: `{ chatId, messageId?, text?, targetLanguage }`. Translates a message preserving meaning and tone.
- `POST /api/ai/summarize` — Body: `{ chatId, limit? }`. Summarizes stored messages from the authorized conversation.
- `POST /api/ai/smart-reply` — Body: `{ chatId }`. Generates `Friendly`, `Professional`, and `Casual` reply suggestions based on recent context.

---

## Troubleshooting

- **MongoDB Connection Error on Startup**: Ensure `backend/.env` exists and `MONGO_URI` is set to a valid MongoDB Atlas or local connection string.
- **OTP Emails Not Sending**: Configure either `BREVO_API_KEY` or both `EMAIL_USER` and `EMAIL_PASS` (Gmail App Password) in `backend/.env`.
- **AI Features Return 503 (`AI_NOT_CONFIGURED`)**: Add a valid `GEMINI_API_KEY` to `backend/.env` and restart the backend server.
- **CORS Issues in Production**: Set `FRONTEND_URL` in `backend/.env` to your deployed frontend origin (comma-separated for multiple origins).
- **401 Unauthorized Errors**: Your JWT may have expired or `JWT_SECRET` changed on the backend. Sign out and sign back in to refresh your session.
