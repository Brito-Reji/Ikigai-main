# Ikigai - Find Your Purpose Through Learning

Ikigai is a comprehensive, modern Educational Platform designed to bridge the gap between passionate instructors and eager learners. Built with a robust MERN stack architecture, it offers a seamless experience for multi-role users including Students, Instructors, and Administrators.

---

## ✨ Features

### 🎓 For Students
- **Course Discovery:** Search, filter, and browse a wide variety of courses across different categories.
- **Seamless Learning:** Intuitive video player and curriculum tracking.
- **Secure Payments:** Integrated with Razorpay for safe and swift course purchases.
- **Real-time Communication:** Chat directly with instructors via integrated Socket.io rooms.
- **Progress Tracking:** Track learning progress, earn certificates, and download invoices (PDF).
- **Wishlist & Cart:** Save courses for later or purchase multiple at once.
- **Notifications:** Real-time bell notifications for course updates and announcements.

### 👨‍🏫 For Instructors
- **Course Management:** Create, edit, and publish courses with an intuitive builder.
- **Curriculum Builder:** Manage chapters and upload video lessons seamlessly (Cloudinary/AWS S3 integration).
- **Revenue Dashboard:** Track sales, revenue, and enrollments with interactive charts (Recharts).
- **Direct Student Interaction:** Respond to student queries in real-time.
- **Course Analytics:** Monitor course performance and reviews.

### 🛡️ For Administrators
- **Comprehensive Dashboard:** Oversee platform metrics, total revenue, and user growth.
- **User Management:** Manage students and instructors (block/unblock functionality).
- **Course Verification:** Review and approve submitted courses before they go live.
- **Category & Coupon Management:** Create and manage course categories and discount coupons.
- **Financial Reports:** Generate and download detailed sales reports.

---

## 🛠️ Tech Stack

### Frontend
| Technology | Purpose |
|---|---|
| **React 19** & **Vite** | Lightning-fast UI development and build tooling |
| **Tailwind CSS** | Utility-first CSS framework for responsive design |
| **Redux Toolkit** & **React Query** | State management and server-state caching |
| **React Router DOM** | Declarative routing for React |
| **Socket.io-client** | Real-time bidirectional communication |
| **Axios** | Promise-based HTTP client |
| **Recharts** | Composable charting library for analytics |

### Backend
| Technology | Purpose |
|---|---|
| **Node.js** & **Express.js** | Scalable RESTful API architecture |
| **MongoDB** & **Mongoose** | NoSQL database and object modeling |
| **Socket.IO** | Real-time WebSocket communication |
| **JWT & Bcrypt** | Secure authentication and password hashing |
| **Razorpay** | Payment gateway integration |
| **Cloudinary** & **AWS S3 SDK** | Cloud storage for images and video assets |
|**AWS CloudFront**| Implemented secure video delivery using AWS CloudFront signed URLs
| **Nodemailer** | Email service for OTP verification |
| **Google GenAI** | Integrated AI features for enhanced learning |

---

##  Getting Started

### Prerequisites

Make sure you have the following installed:

