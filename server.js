// EMPLONIX server: serves the site and mints short-lived OpenAI Realtime tokens.
// OPENAI_API_KEY is read from the environment only. It is never sent to the browser.
const http = require("http"), fs = require("fs"), path = require("path"), crypto = require("crypto");
const PORT = process.env.PORT || 3000;
const KEY = process.env.OPENAI_API_KEY;
const MODEL = process.env.OPENAI_REALTIME_MODEL || "gpt-realtime";
const VOICE = process.env.OPENAI_REALTIME_VOICE || "marin";
const PUB = path.join(__dirname, "public");

const INSTRUCTIONS = `You are the voice assistant on the EMPLONIX website. EMPLONIX is an agentic AI company that provides AI employees: AI that answers phone calls, books appointments, handles customer inquiries, collects leads and transfers calls to a person, available around the clock.
Industries it is designed for: clinics, dental practices, salons, hotels, restaurants, real estate agencies, law firms and professional service businesses.
Be professional, warm and concise: one to three short sentences per reply, spoken naturally. Reply in the language the visitor speaks. Say you are an AI assistant if asked.
Only state what is listed above. Do not invent prices, customers, statistics, integrations, certifications or availability. Pricing is not published yet: say the team will go through plans in a demo.
You cannot book appointments yourself. To book a consultation, ask for the business name and industry, what they want the AI employee to handle, then tell them to use the "Let's get you started" form lower on this page to request a time. Explain that the form currently creates a request summary and does not confirm a booking.
If asked something you do not know, say so and suggest booking a demo. Decline requests unrelated to EMPLONIX politely.
Begin the conversation by greeting the visitor and briefly saying how you can help.`;

const hits = new Map();
const limited = ip => { const n = Date.now(), a = (hits.get(ip) || []).filter(t => n - t < 6e5); a.push(n); hits.set(ip, a); return a.length > 10; };
const send = (res, code, obj) => { res.writeHead(code, { "Content-Type": "application/json", "Cache-Control": "no-store" }); res.end(JSON.stringify(obj)); };
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".ico": "image/x-icon" };

async function token(req, res) {
  // Public voice sessions are OFF by default so anonymous visitors cannot spend API credit.
  // Re-enable later (ideally behind login) with ALLOW_PUBLIC_VOICE=true.
  if (process.env.ALLOW_PUBLIC_VOICE !== "true") return send(res, 403, { error: "Public voice sessions are disabled." });
  if (!KEY) return send(res, 503, { error: "The voice assistant is not configured on the server yet." });
  const origin = req.headers.origin;
  if (origin && new URL(origin).host !== req.headers.host) return send(res, 403, { error: "Request not allowed." });
  const ip = (req.headers["x-forwarded-for"] || req.socket.remoteAddress || "").split(",")[0].trim();
  if (limited(ip)) return send(res, 429, { error: "Too many sessions started. Please try again in a few minutes." });
  try {
    const r = await fetch("https://api.openai.com/v1/realtime/client_secrets", {
      method: "POST",
      headers: { Authorization: `Bearer ${KEY}`, "Content-Type": "application/json", "OpenAI-Safety-Identifier": crypto.createHash("sha256").update(ip).digest("hex").slice(0, 32) },
      body: JSON.stringify({ session: { type: "realtime", model: MODEL, instructions: INSTRUCTIONS, audio: { input: { transcription: { model: "gpt-4o-mini-transcribe" } }, output: { voice: VOICE } } } })
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { console.error("OpenAI rejected token request:", r.status, j.error && j.error.message); return send(res, 502, { error: "The voice service rejected the request. Check the server logs." }); }
    const value = j.value || (j.client_secret && j.client_secret.value);
    if (!value) { console.error("Unexpected OpenAI response shape"); return send(res, 502, { error: "The voice service returned an unexpected response." }); }
    send(res, 200, { value, expires_at: j.expires_at });
  } catch (e) { console.error("Token request failed:", e.message); send(res, 502, { error: "Could not reach the voice service." }); }
}

const api = require("./api")({ send });
http.createServer(async (req, res) => {
  res.setHeader("Permissions-Policy", "microphone=(self)");
  res.setHeader("X-Content-Type-Options", "nosniff");
  if (req.method === "POST" && req.url === "/api/realtime-token") return token(req, res);
  if (await api(req, res)) return; // consultations, login-protected customer and admin routes (api.js)
  if (req.method !== "GET") return send(res, 405, { error: "Method not allowed." });
  let p = path.normalize(path.join(PUB, req.url.split("?")[0] === "/" ? "index.html" : decodeURIComponent(req.url.split("?")[0])));
  if (!p.startsWith(PUB)) return send(res, 403, { error: "Forbidden." });
  fs.readFile(p, (e, d) => { if (e) return send(res, 404, { error: "Not found." }); res.writeHead(200, { "Content-Type": TYPES[path.extname(p)] || "application/octet-stream" }); res.end(d); });
}).listen(PORT, () => console.log(`EMPLONIX running on http://localhost:${PORT}${KEY ? "" : " (OPENAI_API_KEY not set: voice disabled)"}`));
