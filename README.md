# LiftHeavy

A personal workout tracker that installs on your phone like an app. Plan your training days, log the weight and reps for every set, and see what you did last time.

- Training days with exercises, target sets, reps, rest and weight
- Logs every set and suggests last session's numbers next time
- Daily notes on each exercise, saved with that day's sets
- Per-exercise history, personal best and a full workout history
- YouTube form videos with thumbnails, playing inside the app
- Start and finish a workout, with a summary and accomplishments vs last time; finishing clears the day for next time, with last session's numbers shown in grey
- Rest timer that starts when you tick off a set, plus a 90s rest button
- Keeps working offline at the gym and syncs when you're back online

Built as a plain HTML, CSS and JavaScript app (no build step), hosted on GitHub Pages, with [Supabase](https://supabase.com) for sign-in and storage.

## Setup

1. **Database:** in your Supabase project, open the SQL Editor, paste in [`supabase/schema.sql`](supabase/schema.sql) and run it.
2. **Keys:** in Supabase, go to Project Settings, then API. Copy the Project URL and the anon (publishable) key into [`config.js`](config.js). Both are safe to publish; never put the database password or a secret/service_role key in this repo.
3. **Hosting:** in this repo on GitHub, go to Settings, then Pages. Under "Build and deployment", choose "Deploy from a branch", branch `main`, folder `/ (root)`, and save. The app goes live at `https://<account>.github.io/liftheavy/` within a minute or two.
4. **Sign-in links:** in Supabase, go to Authentication, then URL Configuration, and set the Site URL to the GitHub Pages address from step 3. That's where confirmation emails send you back to.
5. **Install on iPhone:** open the address in Safari, tap Share, then Add to Home Screen.

## Files

| File | What it does |
| --- | --- |
| `index.html` | Page shell |
| `styles.css` | Look and layout, light and dark mode |
| `app.js` | All app logic: sign-in, syncing, logging, editing, history, timer |
| `config.js` | Your Supabase URL and public key |
| `sw.js` | Service worker that lets the app open offline |
| `manifest.webmanifest`, `icons/` | Home screen install details and icons |
| `supabase/schema.sql` | Database tables and privacy rules |
