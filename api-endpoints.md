# DocFlow — API Endpoints Reference

## Overview

All endpoints are prefixed with `/api`. All protected routes require a valid JWT sent as an httpOnly cookie (verified by auth middleware). Responses follow a consistent shape.

## Response Format

```json
// Success
{ "data": { ... }, "syncing": false }

// Success with pending sync (DB write queued)
{ "data": { ... }, "syncing": true }

// Error
{ "error": "Human-readable message", "code": "ERROR_CODE" }
```

## Authentication

| Method | Endpoint | Auth | Description |
|--------|----------|------|-------------|
| GET | `/api/auth/google` | No | Redirects to Google OAuth consent screen |
| GET | `/api/auth/google/callback` | No | Handles OAuth callback, creates session, redirects to frontend |
| GET | `/api/auth/me` | Yes | Returns current user info (or 401 if no session) |
| POST | `/api/auth/logout` | Yes | Clears session cookie |

### GET /api/auth/me
```json
// 200
{
  "data": {
    "id": "uuid",
    "email": "user@gmail.com",
    "name": "Ahmed",
    "avatar_url": "https://..."
  }
}

// 401
{ "error": "Not authenticated", "code": "UNAUTHENTICATED" }
```

## Folders

| Method | Endpoint | Auth | Description |
|--------|----------|------|-------------|
| GET | `/api/folders` | Yes | List folders (query: parent_id) |
| GET | `/api/folders/:id` | Yes | Get single folder details |
| GET | `/api/folders/:id/contents` | Yes | List folder's children (subfolders + files with tags) |
| GET | `/api/folders/:id/breadcrumbs` | Yes | Get path from root to this folder |
| POST | `/api/folders` | Yes | Create a new folder |
| PATCH | `/api/folders/:id` | Yes | Update folder (rename) |
| DELETE | `/api/folders/:id` | Yes | Delete folder and all contents |

### GET /api/folders?parent_id=:id
Returns subfolders of a given parent. Use `parent_id=root` or omit for root-level folders.
```json
{
  "data": [
    { "id": "uuid", "name": "Tax Documents", "parent_id": "uuid", "created_at": "..." },
    { "id": "uuid", "name": "Invoices", "parent_id": "uuid", "created_at": "..." }
  ]
}
```

### GET /api/folders/:id/contents
Primary navigation endpoint. Returns subfolders + files with tags for a folder.
```json
{
  "data": {
    "folder": { "id": "uuid", "name": "Tax Documents", "parent_id": "uuid" },
    "subfolders": [
      { "id": "uuid", "name": "2024", "parent_id": "uuid" }
    ],
    "files": [
      {
        "id": "uuid",
        "name": "invoice.pdf",
        "mime_type": "application/pdf",
        "size": 204800,
        "modified_at": "2025-01-15T...",
        "tags": [
          { "id": "uuid", "name": "tax", "color": "#EF4444" }
        ]
      }
    ]
  }
}
```

### GET /api/folders/:id/breadcrumbs
```json
{
  "data": [
    { "id": "uuid", "name": "DocFlow" },
    { "id": "uuid", "name": "Tax Documents" },
    { "id": "uuid", "name": "2024" }
  ]
}
```

### POST /api/folders
```json
// Request
{ "name": "Tax Documents", "parent_id": "uuid-of-parent" }

// Response 201
{ "data": { "id": "uuid", "name": "Tax Documents", "parent_id": "uuid", "created_at": "..." } }
```

### PATCH /api/folders/:id
```json
// Request
{ "name": "New Folder Name" }

// Response 200
{ "data": { "id": "uuid", "name": "New Folder Name", "updated_at": "..." } }
```

### DELETE /api/folders/:id
```json
// Response 200
{ "data": { "deleted": true, "id": "uuid" } }
```

## Files

| Method | Endpoint | Auth | Description |
|--------|----------|------|-------------|
| POST | `/api/files/upload` | Yes | Upload a file (multipart form) |
| GET | `/api/files/:id` | Yes | Get file details with tags |
| PATCH | `/api/files/:id` | Yes | Update file (rename) |
| PATCH | `/api/files/:id/move` | Yes | Move file to different folder |
| DELETE | `/api/files/:id` | Yes | Delete file |
| GET | `/api/files/:id/preview` | Yes | Stream file content for preview |
| GET | `/api/files/:id/download` | Yes | Stream file content for download |

