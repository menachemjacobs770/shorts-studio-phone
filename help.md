# Animation Studio on iPhone (Chromebook off)

Everything below runs on GitHub's free machines. The Chromebook can be off.

## Open and install

1. In **Safari**, open **https://menachemjacobs770.github.io/shorts-studio-phone/**
2. Share button → **Add to Home Screen** → **Add**. Open it from the **Animate** icon from now on.

## Sign in (one time)

The app signs in with a fine-grained GitHub access key. The key can only reach your private
`shorts-studio-cloud` repository.

1. github.com → your photo → **Settings** → **Developer settings** → **Personal access tokens** →
   **Fine-grained tokens** → **Generate new token**.
2. Name: `Animation Studio phone`. Expiration: 90 days.
3. Repository access: **Only select repositories** → `shorts-studio-cloud`.
4. Repository permissions: **Contents: Read and write**, **Actions: Read-only**. Optional, only for the
   **Connections** page (saving free keys from the phone): **Secrets: Read and write**. Everything else: No access.
5. Generate it, copy it, and paste it in the app's **Settings** (⚙︎) together with
   Owner `menachemjacobs770` and Repository `shorts-studio-cloud`. Tap **Save & test**.

The key stays in this phone's Safari storage and is only sent to api.github.com. If the phone is
lost, delete the key on github.com and access stops at once. The **Forget key** button removes it
from the phone.

## Make a Short

1. **＋ New Short** → type the idea → pick length, tone and ending → **✨ Write it for me**.
   The **educational** tone makes a Short that teaches one true, simple fact, with the key words on screen
   (check the facts before you post it).
2. The project page shows the current stage: waiting for a cloud machine → Writing the story →
   Planning the shots → rendering. You can close the app; it continues on GitHub.
3. When it's done, tap **▶ Play**: the video plays right in the app (pause, drag to any moment, full screen,
   **↺ 5 s** to rewind). The project keeps both the latest **Draft preview** and the latest **Final video**.
   - **Save to Photos…** opens the share sheet: choose **Save Video**.
   - **⬇ Download** saves the file to Files → Downloads.
   - Videos come from your private repository with your own key; nothing is made public. The copy on
     GitHub (Releases) is only a backup.

## Change it

- **Funnier**, **Faster**, **New ending** and **Clearer without sound** are one-tap rewrites.
- Or type any change ("make the cat win at the end").
- Choose **Only shot N** to redo a single scene and keep the rest.
- Each change writes a new version, then renders a new preview.
- **Quick preview** renders a fast, small test video; **Final video** renders the full-quality 1080×1920 Short.
- **Copy & paste AI (manual fallback)** works with any free chatbot if the automatic writer ever fails.

## How long it takes, and the free limit

- Measured on GitHub's free 2-core machines:
  - A whole new Short (story, shots, saving and the preview video) usually takes **10–30 minutes**.
  - GitHub's free machines vary about 3× in speed, so the same request can take 10 minutes one
    time and 30 the next.
  - The preview video itself takes under a minute.
- The progress card shows every step, the elapsed time and any retry with its reason. After a
  few completed runs it also shows an estimate of the time left, based on your own past runs.
- GitHub Free gives private repositories **2,000 minutes a month**. That's roughly 60–150 Shorts.
  When the minutes run out, GitHub pauses until next month. Nothing is charged unless a payment
  method and spending limit are added on purpose.
- Usage: github.com → Settings → **Billing and licensing** → Usage.

## What needs the Chromebook

**Works with the Chromebook off (everything on this page):**
- the animation studio: ideas, AI writing, characters, previews, changes, final render and download

