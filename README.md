# Candy Chat

Candy Chat is a real-time messaging web application built with a **Node.js / Express / Socket.IO / MongoDB** backend and a **pure HTML5, CSS3, and Vanilla ES6+ JavaScript** frontend featuring the **Blue Slate & Sage** design system, **Google Gemini AI** chat tools, and **Conversa AI – All-in-One AI Assistant** with Razorpay Pro billing.

---

## Features

- **Email & OTP Authentication**: Secure signup with 6-digit email OTP verification, bcrypt password hashing, and JWT-authenticated REST & Socket.IO sessions.
- **Real-Time Messaging & Rich Interactions**: Instant 1-on-1 DMs, private friend groups, and public Global Group via Socket.IO with online presence, typing indicators, message reactions, quote replies, forwarding, message editing (`Edited` tag), read receipts (`Sent` / `Delivered` / `Seen`), pinning, per-user message bookmarking, and advanced search/filtering.
- **Friends, Groups & Profile Management**: Send, accept, and decline friend requests by email, create private group chats with friends (add members or leave anytime), update your display name, and upload or delete your profile avatar.
- **Voice-to-Text Input**: Click the microphone button in the message composer to dictate messages directly into the input using the browser Web Speech API.
- **File & Media Sharing**: Share images (with lightbox preview) and documents (`.pdf`, `.doc`, `.docx`, `.txt`) in real time.
- **Categorized Emoji Picker**: Built-in emoji picker with 8 categories (`Smileys and emotions`, `People`, `Animals and nature`, `Food and drinks`, `Activities`, `Travel and places`, `Objects`, `Symbols`), keyword search, recently used persistence, and large standalone emoji bubbles.
- **Google Gemini AI Chat Tools** (`@google/genai` SDK):
  - **AI Message Translation**: Translate any text message into 12+ languages (English, Hindi, Spanish, French, German, Japanese, Chinese, Arabic, Portuguese, Bengali, Korean, Tamil, or custom) without altering stored messages, complete with a `Show Original / Show Translation` toggle.
  - **AI Conversation Summarizer**: Summarize long conversations into an overview, key discussion points, decisions, pending questions, and action items with automatic chunking and partial-coverage indicators.
  - **AI Smart Reply Generator**: Generate three contextual reply suggestions (`Friendly`, `Professional`, and `Casual`) that populate the composer for editing before sending.
- **Conversa AI – All-in-One AI Assistant** (`#/conversa`):
  - **Automatic Intent Router (`backend/services/ai-router.service.js`)**: Unified prompt composer automatically classifies requests into General AI Chat, Coding Assistant, Writing Assistant, Dedicated Image Generation (with follow-up refinement), Image Understanding (vision + OCR), PDF/Document Analysis, or Web Research without forcing manual mode selection.
  - **Real-Time SSE Streaming & Markdown Workbench**: Streams multi-turn replies with a `Stop` button, syntax-highlighted code cards (`Copy` & `Download` code buttons, explicit client-side execution note), lightbox preview/download for generated images, protected authenticated binary file storage (`ai_files`), verified Google Search citations, conversation history search/rename/delete, thumbs feedback, and response regeneration.
  - **Razorpay Premium Subscriptions & Credit Engine**: Server-side atomic credit reserve/settle/refund per capability, configurable free starter & Pro monthly allowances, server-side Razorpay Order creation, HMAC SHA-256 signature & webhook verification, subscription expiry auto-downgrade, cancellation, payment history, and per-user rate limiting.
- **Desktop & Mobile-First Responsive UI**: Polished two-column desktop workspace and dedicated mobile experience (Inbox, Contacts, Conversa AI, Profile bottom navigation, full-screen chat view, and touch-friendly bottom sheets) tested across `320px` to `1440px+`.

---

## Technologies Used

### Frontend
- **HTML5** (semantic layout, mobile `viewport-fit=cover` safe-area support)
- **CSS3** (custom properties, Flexbox/Grid, responsive breakpoints, Outfit & Inter fonts)
- **Vanilla JavaScript (ES6+ Modules)** (no React, no JSX, no frontend frameworks)
- **Socket.IO Client ESM** (`socket.io.esm.min.js`)

