import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const json = (status: number, body: Record<string, unknown>, headers: HeadersInit = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store", ...headers } });

Deno.serve(async (req: Request) => {
  const origin = req.headers.get("origin") || "";
  const allowedOrigins = (Deno.env.get("ALLOWED_ORIGINS") || "").split(",").map((v) => v.trim()).filter(Boolean);
  if (!origin || !allowedOrigins.includes(origin)) return json(403, { error: "This website is not allowed to submit enquiries." });
  const cors = { "access-control-allow-origin": origin, "access-control-allow-headers": "authorization, apikey, content-type, x-client-info", "access-control-allow-methods": "POST, OPTIONS", "vary": "Origin" };
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json(405, { error: "Method not allowed." }, cors);
  const contentLength = Number(req.headers.get("content-length") || 0);
  if (contentLength > 12000) return json(413, { error: "The enquiry is too large." }, cors);

  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return json(400, { error: "Please check the form and try again." }, cors); }
  const name = typeof body.name === "string" ? body.name.trim() : "";
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const phone = typeof body.phone === "string" ? body.phone.trim() : "";
  const topic = typeof body.topic === "string" ? body.topic.trim() : "";
  const message = typeof body.message === "string" ? body.message.trim() : "";
  // Quietly accept, but never store, submissions that fill the hidden honeypot.
  if (typeof body.website === "string" && body.website.trim()) return json(200, { ok: true }, cors);
  if (name.length < 2 || name.length > 100 || topic.length < 1 || topic.length > 100 || message.length < 5 || message.length > 4000 || phone.length > 40) {
    return json(400, { error: "Please check the name, topic and message fields." }, cors);
  }
  if (email && (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) return json(400, { error: "Enter a valid email address or leave it blank." }, cors);

  const url = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const secret = Deno.env.get("ENQUIRY_RATE_LIMIT_SECRET");
  if (!url || !serviceKey || !secret) return json(503, { error: "The enquiry service is not ready. Please contact the school by phone or email." }, cors);

  try {
    const forwarded = req.headers.get("cf-connecting-ip") || req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
    const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    const digest = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(forwarded));
    const ipHash = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
    const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data: allowed, error: limitError } = await admin.rpc("consume_enquiry_rate_limit", { p_ip_hash: ipHash });
    if (limitError) throw limitError;
    if (!allowed) return json(429, { error: "Too many enquiries were sent from this connection. Please try again later." }, cors);
    const { error } = await admin.from("enquiries").insert({ name, email: email || null, phone: phone || null, topic, message });
    if (error) throw error;
    return json(201, { ok: true }, cors);
  } catch (error) {
    console.error("Enquiry submission failed", error);
    return json(500, { error: "We could not save your enquiry. Please try again or contact the school directly." }, cors);
  }
});
