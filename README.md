# Velo Coach

Velo Coach is a personal training coach starter for Vercel. It reads your Garmin Connect Personal API data and combines recent training with a short check-in for energy, soreness, and stress. Its readiness estimate and session suggestion are transparent, rule-based guides. They are not Garmin scores or medical measurements.

The dashboard starts with clearly labeled sample data. Once Garmin is configured, it reads your activity history, sleep summaries, HRV summaries, Body Battery reports, and daily summaries through the Garmin Personal API. After syncing Garmin, the AI coach can use those signals, recent training, your daily check-in, and a goal you enter to suggest a plan for the selected day.

## What’s included

- Responsive daily dashboard, recent activities, and seven-day training chart.
- Separate sleep-duration and training-time trend graphs with week, current month, and six-month views.
- Dedicated paginated training history page with older activity batches loaded as you scroll.
- Garmin Personal API token exchange and server-side requests.
- Garmin sleep, HRV, Body Battery, resting heart rate, and stress signals where the device/account returns them.
- Daily energy, soreness, and stress check-in.
- Rule-based daily training suggestion using recovery signals and recent training time.
- Optional OpenAI generated daily training plan based on synced training, recovery, check-in, and your stated goal.
- Optional nearby route link. Your browser location is requested only after you tap the route button and is not sent to OpenAI or stored by Velo Coach.
- Google sign-in restricted to an owner-managed list of invited email addresses.
- Per-user Garmin Personal API key storage encrypted with AES-256-GCM.
- Per-user Garmin requests and check-ins, scoped to the Google account.
- Sample mode before services are configured.

## Set up private accounts

1. Add an Upstash Redis database to the Vercel project. Account profiles, encrypted Garmin keys, and check-ins require `KV_REST_API_URL` and `KV_REST_API_TOKEN`.
2. Create a Google OAuth client in Google Cloud. Configure the OAuth consent screen and add this exact authorized redirect URI: `https://YOUR-VERCEL-DOMAIN/api/auth/google/callback`. Use the Vercel domain where the app is deployed.
3. Add `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, and `GOOGLE_REDIRECT_URI` to Vercel. Set `GOOGLE_ALLOWED_EMAILS` to a comma-separated list of the Google account emails you want to invite. Only those accounts can sign in.
4. Add a random `SESSION_SECRET` and a separate random `APP_ENCRYPTION_KEY`, each at least 32 characters. Keep both values stable after deployment; changing the encryption key makes previously saved Garmin keys unreadable.
5. Redeploy. Each invited person signs in with Google, then pastes their own Garmin Personal API key once. Velo Coach validates the key and stores it encrypted under that person's account. The key is never sent back to the browser.

Each Garmin request uses only the signed-in user's encrypted key. Profiles, Garmin keys, Garmin API requests, and saved check-ins use account-specific storage keys. A user can replace or remove their Garmin key from the connection dialog. Garmin Personal API keys can be set to expire after 30 days, 90 days, 180 days, or one year; the key must stay valid to sync.

The Garmin Personal API key is exchanged on the server for a Garmin access token. The app uses that token for API requests and obtains a fresh one at the next sync; Garmin says access tokens last 24 hours or until the Personal API key expires, and refresh tokens are not supported.

Trend charts load Garmin sleep history and activities for the selected range after sign-in. The six-month view requests sleep history in date windows and groups results by month; unavailable sleep nights remain blank instead of being shown as zero.

## Set up AI coaching

1. In Vercel, add `OPENAI_API_KEY` as an environment variable for Production. Keep it server-side; never add it to browser code or a `NEXT_PUBLIC_` variable.
2. Redeploy after adding the key.
3. Sign in and sync Garmin, enter a training goal, then choose “Generate today’s AI plan.” Each generation makes a billable OpenAI API request from your API account. The app sends the selected date, goal, Garmin summary metrics, check-in, and up to 28 recent activity summaries to the Responses API with response storage disabled.
4. For a nearby route, tap “Suggest a nearby route” and allow location access. Velo Coach creates a cycling or walking/running directions link using your location in that link only. The route provider may process the coordinates to calculate directions; the actual mapped distance can differ from the AI target.

## Deploy

Import this folder into Vercel or deploy it from the Vercel CLI. It is a static HTML/CSS/JavaScript app with Node.js functions in `/api`; it has no build step or third-party runtime package dependencies. Keep this folder as the deployment root so Vercel can see `index.html` and `api/`.

Use `vercel dev` to run the app and API functions locally. Set the same environment variables in your local development environment.

## Data and coaching notes

- Garmin’s Personal API is intended for an individual’s own personal use, not commercial applications serving multiple users. Garmin says personal, non-commercial analysis and training recommendations are an intended use.
- Garmin data can vary by device, account, sync state, and API availability. Missing signals appear as unavailable rather than being treated as zero.
- Garmin API rate limits can change. Velo Coach handles rate-limit responses and lets you sync again later.
- Activity and health summaries are fetched when you sync and are not copied to the database. Check-ins are stored in Upstash under the signed-in user's account.
- The app does not claim to reproduce Garmin Training Readiness or Garmin’s training-status calculations. Its readiness estimate is a small personal heuristic based on available Garmin signals, training time, and your check-in.

## Environment variables

See [.env.example](.env.example). Google OAuth, an email allowlist, `SESSION_SECRET`, `APP_ENCRYPTION_KEY`, and Upstash are required for private accounts and per-user Garmin sync. `OPENAI_API_KEY` enables AI coaching; AI requests use the app owner's OpenAI API account.

