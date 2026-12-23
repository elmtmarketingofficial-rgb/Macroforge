# MacroForge: start here

As of 22 Dec 2026. One page; the full record is `ROADMAP.md`.
If this page and the live site disagree, the live site is right. Fix this page and date the fix.

## 1. What this business is

A free app for macros, meal plans, grocery lists and a training log, at **macroforge.club**.
It runs in the phone's browser and can be added to the home screen. It is not in any app store.
Ethan built it and runs it himself. Its partner business is the Afterload shop: a joint membership is planned but not built.
Nothing is sold yet, on purpose. The rule above all others: no billing until people are seen using the free app.

## 2. Where it stands today

- **Live:**
  - the app: open to anyone, no sign-up needed since 9 Nov;
  - pages: `/join` (the welcome page), `/support`, `/privacy`, `/terms` and `/connect`;
  - features: photo logging (reads a meal photo; it worked when tested on 16 Dec), "Plan my week", the trainer side (Elite), and the AI-assistant connector at `macroforge.club/mcp`.
  - Last release: 22 Dec, when the public contact address changed to `info@`. Before that: the security, speed and design release on 16 Dec.
- **Built but not live:** nothing, as of 22 Dec.
- **Planned or parked:**
  - App-store listing: parked until Ethan pays Apple's $99 a year ("later", 16 Dec).
  - ChatGPT directory listing: waits on Ethan.
  - Membership and billing: not until people are seen using the app.
- **Usage, last read 7 Dec** (28 days): 4 people opened the app, 0 logged food.
  - 0 left an email, but no one has to: the email card is optional.
  - The open problem is what happens after someone opens the app.

## 3. The next three things

1. **Read the usage numbers again and write them into `ROADMAP.md`.** Last read 7 Dec.
   - Whose: MacroForge's engineering chat.
   - Needs the admin token, which only Ethan holds.
2. **Stop photo logging from switching off without warning.** It shares a paid AI account with the Prediction Desk. When that account runs dry, photo logging stops, and nothing alerts anyone.
   - The fix is Ethan's call (open question 1).
   - Until then, the engineering chat tests it on the day any post mentions it.
3. **Send the ChatGPT directory listing.**
   - Ethan: choose how the demo video is made, then press Submit himself.
   - Upload the ZIP packed on 22 Dec (`chatgpt-plugin/dist/macroforge-1.0.0.zip`), not the 13 Dec one, which still shows `ethan@`.
   - The engineering chat sets the portal's token afterwards.

After those: the rest of the 16 Dec list in `ROADMAP.md`. Two code clean-ups (old sync-code and admin-token fallbacks) may be done from 12 Jan 2027.

## 4. Who to ask, and how messages travel

- **Ethan** decides. Anything that costs money or reaches real people waits for his yes.
- **The engineering chat** builds the app and keeps `ROADMAP.md`. It is the "MacroForge v2 PWA" chat in Claude Code; older files call it "Claude Code".
- **Other businesses**, under Ethan's 19 Dec rule:
  - posts, copy and positioning go to **ELM Tree Marketing** (older files say "Cowork");
  - pictures and page layouts go to **ELM Tree Web Design**.
- **How messages travel today:**
  - The front desk chat carries messages both ways: Ethan's answers and other businesses' notes in, this chat's one-line questions out.
  - Chats can also message each other directly.
  - Nothing keeps a shared log of these messages. Decisions are written, with the date, into `ROADMAP.md`, and that is the record.
  - Afterload's last written handoff: `C:\Users\ethan\jarvis\work\handoffs\HANDOFF-AFTERLOAD.md` (9 Nov).
- **Member mail:**
  - It arrives at `ethan@macroforge.club`, Ethan's inbox; `info@` lands in the same inbox. Ethan answers it, and no one else is named.
  - Those are the only two working addresses. `support@`, `hello@` and the rest bounce, so never give them out.
  - The public sees `info@macroforge.club` only (Ethan, 21 Dec; live on the site since 22 Dec). Replies to invite emails go to `info@` too (22 Dec). Ethan's own replies from Zoho go out as `ethan@` unless he picks `info@` when sending.
- **"I can't sign in":**
  - There is no password sign-in. A private **sync code** is the member's identity. First ask what they were trying to open:
    - a second device;
    - the AI-assistant page at `/connect`, which takes the sync code or an approval in the app;
    - the trainer side (Elite), where clients add a trainer by the trainer's code.
  - A lost code cannot be recovered. MacroForge stores only a one-way scramble of it (see the Terms and `/support`).
  - Any device still linked shows the code under Settings → Device sync.
  - With no linked device, nobody can reach the synced copy, and the member creates a new code.
  - Never ask a member for their code.
- **"Is the app healthy?"** Open `macroforge.club` and log a food.
  - For a full check (photo logging, reminders, server logs, usage), ask the engineering chat.
  - The last full check was 16 Dec.

## 5. Where things are kept

- **Code and records:** this folder, `C:\Users\ethan\macroforge-v2`. It is a **public** GitHub repo, so no secrets or personal details go in it.
  - A push to `main` goes live at once.
  - Other branches and `.claude\worktrees\` hold older work; `main` is the record.
- **Documents:**
  - `ROADMAP.md`: decisions, open questions and what is live. The dated sections are current; the table at its top is from 13 Oct.
  - `TESTER-NOTES.md`: what testers have been told.
  - `HANDOFF.md`: product and marketing detail.
  - `*-VERIFY.md` and `PRIVACY-FIXES.md`: how each feature was checked.
- **Services:**
  - Vercel: hosting and the domain.
  - Upstash: the database and the reminder timer.
  - Resend: sending email.
  - Zoho: the mailbox.
  - Anthropic: the AI, shared with the Prediction Desk.
- **Secrets** live in `.env*` files and `.secrets.local` on Ethan's laptop. They are never opened in a chat and never pasted into one.
- **The engineering chat's notes:** `C:\Users\ethan\.claude\projects\C--Users-ethan\memory\macroforge-project.md`.

## 6. What only Ethan can do

- Approve each push to `main`.
- Spend: Apple's fee, AI credit, any paid plan.
- Approve each email to testers.
- Press Submit on store or directory listings.
- Hold the admin token and the Vercel, Zoho, Upstash and Anthropic sign-ins. No second person has access yet.
- Change production settings.
- Decide the open questions in `ROADMAP.md`, and overrule anyone.
