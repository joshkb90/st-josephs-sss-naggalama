# Firestore Schema — St. Joseph's SSS Naggalama

Updated: 2026-12-18. Authoritative field validation is in `firestore.rules`.

| Collection | Purpose | Key fields / access |
| --- | --- | --- |
| `articles` | News articles and workflow | title, slug, excerpt, content, category, featured_image_url, author_id, author_name, status, is_published, created_at, updated_at, submitted_at, published_at. Public read only when `status == 'published'`. Teachers manage own drafts/submissions; admins moderate/publish. |
| `article_revisions` | Content revision history | article_id, title, content, edited_by, created_at. Admin or owning author. |
| `gallery` | Cloudinary image records | public_id, format, asset_id, title, caption, description, album_id, uploaded_by, status, is_published, sort_order, timestamps, consent fields, `cleanup_public_id` (Worker only). Public read only published+is_published. Client deletes denied; Worker-only deletion/cleanup. |
| `gallery_albums` | Gallery albums | name, slug, description, created_by, updated_by, is_published, sort_order, timestamps. |
| `announcements` | Site notice bar | title, body, kind, created_by, updated_by, is_published, starts_at, expires_at, timestamps. |
| `teachers` | Staff profiles + roles | uid, email, display_name, role (`admin`/`teacher`), is_active, timestamps. Self read; admin list/manage; Worker creates/manages via service account. |
| `enquiries` | Private contact enquiries | name, email, phone, topic, message, status, created_at (+ admin-only assigned_to, internal_notes, updated_at). Client create disabled; Worker is sole writer. Admin-only read/update/delete. |
| `site_settings` | Public site settings | docs `contact`, `socials`, `footer`, `homepage`, `announcement`; `{ value, updated_by, updated_at }`. Public read; admin write. |
| `approval_comments` | Review/moderation activity | article_id or photo_id, actor_id, action, note, previous_status, created_at. |
| `audit_logs` | Portal/Worker activity log | actor_uid, action, entity, entity_id, details, created_at. Admin read; staff/Worker create; immutable. |
| `notifications` | Staff notifications | recipient_id, read_at, message, href, created_at. Own read/update; admin manage. |

Indexes are defined in `firestore.indexes.json`. Queries were written to avoid
extra composite indexes; existing indexes remain available for deployments.
