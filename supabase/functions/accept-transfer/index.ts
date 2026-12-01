import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const ALLOWED_ORIGIN = "https://homelogapp.com";
const cors = {
  "Access-Control-Allow-Origin": ALLOWED_ORIGIN,
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};
const json = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), { status, headers: { ...cors, "Content-Type": "application/json" } });

const BUCKETS = ["property-documents", "documents", "maintenance-photos", "home-item-attachments", "contractor-uploads"];

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: cors });
  const url = Deno.env.get("SUPABASE_URL")!;
  const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const auth = req.headers.get("Authorization");
  if (!auth) return json({ error: "Unauthorized" }, 401);
  const { data: { user } } = await admin.auth.getUser(auth.replace("Bearer ", ""));
  if (!user?.email) return json({ error: "Unauthorized" }, 401);
  const email = user.email.toLowerCase();

  let body: { action?: string; transfer_id?: string } = {};
  try { body = await req.json(); } catch { /* empty */ }

  if (body.action === "list") {
    const { data } = await admin.from("property_transfers")
      .select("id, to_email, to_user_id, created_at, properties(name, address, city)")
      .eq("status", "pending");
    const mine = (data ?? []).filter((t: any) => t.to_user_id === user.id || t.to_email?.toLowerCase() === email);
    return json({ transfers: mine.map((t: any) => ({ id: t.id, created_at: t.created_at, property: t.properties })) });
  }

  if (body.action !== "accept" || !/^[0-9a-f-]{36}$/i.test(body.transfer_id ?? "")) return json({ error: "Bad request" }, 400);
  const { data: t } = await admin.from("property_transfers").select("*").eq("id", body.transfer_id).eq("status", "pending").maybeSingle();
  if (!t || (t.to_user_id !== user.id && t.to_email?.toLowerCase() !== email)) return json({ error: "Transfer not found" }, 404);
  if (t.to_user_id !== user.id) await admin.from("property_transfers").update({ to_user_id: user.id }).eq("id", t.id);

  // Accept as the buyer (the database function checks the recipient)
  const asUser = createClient(url, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: auth } } });
  const { error: accErr } = await asUser.rpc("accept_property_transfer", { p_transfer_id: t.id });
  if (accErr) return json({ error: accErr.message }, 400);

  // Give the buyer their own copy of every file; the seller's Sold copy keeps the originals.
  const pid = t.property_id;
  const done = new Map<string, string>();
  let failed = 0;
  const copy = async (path: string, preferred: string[]): Promise<string | null> => {
    if (!path || path.startsWith("http")) return null;
    if (done.has(path)) return done.get(path)!;
    const dest = `${user.id}/from-previous-owner/${path}`;
    for (const b of [...preferred, ...BUCKETS.filter((x) => !preferred.includes(x))]) {
      const { error } = await admin.storage.from(b).copy(path, dest);
      if (!error || /exists/i.test(error.message)) { done.set(path, dest); return dest; }
    }
    failed++;
    return null;
  };

  const { data: docs } = await admin.from("documents").select("id, file_path, maintenance_log_id, contractor_submission_id, home_item_id").eq("property_id", pid);
  for (const d of docs ?? []) {
    const pref = d.maintenance_log_id ? ["maintenance-photos"] : d.contractor_submission_id ? ["contractor-uploads"] : d.home_item_id ? ["home-item-attachments"] : ["property-documents", "documents"];
    const n = await copy(d.file_path, pref);
    if (n) await admin.from("documents").update({ file_path: n }).eq("id", d.id);
  }
  const { data: items } = await admin.from("home_items").select("id").eq("property_id", pid);
  const itemIds = (items ?? []).map((i) => i.id);
  if (itemIds.length) {
    const { data: atts } = await admin.from("home_item_attachments").select("id, file_path").in("home_item_id", itemIds);
    for (const a of atts ?? []) {
      const n = await copy(a.file_path, ["home-item-attachments"]);
      if (n) await admin.from("home_item_attachments").update({ file_path: n }).eq("id", a.id);
    }
  }
  const { data: logs } = await admin.from("maintenance_logs").select("id, image_url").eq("property_id", pid).not("image_url", "is", null);
  for (const l of logs ?? []) {
    const n = await copy(l.image_url, ["maintenance-photos"]);
    if (n) await admin.from("maintenance_logs").update({ image_url: n }).eq("id", l.id);
  }
  const { data: subs } = await admin.from("contractor_submissions").select("id, photos, receipt_files").eq("property_id", pid);
  for (const s of subs ?? []) {
    const map = async (arr: string[] | null) => arr ? Promise.all(arr.map(async (p) => (await copy(p, ["contractor-uploads"])) ?? p)) : arr;
    await admin.from("contractor_submissions").update({ photos: await map(s.photos), receipt_files: await map(s.receipt_files) }).eq("id", s.id);
  }

  return json({ ok: true, copied: done.size, failed });
});
