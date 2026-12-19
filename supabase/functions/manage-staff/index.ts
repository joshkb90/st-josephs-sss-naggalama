import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const json = (status: number, body: Record<string, unknown>, headers: HeadersInit = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store", ...headers } });
const roles = new Set(["super_admin", "editor", "teacher", "viewer"]);

Deno.serve(async (req: Request) => {
  const origin = req.headers.get("origin") || "";
  const allowedOrigins = (Deno.env.get("ALLOWED_ORIGINS") || "").split(",").map((v) => v.trim()).filter(Boolean);
  if (!origin || !allowedOrigins.includes(origin)) return json(403, { error: "This website is not allowed to manage staff." });
  const cors = { "access-control-allow-origin": origin, "access-control-allow-headers": "authorization, apikey, content-type, x-client-info", "access-control-allow-methods": "POST, OPTIONS", "vary": "Origin" };
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json(405, { error: "Method not allowed." }, cors);

  const authorization = req.headers.get("authorization") || "";
  const token = authorization.match(/^Bearer\s+(.+)$/i)?.[1];
  const url = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!token || !url || !anonKey || !serviceKey) return json(401, { error: "Please sign in with an administrator account." }, cors);

  try {
    const authClient = createClient(url, anonKey, { global: { headers: { Authorization: `Bearer ${token}` } }, auth: { persistSession: false, autoRefreshToken: false } });
    const { data: authData, error: authError } = await authClient.auth.getUser(token);
    if (authError || !authData.user) return json(401, { error: "Your session has expired. Please sign in again." }, cors);
    const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data: actor, error: actorError } = await admin.from("profiles").select("id,email,role,is_active").eq("id", authData.user.id).single();
    if (actorError || !actor?.is_active || actor.role !== "super_admin") return json(403, { error: "Only an active Super Administrator can manage staff accounts." }, cors);
    const body = await req.json();

    if (body.action === "invite") {
      const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
      const displayName = typeof body.display_name === "string" ? body.display_name.trim() : "";
      const role = typeof body.role === "string" ? body.role : "";
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254 || displayName.length < 2 || displayName.length > 100 || !roles.has(role)) {
        return json(400, { error: "Enter a valid email, name and staff role." }, cors);
      }
      const siteUrl = Deno.env.get("SITE_URL") || origin;
      if (!allowedOrigins.includes(siteUrl)) return json(500, { error: "SITE_URL must be included in ALLOWED_ORIGINS." }, cors);
      const redirectTo = new URL("admin/activate.html", siteUrl + "/").toString();
      const { data, error } = await admin.auth.admin.inviteUserByEmail(email, { data: { display_name: displayName }, redirectTo });
      if (error || !data.user) throw error || new Error("The invitation could not be created.");
      const { error: profileError } = await admin.from("profiles").upsert({ id: data.user.id, email, display_name: displayName, role, is_active: true });
      if (profileError) throw profileError;
      await admin.from("activity_logs").insert({ actor_id: actor.id, actor_email: actor.email, action: "invite_staff", entity: "profile", entity_id: data.user.id, details: { role } });
      return json(201, { ok: true, message: "Invitation sent." }, cors);
    }

    if (body.action === "set_active") {
      const id = typeof body.id === "string" ? body.id : "";
      const isActive = body.is_active === true;
      if (!/^[0-9a-f-]{36}$/i.test(id) || id === actor.id && !isActive) return json(400, { error: "Choose a different staff account to deactivate." }, cors);
      const { data: target, error: targetError } = await admin.from("profiles").select("id,email,role").eq("id", id).single();
      if (targetError || !target) return json(404, { error: "Staff account not found." }, cors);
      const { error: authUpdateError } = await admin.auth.admin.updateUserById(id, { ban_duration: isActive ? "none" : "876000h" });
      if (authUpdateError) throw authUpdateError;
      const { error: profileUpdateError } = await admin.from("profiles").update({ is_active: isActive }).eq("id", id);
      if (profileUpdateError) throw profileUpdateError;
      await admin.from("activity_logs").insert({ actor_id: actor.id, actor_email: actor.email, action: isActive ? "activate_staff" : "deactivate_staff", entity: "profile", entity_id: id, details: { role: target.role } });
      return json(200, { ok: true, message: isActive ? "Staff account activated." : "Staff account deactivated." }, cors);
    }
    return json(400, { error: "Unknown staff management action." }, cors);
  } catch (error) {
    console.error("Staff management failed", error);
    return json(500, { error: "The staff account could not be updated. Check that the email is not already registered." }, cors);
  }
});