**Needs the Chromebook on (the desktop website at http://127.0.0.1:8000):**
- uploading your own long videos and cutting them into Shorts
- the desktop library
- the full manual editors

Moving those to the cloud needs an always-on server (see `docs/CLOUD_PLAN.md`). That costs money or
needs an Oracle Free Tier sign-up, so it waits for your approval.

## If something goes wrong

- **"Load failed" / "Couldn't reach GitHub":** check the internet connection, then **Try again**.
- **"GitHub rejected the access key":** the key expired (90 days); make a new one.
- **"The assistant couldn't finish":** tap the button again, or use the copy & paste fallback.
  The cloud records the reason in the project.
- **Stuck for over 100 minutes:** the app marks it failed by itself; just retry.


## New in December 2026

- **Lip sync:** mouths now follow each sound the voice makes (closed lips on m, b, p; teeth on the lip for f, v).
- **Quality check:** the Script card shows a director's read-through before rendering (story logic, facts,
  objects, actions, pacing). Nothing blocks a render. "Copy fact-check prompt" lets ChatGPT or Claude check the
  facts when no AI key is set up.
- **Shots:** change one shot (lines, timing, actions, faces, camera, on-screen text) or tap "Redo with AI". The
  next render redraws only the shots you changed, so it's much quicker.
- **Facts without an AI key:** after pasting the fact-check prompt into ChatGPT or Claude, paste its answer into
  the Quality check and tap **Use the answer**. Wrong or misleading lines get a suggested correction.

## New: the home screen tiles (December 18, 2026)

- **＋ New Short**: one idea, as before.
- **Several at once**: up to 5 Shorts in one go.
  - **A (free, best):** type your ideas, copy the prompt into ChatGPT or Claude, paste the whole answer back.
  - **B:** let the cloud write each idea.
  - With **Autopilot** on, the cloud also renders each final video, unless the Quality check still lists a
    problem to fix or facts nobody has checked. Those Shorts wait for you, with the reason on the project page.
- **Calendar**: choose Shorts a week, a time and how far ahead; **Plan it** fills the days.
  - Finished Shorts go first, then ideas from Viral research.
  - With your channel connected, the days are your viewers' best weekdays.
  - **Add to iPhone Calendar** gives you reminders one hour before each slot.
- **Viral trends**: real numbers from YouTube about what's working now. These are formats to learn from,
  never videos to copy; nothing guarantees views.
- **Your channel**: views, watch time, subscribers, the best weekdays, and how long people keep watching each Short.
- **Dashboard**: typical generation times, which AI writer did the work, YouTube quota, and GitHub minutes used
  this month (of the free 2,000).
- **Connections**: free keys and your YouTube connection. Keys are encrypted on the phone and saved as
  secrets of your private repository; nobody can read them back.

## Posting a Short (the Publish card)

- Uploads from the app are **switched off**: your YouTube connection is read-only, so the app can't post,
  edit or delete anything on your channel.
- The card gives you the manual way: **▶ Play → Save to Photos**, **Copy title & description**,
  **Open YouTube**, then **Mark as posted** (the calendar keeps track).

## Free keys and accounts (simple steps are on the Connections page)

| What | Where | Who can get it | What it costs |
|---|---|---|---|
| Fast AI writer | console.groq.com → API Keys | anyone who accepts Groq's terms | free plan, no card |
| Backup writer (optional) | aistudio.google.com/apikey | 18+, in a country where the Gemini API is offered | free tier, no billing |
| Viral research | Google Cloud → enable YouTube Data API v3 → API key | any Google account | free (10,000 units a day) |
| Your channel | Google Cloud → OAuth client (Web application) | the Google account that owns the channel | free |

- **YouTube connection:** do it once in **Safari**, not the Home Screen app, because Google can't send you back
  to a Home Screen app. In test mode the connection ends after 7 days; **Publish app** on Google's Audience page
  avoids that. The "unverified app" warning is expected for your own personal app.
- **What it can do:** Google's screen asks for two read-only permissions only: "View your YouTube account" and
  "View YouTube Analytics reports". Nothing can be uploaded, edited or deleted.
- **Where your secrets go:** the client secret and Google's one-time code are encrypted on the phone and saved as
  secrets of your private repository. The cloud swaps the code for the lasting connection, which never reaches
  the phone or this website; it is stored encrypted in your private repository and hidden in GitHub's logs.
  Nothing secret stays in Safari.
- **Disconnect** (Connections) cancels the connection at Google and deletes it. You can also remove the app at
  myaccount.google.com/permissions at any time.
- Your GitHub key needs **Secrets: Read and write** for the Connections page (see Sign in).
