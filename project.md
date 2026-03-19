# DocFlow — Project Overview

## What is DocFlow?

DocFlow is a web-based document management application that provides a structured organization layer on top of Google Drive. It uses Google Drive as the storage backend while adding tagging, search, and metadata capabilities through a relational database.

**Think of it as:** a smart filing cabinet that sits on top of your Google Drive — you get folders and files stored in Drive, but with powerful tagging, filtering, and search that Drive alone can't provide.

## What DocFlow IS

- A structured document management layer built on top of Google Drive
- A tagging and metadata system for organizing files
- A search and filtering engine across your document library
- A single-user (initially) personal document organizer

## What DocFlow is NOT

- A Google Drive replacement or clone
- A cloud storage provider
- A collaboration tool (Phase 1)
- A file sharing platform (Phase 1)
- A manager for files outside its dedicated app folder

## System Architecture

```
React Frontend (Vite)
        │
        ▼
Express Backend API (MVC pattern)
        │
        ├──► Supabase PostgreSQL (metadata, tags, search index)
        │
        └──► Google Drive API (file storage, the source of truth for files)
```

### Key Architectural Principle

Google Drive is the **source of truth** for file existence and content. The database is the **source of truth** for metadata (tags, organization queries). The app never assumes the DB is perfectly accurate about what exists in Drive, but since all writes go through the app, they stay consistent by design.

## Tech Stack

| Layer      | Technology                    | Purpose                              |
|------------|-------------------------------|--------------------------------------|
| Frontend   | React + Vite                  | UI, navigation, state management     |
| Backend    | Express.js (Node.js)          | API, auth, Drive mediation           |
| Database   | Supabase (PostgreSQL) + Prisma | Metadata, tags, search, sync jobs   |
| Storage    | Google Drive API              | Actual file/folder storage           |
| Auth       | Google OAuth 2.0              | User authentication + Drive access   |
| Auth tokens | jsonwebtoken (httpOnly cookie) | Stateless JWT authentication        |

## Project Structure

```
docflow/
├── client/                  ← React app (Vite)
│   ├── src/
│   │   ├── components/      ← Reusable UI components
│   │   ├── pages/           ← Route-level page components
│   │   ├── hooks/           ← Custom React hooks
│   │   ├── services/        ← API call functions
│   │   └── App.jsx
│   ├── package.json
│   └── vite.config.js
│
├── server/                  ← Express app (MVC)
│   ├── prisma/
│   │   └── schema.prisma    ← Prisma schema (models + DB connection)
│   ├── src/
│   │   ├── controllers/     ← Route handlers (C in MVC)
│   │   ├── models/          ← Prisma client queries (M in MVC)
│   │   ├── routes/          ← Route definitions
│   │   ├── services/        ← DriveSync, Google Drive wrapper
│   │   ├── middleware/      ← Auth, error handling
│   │   ├── config/          ← Prisma client instance, OAuth config
│   │   └── app.js
│   └── package.json
│
├── .env                     ← Shared environment variables
├── .gitignore
└── README.md
```

## Build Order

**Phase 1: Backend first**
1. Project setup, DB migrations
2. Auth flow (OAuth + sessions)
3. Folder CRUD endpoints
4. File CRUD endpoints (upload, rename, move, delete)
5. Tags endpoints
6. Search endpoint
7. DriveSync service + retry worker
8. Test everything with Postman

**Phase 2: Frontend**
9. Auth pages (login, callback)
10. Layout (sidebar, main area)
11. Folder navigation
12. File list + preview panel
13. Upload flow
14. Tag management
15. Search UI

## Development Setup

```bash
# Terminal 1 — Backend
cd server && npm run dev    # Express on port 5000

# Terminal 2 — Frontend
cd client && npm run dev    # Vite on port 5173 (proxies /api to 5000)
```

Vite proxy config (client/vite.config.js):
```javascript
export default {
  server: {
    proxy: {
      '/api': 'http://localhost:5000'
    }
  }
}
```

## Key Design Decisions

| Decision | Choice | Rationale |
|----------|--------|-----------|
| Storage backend | Google Drive | Free storage, user owns their data, no hosting costs for files |
| Why a DB at all? | Tags + search + filtering | Drive API can't do cross-folder tag queries or fast filtered search |
| Folder model | Adjacency list (parent_id) | Simple, one-row update on move, recursive CTE for path building |
| ORM | Prisma | Type-safe DB queries, schema-as-code, auto migrations |
| Sync strategy | Drive-first writes + DB retry queue | Guarantees files exist in Drive; DB catches up via retries |
| Session management | httpOnly cookies | Tokens never exposed to frontend JavaScript |
| File preview | Backend proxy (streaming) | No auth issues, user never interacts with Google directly |
| Monorepo vs separate | Single repo, separate folders | One git history, one PR per feature, shared .env |
| Build order | Backend first, then frontend | Verified API contract before building UI against it |

## Phased Roadmap

### Phase 1 (MVP)
- Google OAuth login
- Folder creation and navigation
- File upload, rename, move, delete
- Tagging system
- Search by name and tags
- File preview and download

### Phase 1.5
- Soft delete (trash)
- Bulk operations (multi-select move/delete)
- Tag colors and customization
- File thumbnails in grid view

### Phase 2
- Smart Collections (Recently Added, Untagged, Images, PDFs)
- Drag-and-drop file moves
- Background sync (Drive changes API polling)
- Deep recursive folder search

### Future
- AI auto-tagging
- OCR text extraction
- Document expiry reminders
- Timeline view
- Sharing between users
- Version history
