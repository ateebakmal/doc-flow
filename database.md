# DocFlow — Database Architecture

## Overview

DocFlow uses Supabase (PostgreSQL) to store metadata, tags, and sync state. The database does NOT store actual file contents — Google Drive handles that. The database serves as a **search and metadata index** that enables tagging, filtering, and fast queries that the Drive API cannot provide.

## Entity Relationship Diagram

```
users
  │
  ├── 1:1 ── google_tokens
  │
  ├── 1:N ── folders ◄── self-referencing (parent_id)
  │              │
  │              └── 1:N ── files
  │                           │
  │                           └── N:M ── tags (via file_tags)
  │
  ├── 1:N ── tags
  │
  └── 1:N ── sync_jobs
```

## Dual ID System

Every folder and file has TWO identifiers:

- **id (UUID)** — your internal primary key, used for all foreign keys, API URLs, and internal references
- **drive_folder_id / drive_file_id** — Google Drive's ID, used exclusively for Drive API calls

```
Your Database                          Google Drive
─────────────────                      ─────────────
id: "a1b2-c3d4"  (internal)
drive_folder_id: "1AbC_xyz" ────────►  id: "1AbC_xyz"
name: "Tax Documents"                  name: "Tax Documents"
parent_id: "e5f6-g7h8" (internal)     parents: ["9ZyX_wvu"]
```

When talking to Drive API: translate internal ID → drive ID.
When storing Drive responses: store drive ID alongside internal ID.

The `(user_id, drive_file_id)` and `(user_id, drive_folder_id)` UNIQUE constraints prevent duplicate DB records for the same Drive resource.

## Complete Schema

```sql
-- ============================================
-- 1. USERS
-- ============================================
CREATE TABLE users (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    email TEXT NOT NULL UNIQUE,
    name TEXT,
    avatar_url TEXT,
    google_sub TEXT NOT NULL UNIQUE,
    created_at TIMESTAMPTZ DEFAULT now(),
    updated_at TIMESTAMPTZ DEFAULT now()
);

-- ============================================
-- 2. GOOGLE TOKENS
-- ============================================
CREATE TABLE google_tokens (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
    refresh_token TEXT NOT NULL,
    access_token TEXT,
    token_expiry TIMESTAMPTZ,
    drive_root_folder_id TEXT,
    created_at TIMESTAMPTZ DEFAULT now(),
    updated_at TIMESTAMPTZ DEFAULT now()
);

-- ============================================
-- 3. FOLDERS
-- ============================================
CREATE TABLE folders (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    drive_folder_id TEXT NOT NULL,
    name TEXT NOT NULL,
    parent_id UUID REFERENCES folders(id) ON DELETE CASCADE,
    is_root BOOLEAN DEFAULT false,
    created_at TIMESTAMPTZ DEFAULT now(),
    updated_at TIMESTAMPTZ DEFAULT now(),
    last_synced_at TIMESTAMPTZ,

    UNIQUE(user_id, drive_folder_id)
);

-- ============================================
-- 4. FILES
-- ============================================
CREATE TABLE files (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    drive_file_id TEXT NOT NULL,
    folder_id UUID NOT NULL REFERENCES folders(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    mime_type TEXT,
    size BIGINT,
    drive_thumbnail_url TEXT,
    created_at TIMESTAMPTZ DEFAULT now(),
    modified_at TIMESTAMPTZ,
    last_synced_at TIMESTAMPTZ,

    UNIQUE(user_id, drive_file_id)
);

-- ============================================
-- 5. TAGS
-- ============================================
CREATE TABLE tags (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    color TEXT DEFAULT '#6B7280',

    UNIQUE(user_id, lower(name))
);

-- ============================================
-- 6. FILE TAGS (junction table)
-- ============================================
CREATE TABLE file_tags (
    file_id UUID NOT NULL REFERENCES files(id) ON DELETE CASCADE,
    tag_id UUID NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
    assigned_at TIMESTAMPTZ DEFAULT now(),

    PRIMARY KEY (file_id, tag_id)
);

-- ============================================
-- 7. SYNC JOBS (retry queue)
-- ============================================
CREATE TABLE sync_jobs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    action TEXT NOT NULL,
    target_table TEXT NOT NULL,
    payload JSONB NOT NULL,
    status TEXT DEFAULT 'pending',
    retries INT DEFAULT 0,
    max_retries INT DEFAULT 5,
    next_retry_at TIMESTAMPTZ DEFAULT now(),
    error_log TEXT,
    created_at TIMESTAMPTZ DEFAULT now()
);

-- ============================================
-- INDEXES
-- ============================================
CREATE INDEX idx_folders_user_parent ON folders(user_id, parent_id);
CREATE INDEX idx_folders_drive_id ON folders(drive_folder_id);
CREATE INDEX idx_files_user_folder ON files(user_id, folder_id);
CREATE INDEX idx_files_drive_id ON files(drive_file_id);
CREATE INDEX idx_files_name ON files(user_id, lower(name));
CREATE INDEX idx_files_mime ON files(user_id, mime_type);
CREATE INDEX idx_files_created ON files(user_id, created_at DESC);
CREATE INDEX idx_tags_user ON tags(user_id);
CREATE INDEX idx_file_tags_file ON file_tags(file_id);
CREATE INDEX idx_file_tags_tag ON file_tags(tag_id);
CREATE INDEX idx_sync_jobs_pending ON sync_jobs(status, next_retry_at)
    WHERE status = 'pending';
```

