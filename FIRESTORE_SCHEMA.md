# Firestore Schema — St. Joseph's SSS Naggalama

Updated: 2026-12-19. Authoritative field validation is in `firestore.rules`.

| Collection | Purpose | Key fields / access |
| --- | --- | --- |
| `articles` | News articles and workflow | title, slug, excerpt, content, category, featured_image_url, author_id, author_name, status, is_published, created_at, updated_at, submitted_at, published_at. Public read only when `status == 'published'`. Editors edit eligible drafts/submit; Admins approve/publish; Owners have full authority. Client author UID/name/creation time are protected; `author_name` derives from the active profile at creation. |
| `article_revisions` | Content revision history | article_id, title, content, edited_by, created_at. Staff roles may review editorial revisions. |
| `gallery` | Cloudinary image records | public_id, format, asset_id, title, caption, description, album_id, uploaded_by, status, is_published, sort_order, timestamps, consent fields, `cleanup_public_id` (Worker only). Public read only published+is_published. Direct client creation/deletion is denied. Worker verifies Cloudinary identity and owns create/replace/delete; Editors edit eligible own drafts/submit, Admins review/publish, Owners have full authority. |
| `gallery_asset_registry` | Trusted Cloudinary asset lifecycle and uniqueness | asset_id (document ID and field), public_id, owner_uid, gallery_id, status (`active`/`deleting`/`retired`/`shared`), previous_status, cleanup_complete, created_at, updated_at. Worker/service-account only; clients have no access. Prevents reuse, serializes cleanup and retries detached assets. |
| `gallery_albums` | Gallery albums | name, slug, description, created_by, updated_by, status, is_published, sort_order, created_at, updated_at, submitted_at, published_at. Public read published; Editors create/edit eligible drafts and submit; Admins review/approve/publish; Owners have full authority. |
| `announcements` | Site notice bar | title, body, kind, created_by, updated_by, status, is_published, starts_at, expires_at, created_at, updated_at, submitted_at, published_at. Public read published; Editors create/edit eligible drafts and submit; Admins review/approve/publish; Owners have full authority. |
| `teachers` | Staff profiles + roles | uid, email, display_name, role (`owner`/`admin`/`editor`), is_active, timestamps. Staff can read their own profile; owner/admin can list staff. Client creation, role changes and deletion are denied; Worker service account performs staff operations. |
| `platform_state/ownership` | Singleton ownership authority | owner_uid, version, updated_at, last_transfer_id. The current active Owner can read; clients cannot write. Worker checks it on every Owner request. |
| `platform_state/owner_bootstrap` | Permanent bootstrap marker | owner_uid, completed, completed_at. Server-side bootstrap creates once; all client access is denied. |
| `platform_state/ownership_transfer` | Pending/completed transfer and claim repair status | transfer_id, status, initiating_owner_uid, recipient_uid, timestamps, previous_claim_synced. Server-side Worker only. |
| `enquiries` | Private contact enquiries | name, email, phone, topic, message, status, created_at (+ assigned_to, internal_notes, updated_at). Client create disabled; Worker is sole writer. Owner/admin read, update and delete. |
| `site_settings` | Public site settings | docs `contact`, `socials`, `footer`, `homepage`, `announcement`; `{ value, updated_by, updated_at }`. Public read; owner/admin write. |
| `approval_comments` | Review/moderation activity | article_id or photo_id, actor_id, action, note, previous_status, created_at. |
| `audit_logs` | Authoritative activity log | actor_uid, actor_role, action, entity, entity_id, allowlisted details, created_at. Owner/admin read; all client writes denied. Trusted Worker operations and the local one-time bootstrap CLI create immutable entries after successful operations. |
| `notifications` | Staff notifications | recipient_id, message, href, created_at, read_at. Recipients can read their own and set only a server-time `read_at`; all client creates are denied. No trusted producer is currently implemented. Any future producer must be server-side, validate an active recipient and bounded plain text, and permit internal destinations only. |

Indexes are defined in `firestore.indexes.json`. Queries were written to avoid
extra composite indexes; existing indexes remain available for deployments.