### Backend
- **Node.js** (`>=22.0.0`) & **Express 5**
- **Socket.IO** (`^4.8.3`) for real-time messaging and presence
- **MongoDB** & **Mongoose** (`^9.4.1`)
- **Google Gen AI SDK** (`@google/genai` `^3.6.1`)
- **Razorpay Orders & Webhooks** (Node built-in `crypto` HMAC SHA-256 verification + REST Checkout integration)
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
│   ├── config/
│   │   └── aiConfig.js
│   ├── controllers/
│   │   ├── ai.controller.js
│   │   ├── aiController.js
│   │   ├── authController.js
│   │   └── billingController.js
│   ├── middleware/
│   │   ├── ai-rate-limit.middleware.js
│   │   ├── authMiddleware.js
│   │   ├── premium.middleware.js
│   │   └── rateLimiter.js
│   ├── models/
│   │   ├── AiConversation.js
│   │   ├── AiFile.js
│   │   ├── AiMessage.js
│   │   ├── AiUsage.js
│   │   ├── Group.js
│   │   ├── Message.js
│   │   ├── Payment.js
│   │   ├── Subscription.js
│   │   └── User.js
│   ├── routes/
│   │   ├── ai.routes.js
│   │   ├── aiRoutes.js
│   │   ├── authRoutes.js
│   │   ├── billingRoutes.js
│   │   ├── groupRoutes.js
│   │   ├── messageRoutes.js
│   │   └── userRoutes.js
│   └── services/
│       ├── ai-router.service.js
│       ├── ai-usage.service.js
│       ├── billing.service.js
│       ├── conversa-client.service.js
│       ├── document-ai.service.js
│       ├── gemini-chat.service.js
│       ├── gemini.service.js
│       ├── image-generation.service.js
│       ├── image-understanding.service.js
│       └── web-search.service.js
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
    │   ├── conversa.css
    │   ├── landing.css
    │   ├── mobile.css
    │   └── tokens.css
    └── js/
        ├── ai-features.js
        ├── api.js
        ├── app.js
        ├── auth.js
        ├── billing.js
        ├── chat.js
        ├── config.js
        ├── conversa.js
        ├── emoji-data.js
        ├── emoji-picker.js
        ├── icons.js
        ├── landing.js
        ├── markdown.js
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
- **Google Gemini API Key** from Google AI Studio (for AI features & Conversa AI)
- **Razorpay API Keys** (`RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`) for Pro subscriptions (optional for local development unless testing billing)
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

# Google Gemini AI (verify available models for your API key in Google AI docs first)
GEMINI_API_KEY=your_gemini_api_key_here
GEMINI_API_VERSION=v1beta
GEMINI_MODEL=your_verified_gemini_chat_model
# GEMINI_FALLBACK_MODELS=
# GEMINI_TIMEOUT_MS=45000
# GEMINI_THINKING_LEVEL=

# Conversa AI Model Overrides (env-only; leave blank to inherit GEMINI_MODEL where supported)
# CONVERSA_CHAT_MODEL=
# CONVERSA_CHAT_FALLBACK_MODELS=
# CONVERSA_IMAGE_MODEL=your_verified_gemini_image_generation_model
# CONVERSA_IMAGE_FALLBACK_MODELS=
# CONVERSA_SEARCH_MODEL=
# CONVERSA_SEARCH_FALLBACK_MODELS=
# CONVERSA_USE_INTERACTIONS_API=true

# Razorpay Subscriptions & Billing (server-side secrets only)
# RAZORPAY_KEY_ID=your_razorpay_key_id
# RAZORPAY_KEY_SECRET=your_razorpay_key_secret
# RAZORPAY_WEBHOOK_SECRET=your_razorpay_webhook_secret

# Conversa AI Credits, Pricing & Rate Limits (configurable via environment)
CONVERSA_FREE_CREDITS=10
CONVERSA_PRO_MONTHLY_CREDITS=500
CONVERSA_PRO_PRICE_PAISE=49900
CONVERSA_CURRENCY=INR
CONVERSA_PRO_DURATION_DAYS=30
CONVERSA_REQUIRE_PREMIUM_TOOLS=false
CONVERSA_COST_CHAT=1
CONVERSA_COST_CODING=1
CONVERSA_COST_WRITING=1
CONVERSA_COST_VISION=2
CONVERSA_COST_DOCUMENT=2
CONVERSA_COST_SEARCH=2
CONVERSA_COST_IMAGE=5
CONVERSA_MAX_FILE_BYTES=8388608
CONVERSA_MAX_FILES_PER_MSG=3
CONVERSA_RATE_WINDOW_MS=60000
CONVERSA_RATE_MAX=20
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

## Gemini & Razorpay Configuration Notes

