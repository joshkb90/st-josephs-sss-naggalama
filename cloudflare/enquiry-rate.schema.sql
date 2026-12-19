-- SEC-02 durable enquiry rate limiting (Cloudflare D1, free tier).
-- Apply once after creating the D1 database:
--   wrangler d1 execute naggalama-enquiries --file enquiry-rate.schema.sql
-- One row per (hashed IP, hourly window); the Worker increments atomically.

CREATE TABLE IF NOT EXISTS enquiry_rate_limits (
  bucket TEXT PRIMARY KEY,
  hits INTEGER NOT NULL,
  window_start INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_enquiry_rate_window
  ON enquiry_rate_limits (window_start);