## Table Details

### users

| Column     | Type         | Purpose                                                    |
|------------|--------------|------------------------------------------------------------|
| id         | UUID (PK)    | Internal identifier for the user                           |
| email      | TEXT, UNIQUE  | Google email, used for display. Can change — not for auth  |
| name       | TEXT         | Google profile name, for UI greeting                       |
| avatar_url | TEXT         | Google profile picture URL                                 |
| google_sub | TEXT, UNIQUE  | Google's permanent user ID from OAuth. Never changes. Used to identify returning users |
| created_at | TIMESTAMPTZ  | When user first signed up                                  |
| updated_at | TIMESTAMPTZ  | When user record was last modified                         |

Root table. Every other table references back to this via user_id.

### google_tokens

| Column               | Type         | Purpose                                                    |
|----------------------|--------------|------------------------------------------------------------|
| id                   | UUID (PK)    | Internal identifier                                        |
| user_id              | UUID (FK, UNIQUE) | One token record per user                             |
| refresh_token        | TEXT         | Long-lived credential to get new access tokens. **MUST be encrypted at application level.** If compromised, attacker can access user's Drive |
| access_token         | TEXT         | Short-lived API key (~1 hour). Included in every Drive API call as `Authorization: Bearer <token>`. Refreshed automatically when expired |
| token_expiry         | TIMESTAMPTZ  | When access_token becomes invalid. Checked before every API call |
| drive_root_folder_id | TEXT         | Drive ID of the app's root folder ("DocFlow"). Created during first-time onboarding. Stored here (not users table) because it's tied to the Drive connection |
| created_at           | TIMESTAMPTZ  | When tokens were first stored                              |
| updated_at           | TIMESTAMPTZ  | When tokens were last refreshed. Useful for debugging      |

**Token lifecycle:**
- access_token expires every ~1 hour → backend silently refreshes using refresh_token
- refresh_token can be revoked by: user removing app access in Google settings, 6 months of inactivity, or Google security policies
- When refresh_token is revoked → user must go through full OAuth flow again

### folders

| Column          | Type         | Purpose                                                    |
|-----------------|--------------|------------------------------------------------------------|
| id              | UUID (PK)    | Internal identifier                                        |
| user_id         | UUID (FK)    | Who owns this folder                                       |
| drive_folder_id | TEXT         | Google Drive's ID. Sent to Drive API when creating files inside this folder |
| name            | TEXT         | Display name ("Tax Documents")                             |
| parent_id       | UUID (FK→self) | Points to parent folder in same table. NULL = root folder. Enables adjacency list tree structure |
| is_root         | BOOLEAN      | True only for the app's root folder. Redundant with parent_id IS NULL but makes queries explicit |
| created_at      | TIMESTAMPTZ  | When folder was created                                    |
| updated_at      | TIMESTAMPTZ  | When folder record was last modified                       |
| last_synced_at  | TIMESTAMPTZ  | Last time this folder's contents were verified against Drive. Used by Layer 2 to avoid redundant API calls |

**Self-referencing FK:** `parent_id → folders.id` with `ON DELETE CASCADE` means deleting a parent folder automatically deletes all descendant folders and (via files.folder_id cascade) all files within them.

**Building breadcrumbs (full path):**
```sql
WITH RECURSIVE path AS (
    SELECT id, name, parent_id, name AS full_path
    FROM folders WHERE id = :target_folder_id

    UNION ALL

    SELECT f.id, f.name, f.parent_id, f.name || '/' || p.full_path
    FROM folders f
    JOIN path p ON f.id = p.parent_id
)
SELECT full_path FROM path WHERE parent_id IS NULL;
```

### files

| Column             | Type         | Purpose                                                    |
|--------------------|--------------|------------------------------------------------------------|
| id                 | UUID (PK)    | Internal identifier                                        |
| user_id            | UUID (FK)    | Who owns this file                                         |
| drive_file_id      | TEXT         | Google Drive's ID. Used for preview/download URLs and Drive API calls |
| folder_id          | UUID (FK)    | Which folder this file lives in. NOT NULL — every file must be in a folder |
| name               | TEXT         | Display name ("invoice-2024.pdf")                          |
| mime_type          | TEXT         | File type ("application/pdf"). Used for Smart Collections and file type icons. Provided by Drive on upload |
| size               | BIGINT       | File size in bytes. Used for display ("2.4 MB")            |
| drive_thumbnail_url| TEXT         | Google-generated preview image URL. Stored to show thumbnails without extra API calls. May expire — frontend falls back to generic icon |
| created_at         | TIMESTAMPTZ  | When file was added to the app                             |
| modified_at        | TIMESTAMPTZ  | When file was last modified. Comes from Drive's modifiedTime |
| last_synced_at     | TIMESTAMPTZ  | Last time metadata was verified against Drive              |

