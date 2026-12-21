// EMPLONIX API: consultations, roles and per-employee permissions. Uses native fetch (Node 20+), no dependencies.
// SUPABASE_SERVICE_ROLE_KEY is read from the environment and only ever used here, on the server.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMP = ["receptionist", "researcher", "cybersecurity", "marketing"];
const APP_STATUS = ["new", "under_review", "interview_scheduled", "interview_completed", "approved", "rejected"];
const ACC_STATUS = ["pending", "active", "suspended", "revoked"];
const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

module.exports = function ({ send }) {
  const U = process.env.SUPABASE_URL, SRK = process.env.SUPABASE_SERVICE_ROLE_KEY, ANON = process.env.SUPABASE_ANON_KEY, SITE = process.env.SITE_URL;
  const configured = !!(U && SRK && ANON);
  const sb = async (path, opt = {}) => {
    const r = await fetch(`${U}/rest/v1/${path}`, { ...opt, headers: { apikey: SRK, Authorization: `Bearer ${SRK}`, "Content-Type": "application/json", Prefer: "return=representation", ...(opt.headers || {}) } });
    const t = await r.text(); let data = null; try { data = t ? JSON.parse(t) : null; } catch {}
    return { ok: r.ok, status: r.status, data };
  };
  const hits = new Map();
  const limit = ip => { const n = Date.now(), a = (hits.get(ip) || []).filter(t => n - t < 36e5); a.push(n); hits.set(ip, a); return a.length > 5; };
  async function readBody(req) { let raw = ""; for await (const c of req) { raw += c; if (raw.length > 20000) throw new Error("big"); } try { return JSON.parse(raw || "{}"); } catch { throw new Error("json"); } }

  const NOTIFY = process.env.NOTIFY_EMAIL || "emplonixai@gmail.com", RESEND = process.env.RESEND_API_KEY;
  const FROM = process.env.RESEND_FROM || "EMPLONIX <onboarding@resend.dev>", RESEND_URL = process.env.RESEND_URL || "https://api.resend.com/emails";
  const h = v => String(v == null ? "" : v).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  // Emails the full application to the business inbox. Returns null on success or a short error text. Never throws.
  async function notify(row) {
    if (!RESEND) return "RESEND_API_KEY is not set";
    try {
      const rows = [["Business", row.business_name], ["Contact person", row.contact_name], ["Email", row.email], ["Phone", row.phone], ["Industry", row.industry], ["AI employees", (row.employees || []).join(", ")], ["Current challenges", row.challenges], ["Tasks to automate", row.tasks], ["Additional requirements", row.additional || "None"], ["Submitted", new Date(row.created_at || Date.now()).toUTCString()]];
      const r = await fetch(RESEND_URL, { method: "POST", headers: { Authorization: `Bearer ${RESEND}`, "Content-Type": "application/json" }, body: JSON.stringify({ from: FROM, to: [NOTIFY], reply_to: row.email, subject: `New EMPLONIX application: ${row.business_name}`.replace(/[\r\n]+/g, " "), html: `<h2>New consultation request</h2><table cellpadding="6">${rows.map(([k, v]) => `<tr><td><b>${h(k)}</b></td><td>${h(v)}</td></tr>`).join("")}</table>` }) });
      return r.ok ? null : `Resend answered ${r.status}`;
    } catch (e) { return "Email request failed"; }
  }
  const audit = (actor, action, target) => sb("activity_log", { method: "POST", body: JSON.stringify({ actor, action, target: target || null }), headers: { Prefer: "return=minimal" } }).catch(() => {});

  // Verifies the Supabase login token, then loads role, account and permissions from the database (never from the browser).
  async function who(req) {
    const m = /^Bearer (.+)$/.exec(req.headers.authorization || ""); if (!m) return null;
    const r = await fetch(`${U}/auth/v1/user`, { headers: { apikey: ANON, Authorization: "Bearer " + m[1] } });
    if (!r.ok) return null; const u = await r.json(); if (!u || !u.id || !UUID.test(u.id)) return null;
    const role = await sb(`user_roles?user_id=eq.${u.id}&select=role`);
    if (role.data && role.data[0] && role.data[0].role === "admin") return { u, role: "admin", perms: [] };
    const a = await sb(`customer_accounts?user_id=eq.${u.id}&select=id,business_name,email,status,activated_at`);
    const acc = a.data && a.data[0]; if (!acc) return { u, role: null, perms: [] };
    let perms = [];
    if (acc.status === "active") { const p = await sb(`employee_permissions?account_id=eq.${acc.id}&enabled=eq.true&select=employee`); perms = (p.data || []).map(x => x.employee); }
    return { u, role: "customer", acc, perms };
  }

  async function handler(req, res) {
    const url = new URL(req.url, "http://x"), p = url.pathname, m = req.method, done = (c, o) => { send(res, c, o); return true; };
    if (p === "/config.js" && m === "GET") { res.writeHead(200, { "Content-Type": "text/javascript", "Cache-Control": "no-store" }); res.end(configured ? `window.EMPLONIX=${JSON.stringify({ url: U, anon: ANON })};` : "window.EMPLONIX=null;"); return true; }
    if (!p.startsWith("/api/") || p === "/api/realtime-token") return false;
    if (!configured) return done(503, { error: "The backend is not configured yet." });
    try {
      if (m === "POST" && p === "/api/consultations") {
        const ip = (req.headers["x-forwarded-for"] || req.socket.remoteAddress || "").split(",")[0].trim();
        if (limit(ip)) return done(429, { error: "Too many requests. Please try again later." });
        const b = await readBody(req);
        if (b.website) return done(200, { ok: true }); // honeypot: bots fill this hidden field
        const S = k => typeof b[k] === "string" && b[k].trim().length > 0 && b[k].length <= 3000;
        const good = ["business_name", "contact_name", "email", "phone", "industry", "challenges", "tasks"].every(S) && EMAIL.test(b.email) && b.email.length < 255
          && Array.isArray(b.employees) && b.employees.length > 0 && b.employees.every(e => EMP.includes(e)) && (b.additional == null || (typeof b.additional === "string" && b.additional.length <= 3000));
        if (!good) return done(400, { error: "Please complete all required fields." });
        const row = { business_name: b.business_name.trim(), contact_name: b.contact_name.trim(), email: b.email.trim().toLowerCase(), phone: b.phone.trim(), industry: b.industry.trim(), employees: [...new Set(b.employees)], challenges: b.challenges.trim(), tasks: b.tasks.trim(), additional: (b.additional || "").trim() || null };
        const r = await sb("consultation_requests", { method: "POST", body: JSON.stringify(row) });
        if (r.ok) { // saved first; the email is a notification on top and can never lose the application
          const saved = r.data && r.data[0], err = await notify(saved || row);
          if (saved) await sb(`consultation_requests?id=eq.${saved.id}`, { method: "PATCH", body: JSON.stringify({ notified_at: err ? null : new Date().toISOString(), notify_error: err }), headers: { Prefer: "return=minimal" } });
          if (err) console.error("Application saved but notification email not sent:", err);
          audit(null, "application_submitted", row.business_name);
          return done(200, { ok: true });
        }
        if (r.data && r.data.code === "23505") return done(409, { error: "You already have an open request." });
        console.error("consultation insert failed:", r.status); return done(500, { error: "Could not save your request." });
      }
      const c = await who(req);
      if (!c) return done(401, { error: "Sign in required." });
      if (m === "GET" && p === "/api/me") return done(200, { role: c.role, email: c.u.email, account: c.acc || null, employees: c.perms });
      let mm = /^\/api\/employees\/([a-z]+)\/access$/.exec(p);
      if (m === "GET" && mm) return done(200, { allowed: handler.requireEmployee(c, mm[1]) });
      if (!p.startsWith("/api/admin/")) return done(404, { error: "Not found." });
      if (c.role !== "admin") return done(403, { error: "Administrators only." });

      if (m === "GET" && p === "/api/admin/applications") { const r = await sb("consultation_requests?select=*&order=created_at.desc&limit=200"); return r.ok ? done(200, { applications: r.data }) : done(500, { error: "Could not load applications." }); }
      mm = /^\/api\/admin\/applications\/([^/]+)$/.exec(p);
      if (m === "PATCH" && mm) { const b = await readBody(req); if (!UUID.test(mm[1]) || !APP_STATUS.includes(b.status)) return done(400, { error: "Invalid request." });
        const r = await sb(`consultation_requests?id=eq.${mm[1]}`, { method: "PATCH", body: JSON.stringify({ status: b.status, updated_at: new Date().toISOString() }), headers: { Prefer: "return=minimal" } }); if (r.ok) audit(c.u.id, "application_status:" + b.status, mm[1]); return done(r.ok ? 200 : 500, { ok: r.ok }); }
      if (m === "GET" && p === "/api/admin/customers") { const r = await sb("customer_accounts?select=*,employee_permissions(employee,enabled)&order=created_at.desc&limit=200"); return r.ok ? done(200, { customers: r.data }) : done(500, { error: "Could not load customers." }); }
      if (m === "POST" && p === "/api/admin/customers") { // approved application -> invitation. Account starts "pending" with NO employees.
        const b = await readBody(req);
        if (typeof b.email !== "string" || !EMAIL.test(b.email) || b.email.length > 254 || typeof b.business_name !== "string" || !b.business_name.trim() || b.business_name.length > 200 || (b.application_id && !UUID.test(b.application_id))) return done(400, { error: "Invalid request." });
        const email = b.email.trim().toLowerCase();
        if (b.application_id) { const a = await sb(`consultation_requests?id=eq.${b.application_id}&select=email,status`); if (!a.ok || !a.data || !a.data[0]) return done(404, { error: "Application not found." }); if (a.data[0].status !== "approved" || String(a.data[0].email).toLowerCase() !== email) return done(403, { error: "The application must be set to Approved and match this email." }); }
        // best effort: also record the business in your existing "businesses" table (skipped if its columns differ)
        const biz = await sb("businesses", { method: "POST", body: JSON.stringify({ name: b.business_name.trim().slice(0, 200), email }) });
        const businessId = biz.ok && biz.data && biz.data[0] && UUID.test(String(biz.data[0].id)) ? biz.data[0].id : null;
        const undo = async uid => { if (uid) await fetch(`${U}/auth/v1/admin/users/${uid}`, { method: "DELETE", headers: { apikey: SRK, Authorization: `Bearer ${SRK}` } }).catch(() => {}); if (businessId) await sb(`businesses?id=eq.${businessId}`, { method: "DELETE" }); };
        const iv = await fetch(`${U}/auth/v1/invite${SITE ? "?redirect_to=" + encodeURIComponent(SITE + "/app.html") : ""}`, { method: "POST", headers: { apikey: SRK, Authorization: `Bearer ${SRK}`, "Content-Type": "application/json" }, body: JSON.stringify({ email }) });
        const user = await iv.json().catch(() => null);
        if (!iv.ok || !user || !user.id) { await undo(null); return done(409, { error: "Could not invite this email. It may already have an account." }); }
        const r = await sb("customer_accounts", { method: "POST", body: JSON.stringify({ user_id: user.id, email, business_id: businessId, business_name: b.business_name.trim(), application_id: b.application_id || null, status: "pending" }), headers: { Prefer: "return=minimal" } });
        if (!r.ok) { await undo(user.id); return done(500, { error: "Could not create the account." }); }
        audit(c.u.id, "customer_invited", email);
        return done(200, { ok: true }); }
      mm = /^\/api\/admin\/customers\/([^/]+)\/employees$/.exec(p);
      if (m === "PUT" && mm) { const b = await readBody(req); if (!UUID.test(mm[1]) || !EMP.includes(b.employee) || typeof b.enabled !== "boolean" || (b.monthly_limit != null && !(typeof b.monthly_limit === "number" && Number.isFinite(b.monthly_limit) && b.monthly_limit >= 0))) return done(400, { error: "Invalid request." });
        const r = await sb("employee_permissions?on_conflict=account_id,employee", { method: "POST", body: JSON.stringify({ account_id: mm[1], employee: b.employee, enabled: b.enabled, granted_by: c.u.id, granted_at: new Date().toISOString(), ...(b.monthly_limit !== undefined ? { monthly_limit: b.monthly_limit } : {}) }), headers: { Prefer: "resolution=merge-duplicates,return=minimal" } }); if (r.ok) audit(c.u.id, `employee_${b.enabled ? "enabled" : "disabled"}:${b.employee}`, mm[1]); return done(r.ok ? 200 : 500, { ok: r.ok }); }
      mm = /^\/api\/admin\/customers\/([^/]+)$/.exec(p);
      if (m === "PATCH" && mm) { const b = await readBody(req); if (!UUID.test(mm[1])) return done(400, { error: "Invalid request." });
        const upd = {};
        if (b.status !== undefined) { if (!ACC_STATUS.includes(b.status)) return done(400, { error: "Invalid status." }); upd.status = b.status; }
        if (b.business_name !== undefined) { if (typeof b.business_name !== "string" || !b.business_name.trim() || b.business_name.length > 200) return done(400, { error: "Invalid business name." }); upd.business_name = b.business_name.trim(); }
        if (!Object.keys(upd).length) return done(400, { error: "Nothing to update." });
        const r = await sb(`customer_accounts?id=eq.${mm[1]}`, { method: "PATCH", body: JSON.stringify(upd), headers: { Prefer: "return=minimal" } });
        if (r.ok && upd.status === "active") await sb(`customer_accounts?id=eq.${mm[1]}&activated_at=is.null`, { method: "PATCH", body: JSON.stringify({ activated_at: new Date().toISOString() }), headers: { Prefer: "return=minimal" } });
        if (r.ok) audit(c.u.id, "customer_updated:" + Object.keys(upd).join(","), mm[1]);
        return done(r.ok ? 200 : 500, { ok: r.ok }); }
      mm = /^\/api\/admin\/customers\/([^/]+)\/resend$/.exec(p);
      if (m === "POST" && mm) { if (!UUID.test(mm[1])) return done(400, { error: "Invalid request." });
        const a = await sb(`customer_accounts?id=eq.${mm[1]}&select=email`), em = a.data && a.data[0] && a.data[0].email; if (!em) return done(404, { error: "Account not found." });
        const r = await fetch(`${U}/auth/v1/recover${SITE ? "?redirect_to=" + encodeURIComponent(SITE + "/app.html") : ""}`, { method: "POST", headers: { apikey: ANON, "Content-Type": "application/json" }, body: JSON.stringify({ email: em }) });
        if (r.ok) audit(c.u.id, "access_email_resent", mm[1]);
        return r.ok ? done(200, { ok: true }) : done(502, { error: "Could not send the email." }); }
      if (m === "GET" && p === "/api/admin/overview") {
        const since = new Date(Date.now() - 30 * 864e5).toISOString();
        const [ca, ap, us, ac, se] = await Promise.all([sb("customer_accounts?select=status&limit=5000"), sb("consultation_requests?select=status,notify_error&limit=5000"), sb(`usage_records?select=employee,units&created_at=gte.${since}&limit=5000`), sb("activity_log?select=action,target,created_at&order=created_at.desc&limit=10"), sb("security_events?select=id&status=eq.open&limit=5000")]);
        const rows = x => (x.ok && Array.isArray(x.data)) ? x.data : [], n = (x, f) => rows(x).filter(f).length, by = {};
        rows(us).forEach(r => { by[r.employee] = (by[r.employee] || 0) + Number(r.units || 0); });
        return done(200, { customers: { total: rows(ca).length, active: n(ca, x => x.status === "active"), pending: n(ca, x => x.status === "pending"), suspended: n(ca, x => x.status === "suspended" || x.status === "revoked") }, applications: { total: rows(ap).length, new: n(ap, x => x.status === "new"), email_failed: n(ap, x => !!x.notify_error) }, employees_total: EMP.length, usage_30d: by, recent_activity: rows(ac), open_security_alerts: rows(se).length }); }
      if (m === "GET" && p === "/api/admin/security") { const r = await sb("security_events?select=*&order=created_at.desc&limit=100"); return r.ok ? done(200, { events: r.data }) : done(200, { events: [] }); }
      if (m === "GET" && p === "/api/admin/usage") { const r = await sb("usage_records?select=*&order=created_at.desc&limit=50"); return r.ok ? done(200, { records: r.data }) : done(500, { error: "Could not load usage." }); }
      return done(404, { error: "Not found." });
    } catch (e) { console.error("API error:", e.message); return done(e.message === "json" || e.message === "big" ? 400 : 500, { error: "Request failed." }); }
  }
  // Integration point: every future paid AI endpoint must call this BEFORE contacting OpenAI.
  handler.requireEmployee = (c, slug) => !!(c && c.role === "customer" && c.acc && c.acc.status === "active" && EMP.includes(slug) && c.perms.includes(slug));
  return handler;
};
