# EMPLONIX Phase 1: foundation (applications, email, admin, customer access)

This REPLACES your uploaded `api.js` (it keeps its good rules: an application must be Approved before a customer is invited, with rollback on failure). The payment-verification step is removed, as you asked: there is no payment button or payment status anywhere.

## Copy these into your project folder (C:\Users\PC32\Desktop\emplonix-app\emplonix-app)
`api.js`, `public\app.html`, `public\index.html`, `migrations\002_phase1.sql`, `.env.example` (reference only). `server.js` is unchanged from your current one.

## Steps
1. **Database.** Supabase > SQL Editor. If you have not run `migrations\001_emplonix_access.sql`, run it first. Then run `migrations\002_phase1.sql`. (Ignore the old payment-columns step; they are no longer needed.)
2. **Email.** Create a free account at resend.com **using emplonixai@gmail.com**. Dashboard > API Keys > Create, copy the key (starts with `re_`). Add to your `.env`: `RESEND_API_KEY=re_...` The free test sender only delivers to the email you signed up with, which is exactly your inbox. Free plan: 100 emails a day.
3. **.env.** Make sure it has `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `SITE_URL=http://localhost:3000`, `RESEND_API_KEY`. Restart with Ctrl+C, then `npm run dev`.
4. **Google login (optional, needs your setup).** Google Cloud Console > APIs & Services > Credentials > OAuth client ID (Web). Add the redirect URL shown in Supabase > Authentication > Providers > Google. Paste the Client ID and Secret into Supabase and enable Google. Until you do, the Google button shows an error and email/password still works.
5. **Test.** Submit the form on the home page: the row appears in Applications and an email arrives at emplonixai@gmail.com. Log in at /app.html as admin, set the application to Approved, press Invite as customer, then open Customers, set Active and tick employees.

## What works after these steps
Applications stored and emailed; admin overview, applications, customers (edit name, status, resend access email, per-employee access and monthly limits), usage and security pages reading real tables; invitation and password creation; password reset; Google sign-in limited to invited emails; customer dashboard showing approved and locked employees.

## Not built yet (later phases)
The four employee workspaces: Receptionist voice and text (Phase 2), Marketing (Phase 2), Researcher and Security (Phase 3). Usage and security pages are empty until then. Limits are stored but only enforced once employees make paid calls.