1. **Google Gemini API**:
   - Obtain an API key from [Google AI Studio](https://aistudio.google.com/apikey) and verify active model IDs for your account (`GET /v1beta/models` or official Gemini API model docs).
   - Model IDs are read strictly from environment configuration (`backend/config/aiConfig.js` and `backend/services/gemini.service.js`); no undocumented or hidden fallback model IDs are hardcoded.
   - Set `CONVERSA_IMAGE_MODEL` to an image-capable Gemini model supported by your API key to enable Image Generation in Conversa AI.
2. **Razorpay Billing & Webhooks**:
   - Set `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, and `RAZORPAY_WEBHOOK_SECRET` in `backend/.env`.
   - Configure your Razorpay Dashboard webhook URL to point to `POST /api/billing/webhook` (the Express JSON middleware preserves `req.rawBody` specifically for `/api/billing/webhook` HMAC verification).
   - **Security Note**: `GEMINI_API_KEY`, `RAZORPAY_KEY_SECRET`, and `RAZORPAY_WEBHOOK_SECRET` are read strictly by the backend and are never exposed to the browser. Payments are always verified server-side via HMAC SHA-256 before upgrading entitlements or granting credits.

---

## API Endpoint Documentation

### Authentication (`/api/auth`)
- `POST /api/auth/signup` — Register a new user and send a 6-digit OTP email.
- `POST /api/auth/verify-otp` — Verify the 6-digit OTP to activate the account.
- `POST /api/auth/login` — Authenticate with email/password and receive a JWT (`7d` expiry).
- `GET /api/auth/me` *(Bearer JWT)* — Validate session and return current user metadata (including `role`).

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

### Chat AI Tools (`/api/ai`) *(Bearer JWT + chat access check + rate limiting)*
- `GET /api/ai/status` — Check whether Gemini AI is configured and which model is active.
- `POST /api/ai/translate` — Body: `{ chatId, messageId?, text?, targetLanguage }`. Translates a message preserving meaning and tone.
- `POST /api/ai/summarize` — Body: `{ chatId, limit? }`. Summarizes stored messages from the authorized conversation.
- `POST /api/ai/smart-reply` — Body: `{ chatId }`. Generates `Friendly`, `Professional`, and `Casual` reply suggestions based on recent context.

### Conversa AI Assistant (`/api/conversa`) *(Bearer JWT + subscription check + rate limiting)*
- `GET /api/conversa/status` — Return AI capability availability, credit balance/costs, and active subscription state.
- `GET /api/conversa/conversations` — List authenticated user's AI conversations (supports `?q=` title search).
- `POST /api/conversa/conversations` — Create a new Conversa AI thread.
- `GET /api/conversa/conversations/:conversationId` — Fetch conversation details and ordered messages (`AiMessage`).
- `PUT /api/conversa/conversations/:conversationId` — Rename a conversation.
- `DELETE /api/conversa/conversations/:conversationId` — Delete a conversation along with its messages and uploaded/generated `AiFile` blobs.
- `POST /api/conversa/files` — Validate (MIME, extension, magic bytes, size) and upload an image, PDF, or text/code document for AI analysis.
- `GET /api/conversa/files/:fileId` — Serve an owner-only uploaded or AI-generated binary file with `X-Content-Type-Options: nosniff`.
- `POST /api/conversa/messages` — Send a prompt (optional `fileIds`, `stream: true` for SSE streaming) to the automatic AI router (`general_chat`, `coding`, `writing`, `image_generation`, `image_understanding`, `document_analysis`, `web_research`). Reserves credits atomically and refunds automatically on upstream failure or user cancellation.
- `POST /api/conversa/conversations/:conversationId/messages/:messageId/regenerate` — Regenerate an assistant response.
- `POST /api/conversa/messages/:messageId/feedback` — Store `'up'`, `'down'`, or `null` feedback on an assistant message.

### Billing & Subscriptions (`/api/billing`)
- `POST /api/billing/webhook` — Server-to-server Razorpay webhook verified via `X-Razorpay-Signature` HMAC SHA-256 against `req.rawBody`.
- `GET /api/billing/plans` *(Bearer JWT)* — List configurable Free and Pro plans, capability costs, current subscription state, and credit balance.
- `POST /api/billing/orders` *(Bearer JWT + rate limited)* — Create a server-side Razorpay order for the Pro Monthly plan.
- `POST /api/billing/verify` *(Bearer JWT + rate limited)* — Verify Razorpay Checkout payment signature (`razorpay_order_id|razorpay_payment_id`) with timing-safe HMAC SHA-256, activate Pro entitlement, and credit the account idempotently.
- `POST /api/billing/fail` *(Bearer JWT)* — Record checkout failure/cancellation on pending orders.
- `POST /api/billing/cancel` *(Bearer JWT)* — Cancel Pro renewal immediately or at period end.
- `GET /api/billing/history` *(Bearer JWT)* — Fetch user payment records (`Payment`) and recent AI usage history (`AiUsage`).

---

## Troubleshooting

- **MongoDB Connection Error on Startup**: Ensure `backend/.env` exists and `MONGO_URI` is set to a valid MongoDB Atlas or local connection string.
- **OTP Emails Not Sending**: Configure either `BREVO_API_KEY` or both `EMAIL_USER` and `EMAIL_PASS` (Gmail App Password) in `backend/.env`.
- **AI Features Return 503 (`AI_NOT_CONFIGURED` / `AI_MODEL_UNAVAILABLE`)**: Ensure `GEMINI_API_KEY` and a supported `GEMINI_MODEL` (and `CONVERSA_IMAGE_MODEL` for image generation) are set in `backend/.env`, then restart the backend.
- **Image Generation / Search Unavailable in Conversa AI**: Image generation requires `CONVERSA_IMAGE_MODEL` set to a verified Gemini image model; web research requires Google Search grounding support on your configured key/model (ungrounded responses are explicitly marked).
- **Razorpay Order Creation Fails (`BILLING_NOT_CONFIGURED`)**: Set `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, and `RAZORPAY_WEBHOOK_SECRET` in `backend/.env`.
- **CORS Issues in Production**: Set `FRONTEND_URL` in `backend/.env` to your deployed frontend origin (comma-separated for multiple origins).
- **401 Unauthorized Errors**: Your JWT may have expired or `JWT_SECRET` changed on the backend. Sign out and sign back in to refresh your session.
