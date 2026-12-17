# MyTube – Personal Video Library Platform

A YouTube-inspired personal video library and streaming platform hosted on GitHub Pages, backed by FastAPI, GitHub REST API JSON persistence, and a Telegram Bot.

## Features

- **YouTube-Inspired Dark Theme**: Responsive navigation bar, collapsible sidebar, category chips, and video card grid (`index.html`).
- **Multi-Source Video Playback (`watch.html`)**: Supports YouTube (IFrame Player API), Google Drive preview embeds, Direct MP4/WebM/Ogg (HTML5 video), and Vimeo embeds, with unified playback controls, speed selector, fullscreen, Next Video, and Autoplay toggle.
- **Smart Recommendation Engine**: Modular `Score = 5C + 3T + 2H + R` algorithm combining category match (`C`), matching tags (`T`), user watch-history/likes interest (`H`), and recency (`R`).
- **User Library (`LocalStorage`)**: Watch history, Watch Later, Liked Videos, search history, and autoplay preference.
- **Authenticated Admin Dashboard (`admin.html`)**: JWT login, URL platform detection & duplicate checks, metadata fetching, live video preview, CRUD management, and custom category management.
- **Telegram Bot (`backend/bot.py`)**: Restricted to authorized Telegram user IDs; supports `/start`, `/help`, `/add`, `/list`, `/search`, `/categories`, and `/delete` sharing the same backend logic.
- **GitHub Synchronization (`backend/app/github_repo.py`)**: Reads and commits `data/videos.json` and `data/categories.json` via the GitHub Contents API with rate-limit checks and optimistic `sha` conflict retries.

## Project Structure

```text
MyTube/
├── index.html
├── watch.html
├── admin.html
├── assets/
│   ├── css/
│   │   └── styles.css
│   ├── images/
│   └── js/
│       ├── admin.js
│       ├── config.js
│       ├── data-service.js
│       ├── home.js
│       ├── recommendations.js
│       ├── storage.js
│       ├── ui.js
│       ├── url-parser.js
│       └── watch.js
├── data/
│   ├── categories.json
│   └── videos.json
├── backend/
│   ├── app/
│   │   ├── __init__.py
│   │   ├── auth.py
│   │   ├── github_repo.py
│   │   ├── main.py
│   │   ├── schemas.py
│   │   └── video_service.py
│   ├── tests/
│   │   └── test_api_and_services.py
│   ├── bot.py
│   ├── requirements.txt
│   └── .env.example
├── .gitignore
└── README.md
```

## Local Development Setup

### 1. Backend & Virtual Environment
```powershell
cd C:\Users\SAI\MyTube\backend
python -m venv venv
.\venv\Scripts\Activate.ps1
pip install -r requirements.txt
Copy-Item .env.example .env
```

Generate a salted admin password hash and place it in `backend/.env` as `ADMIN_PASSWORD_HASH`:
```powershell
python -m app.auth
```

Run the FastAPI server:
```powershell
uvicorn app.main:app --reload --port 8000
```

Run the Telegram Bot (in a separate terminal):
```powershell
cd C:\Users\SAI\MyTube\backend
.\venv\Scripts\python.exe bot.py
```

### 2. Frontend Static Server
Serve the project root over HTTP (required for `fetch('data/videos.json')`):
```powershell
cd C:\Users\SAI\MyTube
python -m http.server 5500
```
Open `http://127.0.0.1:5500/index.html` (and `admin.html` for management).

### 3. Run Automated Tests
```powershell
cd C:\Users\SAI\MyTube\backend
.\venv\Scripts\python.exe -m pytest -v
```

## Deployment Guide

1. **Frontend (GitHub Pages)**:
   - Push the repository to GitHub (`.gitignore` excludes `backend/.env` and `backend/venv/`).
   - Enable GitHub Pages from the `main` branch (`/ (root)`).
   - Optionally set `DEFAULT_PROD_API_URL` in `assets/js/config.js` or enter your backend URL directly in `admin.html`.
2. **Backend (Render / Railway / Fly.io)**:
   - Deploy `backend/` with start command `uvicorn app.main:app --host 0.0.0.0 --port $PORT`.
   - Set environment variables from `backend/.env.example`, including `CORS_ORIGINS=https://<your-username>.github.io` and a fine-grained GitHub PAT with `Contents: Read and write` scoped only to your `MyTube` repository.
3. **Telegram Bot Worker**:
   - Run `python bot.py` as a background worker service with `TELEGRAM_BOT_TOKEN`, `TELEGRAM_AUTHORIZED_USER_IDS`, and GitHub credentials configured.