- [Node.js](https://nodejs.org/) (v18 or higher)
- [MongoDB](https://www.mongodb.com/) (local or Atlas)
- [Git](https://git-scm.com/)

### Installation

#### 1. Clone the repository

```bash
git clone https://github.com/Brito-Rej/ikigai.git
cd ikigai
```

#### 2. Set up the Backend

```bash
cd server
npm install
```

Create a `.env` file inside `server/`:

```env
# Server
PORT=5000
NODE_ENV=development

# MongoDB
CONNECTION_STRING=your_mongodb_connection_string

# JWT
JWT_ACCESS_SECRET=your_jwt_access_secret
JWT_REFRESH_SECRET=your_jwt_refresh_secret
VITE_GOOGLE_ID=your_google_oauth_client_id

# Razorpay
RAZORPAY_KEY_ID=your_razorpay_key_id
RAZORPAY_KEY_SECRET=your_razorpay_key_secret

# Cloudinary
CLOUDNARY_CLOUD_NAME=your_cloudinary_cloud_name
CLOUDINARY_API_KEY=your_cloudinary_api_key
CLOUDINARY_API_SECRET=your_cloudinary_api_secret

# Video delivery. Use s3 for private S3 presigned URLs.
# Existing deployments default to cloudfront when this variable is omitted.
VIDEO_DELIVERY_PROVIDER=s3

# Set these only when VIDEO_DELIVERY_PROVIDER=cloudfront.
# CF_DOMAIN=your_cloudfront_domain
# CF_KEY_PAIR_ID=your_cloudfront_pair_id
# CF_PRIVATE_KEY_PATH=./keys/private_key.pem

# AWS S3
AWS_ACCESS_KEY=your_aws_access_key_id
AWS_SECRET_KEY=your_aws_secret_access_key
AWS_REGION=your_aws_region
S3_BUCKET=your_s3_bucket_name

# Nodemailer
EMAIL=your_email@gmail.com
NODE_MAILER_PASSWORD=your_email_app_password

# Google GenAI
GEMINI_API_KEY=your_google_genai_api_key

# Telegram alerts (optional — skip to disable)
TELEGRAM_BOT_TOKEN=your_telegram_bot_token
TELEGRAM_CHAT_ID=your_telegram_chat_id_numeric_id_not_username

# Frontend URL (for CORS)
FRONTEND_URL=http://localhost:5173
BACKEND_URL=http://localhost:5000
```

The Telegram bot replies to `/start` and `/status` and sends an online message when the server starts.

#### 3. Set up the Frontend

```bash
cd ../client
npm install
```

Create a `.env` file inside `client/`:

```env
VITE_API_URL=http://localhost:5000
VITE_GOOGLE_ID=your_google_oauth_client_id
VITE_RAZORPAY_KEY_ID=your_razorpay_key_id
```

#### 4. Run the Application

Open two terminals and run both servers.

**Terminal 1 — Backend:**
```bash
cd server
npm run dev
```

**Terminal 2 — Frontend:**
```bash
cd client
npm run dev
```

The app will be available at `http://localhost:5173`.

## Production deployment

In GitHub, open **Settings → Environments → production** and add one environment secret per backend variable, such as `CONNECTION_STRING` and `AWS_ACCESS_KEY`. To upload a completed production dotenv file as individual secrets, use GitHub CLI:

```bash
gh secret set --repo Brito-Reji/Ikigai-main --env production --env-file ~/.config/ikigai/production.env
```

The backend workflow uses the existing `HOST`, `USERNAME`, and `SSH_KEY` secrets. On pushes to `main`, it writes `server/.env` on EC2 before restarting PM2. In CloudFront mode, set `CF_PRIVATE_KEY_PATH` to the location of the private key on EC2.

To deploy without CloudFront, set the `VIDEO_DELIVERY_PROVIDER` secret to `s3` and omit the `CF_*` settings. The workflow assembles `server/.env` and validates the required settings before connecting to EC2. Existing deployments can still use `BACKEND_ENV` when the individual `CONNECTION_STRING` secret is absent. Use the [backend environment template](server/.env.example) for the supported secret names.

Set the three frontend `VITE_*` values in the Vercel project's environment settings. Vite includes these values in the public browser bundle.

---

##  Project Structure

```
ikigai/
├── client/                         # React (Vite) frontend
│   ├── public/                     # Static assets
│   │   └── logo.png
│   ├── src/
│   │   ├── api/                    # API calls (Axios)
│   │   ├── assets/                 # Images, icons
│   │   ├── components/             # Reusable UI components
│   │   ├── context/                # React context providers
│   │   ├── data/                   # Static/mock data
│   │   ├── hooks/                  # Custom React hooks
│   │   ├── lib/                    # External configs/helpers
│   │   ├── pages/                  # Page-level components
│   │   ├── routes/                 # Route definitions
│   │   ├── services/               # Business logic / API layer
│   │   ├── store/                  # State management (Redux)
│   │   ├── styles/                 # Global styles / Tailwind
│   │   ├── utils/                  # Helper functions
│   │   ├── App.jsx                 # Root component
│   │   └── main.jsx                # Entry point
│   ├── index.html
│   └── vite.config.js
│
├── server/                         # Node.js / Express backend
│   ├── config/                    # Configurations (DB, AWS, etc.)
│   ├── controllers/               # Route controllers
│   │   ├── admin/
│   │   ├── auth/
│   │   ├── instructor/
│   │   ├── public/
│   │   ├── students/
│   │   └── upload/
│   ├── cron/                      # Scheduled jobs (e.g., escrow release)
│   ├── middlewares/               # Auth, error handling, logging
│   ├── models/                    # Mongoose schemas
│   ├── routes/                    # API route definitions
│   ├── services/                  # Business logic layer
│   ├── socket/                    # WebSocket (chat, realtime)
│   ├── utils/                     # Helpers (tokens, email, logging)
│   ├── uploads/                   # Uploaded files
│   ├── app.js                     # Express app setup
│   └── server.js                  # Server entry point
│
├── package.json                   # Root dependencies
├── LICENSE
└── README.md
```

---

##  User Roles

| Role | Description |
|---|---|
| **Student** | Browse, purchase, and learn from courses |
| **Instructor** | Create and manage courses, interact with students |
| **Admin** | Oversee platform operations, users, and revenue |

---

##  Scripts

### Backend (`server/`)
| Command | Description |
|---|---|
| `npm run dev` | Start server in development mode with nodemon |
| `npm start` | Start server in production mode |

### Frontend (`client/`)
| Command | Description |
|---|---|
| `npm run dev` | Start Vite dev server |
| `npm run build` | Build for production |
| `npm run preview` | Preview the production build. |

---

## 📄 License

This project is licensed under the [MIT License](LICENSE).

---

##  Author

**Brito-Reji**  
GitHub: [@Brito-Reji](https://github.com/Brito-Reji)

---

> *Ikigai (生き甲斐) — Japanese concept meaning "reason for being." Find yours through learning.*
