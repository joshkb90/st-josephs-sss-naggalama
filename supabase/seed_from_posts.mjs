import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const posts = JSON.parse(fs.readFileSync(path.join(root, "content/posts.json"), "utf8")).posts;
const sql = [];
const quote = (value) => value == null ? "NULL" : "'" + String(value).replace(/'/g, "''") + "'";
const decode = (s) => String(s || "").replace(/&(#x[\da-f]+|#\d+|amp|lt|gt|quot|apos|nbsp|rsquo|lsquo|rdquo|ldquo|ndash|mdash|hellip);/gi, (m, e) => {
  const named = { amp:"&", lt:"<", gt:">", quot:'"', apos:"'", nbsp:" ", rsquo:"’", lsquo:"‘", rdquo:"”", ldquo:"“", ndash:"–", mdash:"—", hellip:"…" };
  if (e[0] === "#") return String.fromCodePoint(e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10));
  return named[e.toLowerCase()] || m;
});
function excerpt(text, n = 300) {
  const clean = String(text || "").replace(/\[\[IMG:[^\]]*\]\]/g, "").replace(/\((https?:\/\/[^)]+)\)/g, "").replace(/\*+/g, "").replace(/_/g, "").replace(/\s+/g, " ").trim();
  return clean.length > n ? clean.slice(0, n).replace(/\s+\S*$/, "") + "…" : clean;
}
sql.push("-- Generated from the existing site's verified content/posts.json and article pages.");
sql.push("-- Run after schema.sql. Re-running refreshes only the original public articles.", "");
for (const post of posts) {
  const pagePath = path.join(root, "articles", post.slug + ".html");
  const page = fs.readFileSync(pagePath, "utf8");
  const bodyMatch = page.match(/<article class="article-body">([\s\S]*?)<\/article>/i);
  if (!bodyMatch) throw new Error(`Could not find the article body for ${post.slug}`);
  const body = bodyMatch[1].replace(/\.\.\/assets\//g, "assets/").trim();
  const image = page.match(/<img class="article-hero-img" src="\.\.\/([^\"]+)"/i);
  const featured = image ? image[1] : null;
  const title = decode(post.title || excerpt(post.text, 120));
  const category = (post.cats || []).find((c) => c.name !== "Uncategorized")?.name || "Uncategorized";
  const publishedAt = new Date(post.date).toISOString().replace("T", " ").replace("Z", "+00");
  sql.push(`INSERT INTO public.articles (slug,title,content,excerpt,category,featured_image_url,author_name,status,published_at,created_at,updated_at) VALUES (${[
    post.slug, title, body, excerpt(post.text), category, featured, "Andrew Kutesakwe", "published", publishedAt, publishedAt, publishedAt
  ].map(quote).join(",")}) ON CONFLICT (slug) DO UPDATE SET title=EXCLUDED.title,content=EXCLUDED.content,excerpt=EXCLUDED.excerpt,category=EXCLUDED.category,featured_image_url=EXCLUDED.featured_image_url,author_name=EXCLUDED.author_name,status='published',published_at=EXCLUDED.published_at;`);
}

const albums = [
  ["st-josephs-day", "St. Joseph's Day", "Patron Saint's Day celebrations and the Bishop's visit."],
  ["dormitories", "Dormitories & Campus", "Boarding facilities and new dormitory commissioning."],
  ["sports", "Sports & Games", "Inter-house sports, athletics and trophy celebrations."],
  ["debate-innovation", "Debate & Innovation", "Debate championships, robotics and STEM activities."],
  ["faith", "Faith & Celebrations", "Masses, blessings and religious celebrations."],
  ["campus", "Campus & Learning", "Campus views, library and ICT learning."]
];
sql.push("", "-- Public albums are ready for photographs uploaded from Admin → Gallery.");
albums.forEach(([slug, name, description], i) => {
  sql.push(`INSERT INTO public.gallery_albums (slug,name,description,is_published,sort_order) VALUES (${[slug,name,description].map(quote).join(",")},true,${i}) ON CONFLICT (slug) DO NOTHING;`);
});
sql.push("", "-- The database now controls whether these legacy static news cards remain as fallback.");
sql.push("INSERT INTO public.site_settings (key,value) VALUES ('content_migrated','{\"articles\":true}'::jsonb) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value,updated_at=now();");
fs.writeFileSync(path.join(root, "supabase/seed.sql"), sql.join("\n") + "\n", "utf8");
console.log(`Wrote supabase/seed.sql with ${posts.length} verified articles and ${albums.length} albums.`);