### tags

| Column   | Type         | Purpose                                                    |
|----------|--------------|------------------------------------------------------------|
| id       | UUID (PK)    | Internal identifier                                        |
| user_id  | UUID (FK)    | Who created this tag. Each user has their own tag set      |
| name     | TEXT         | Display name ("invoice", "tax", "2024"). Case-insensitive unique per user via `UNIQUE(user_id, lower(name))` |
| color    | TEXT         | Hex color code ("#EF4444"). Default grey. Used for colored tag chips in UI |

### file_tags

| Column      | Type         | Purpose                                                    |
|-------------|--------------|------------------------------------------------------------|
| file_id     | UUID (FK, PK) | Which file. Part of composite primary key                 |
| tag_id      | UUID (FK, PK) | Which tag. Part of composite primary key                  |
| assigned_at | TIMESTAMPTZ  | When tag was assigned to file                              |

Many-to-many bridge between files and tags. Composite PK `(file_id, tag_id)` prevents duplicate assignments. `ON DELETE CASCADE` on both FKs means deleting a file removes all its tag assignments, and deleting a tag removes it from all files.

### sync_jobs

| Column       | Type         | Purpose                                                    |
|--------------|--------------|------------------------------------------------------------|
| id           | UUID (PK)    | Internal identifier                                        |
| user_id      | UUID (FK)    | Whose operation this is                                    |
| action       | TEXT         | What to do: 'INSERT', 'UPDATE', 'DELETE'                   |
| target_table | TEXT         | Which table: 'files', 'folders'                            |
| payload      | JSONB        | The data to write. JSONB because each action has different shape |
| status       | TEXT         | 'pending', 'completed', 'failed'                           |
| retries      | INT          | How many attempts so far (0, 1, 2...)                      |
| max_retries  | INT          | Give up after this many (default 5)                        |
| next_retry_at| TIMESTAMPTZ  | Don't retry before this time. Increases exponentially with each failure |
| error_log    | TEXT         | What went wrong on last attempt. For debugging             |
| created_at   | TIMESTAMPTZ  | When the job was queued                                    |

Used by the DriveSync retry worker. When Drive write succeeds but DB write fails, a job is created here. Worker processes pending jobs periodically with exponential backoff.

## Cascade Delete Chain

When a folder is deleted, the cascade chain is:

```
DELETE folder
  → child folders deleted (parent_id FK CASCADE)
    → their child folders deleted (recursive)
      → files in those folders deleted (folder_id FK CASCADE)
        → file_tags for those files deleted (file_id FK CASCADE)
    → files in child folders deleted
      → file_tags deleted
  → files in this folder deleted
    → file_tags deleted
```

One DELETE statement cleans up the entire subtree, matching Google Drive's behavior of recursive folder deletion.

## Search Queries

### Folder search (scoped to current folder)
```sql
SELECT f.*, array_agg(t.name) AS tags
FROM files f
LEFT JOIN file_tags ft ON f.id = ft.file_id
LEFT JOIN tags t ON ft.tag_id = t.id
WHERE f.folder_id = :current_folder_id
  AND f.name ILIKE '%' || :search_term || '%'
GROUP BY f.id
ORDER BY f.name;
```

### Global search with tag filtering (AND logic)
```sql
SELECT f.*, array_agg(t2.name) AS tag_names
FROM files f
JOIN file_tags ft ON f.id = ft.file_id
JOIN tags t ON ft.tag_id = t.id
LEFT JOIN file_tags ft2 ON f.id = ft2.file_id
LEFT JOIN tags t2 ON ft2.tag_id = t2.id
WHERE f.user_id = :user_id
  AND t.id IN (:tag_id_1, :tag_id_2)
  AND f.name ILIKE '%' || :search_term || '%'
GROUP BY f.id
HAVING COUNT(DISTINCT t.id) = :number_of_selected_tags
ORDER BY f.modified_at DESC;
```

The `HAVING COUNT = number_of_tags` enforces AND logic — only files matching ALL selected tags are returned.

### Smart Collections (predefined queries, no special tables)
```sql
-- Recently Added
SELECT * FROM files WHERE user_id = :user_id
ORDER BY created_at DESC LIMIT 20;

-- Untagged
SELECT f.* FROM files f
LEFT JOIN file_tags ft ON f.id = ft.file_id
WHERE f.user_id = :user_id AND ft.file_id IS NULL;

-- Images
SELECT * FROM files WHERE user_id = :user_id
AND mime_type LIKE 'image/%';

-- PDFs
SELECT * FROM files WHERE user_id = :user_id
AND mime_type = 'application/pdf';
```