### POST /api/files/upload
```
Content-Type: multipart/form-data
Fields:
  - file: the file binary
  - folder_id: UUID of target folder
```
```json
// Response 201
{
  "data": {
    "id": "uuid",
    "name": "invoice.pdf",
    "mime_type": "application/pdf",
    "size": 204800,
    "folder_id": "uuid",
    "created_at": "..."
  }
}
```

### PATCH /api/files/:id
```json
// Request
{ "name": "invoice-2024.pdf" }

// Response 200
{ "data": { "id": "uuid", "name": "invoice-2024.pdf", "modified_at": "..." } }
```

### PATCH /api/files/:id/move
```json
// Request
{ "target_folder_id": "uuid-of-destination-folder" }

// Response 200
{ "data": { "id": "uuid", "folder_id": "uuid-new", "modified_at": "..." } }
```

### GET /api/files/:id/preview
Returns raw file bytes with appropriate Content-Type header. Streamed from Drive through backend.

### GET /api/files/:id/download
Returns raw file bytes with `Content-Disposition: attachment` header to trigger browser download. Streamed.

## Tags

| Method | Endpoint | Auth | Description |
|--------|----------|------|-------------|
| GET | `/api/tags` | Yes | List all user's tags |
| POST | `/api/tags` | Yes | Create a new tag |
| PATCH | `/api/tags/:id` | Yes | Update tag (rename, color) |
| DELETE | `/api/tags/:id` | Yes | Delete tag (removes from all files) |
| POST | `/api/files/:fileId/tags` | Yes | Assign tag(s) to a file |
| DELETE | `/api/files/:fileId/tags/:tagId` | Yes | Remove a tag from a file |

### GET /api/tags
```json
{
  "data": [
    { "id": "uuid", "name": "invoice", "color": "#EF4444" },
    { "id": "uuid", "name": "tax", "color": "#3B82F6" },
    { "id": "uuid", "name": "2024", "color": "#6B7280" }
  ]
}
```

### POST /api/tags
```json
// Request
{ "name": "invoice", "color": "#EF4444" }

// Response 201
{ "data": { "id": "uuid", "name": "invoice", "color": "#EF4444" } }
```

### PATCH /api/tags/:id
```json
// Request (any combination)
{ "name": "receipts", "color": "#10B981" }

// Response 200
{ "data": { "id": "uuid", "name": "receipts", "color": "#10B981" } }
```

### POST /api/files/:fileId/tags
```json
// Request
{ "tag_ids": ["uuid-1", "uuid-2"] }

// Response 200
{ "data": { "file_id": "uuid", "tags": [...updated tag list...] } }
```

### DELETE /api/files/:fileId/tags/:tagId
```json
// Response 200
{ "data": { "removed": true, "file_id": "uuid", "tag_id": "uuid" } }
```

## Search

| Method | Endpoint | Auth | Description |
|--------|----------|------|-------------|
| GET | `/api/search` | Yes | Search files with filters |

### GET /api/search
Query parameters:
- `q` (string) — search term for file name (optional)
- `tags` (string) — comma-separated tag IDs for AND filtering (optional)
- `folder_id` (string) — scope search to a specific folder (optional, omit for global)
- `type` (string) — mime type filter: "image", "pdf", "document" (optional)
- `sort` (string) — "name", "created_at", "modified_at", "size" (default: "name")
- `order` (string) — "asc" or "desc" (default: "asc")
- `page` (int) — page number (default: 1)
- `limit` (int) — results per page (default: 20, max: 100)

```
GET /api/search?q=invoice&tags=uuid1,uuid2&sort=modified_at&order=desc
```

```json
{
  "data": {
    "files": [
      {
        "id": "uuid",
        "name": "invoice-2024.pdf",
        "mime_type": "application/pdf",
        "size": 204800,
        "folder_id": "uuid",
        "folder_path": "DocFlow / Tax Documents / 2024",
        "modified_at": "...",
        "tags": [
          { "id": "uuid", "name": "invoice", "color": "#EF4444" },
          { "id": "uuid", "name": "2024", "color": "#6B7280" }
        ]
      }
    ],
    "pagination": {
      "page": 1,
      "limit": 20,
      "total": 45,
      "total_pages": 3
    }
  }
}
```

## Smart Collections (Phase 2)

| Method | Endpoint | Auth | Description |
|--------|----------|------|-------------|
| GET | `/api/collections/recent` | Yes | Recently added files (last 20) |
| GET | `/api/collections/untagged` | Yes | Files with no tags |
| GET | `/api/collections/images` | Yes | All image files |
| GET | `/api/collections/pdfs` | Yes | All PDF files |

These are just convenience endpoints wrapping predefined search queries. They return the same response shape as `/api/search`.
