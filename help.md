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
4. Repository permissions: **Contents: Read and write**, **Actions: Read-only**. Everything else: No access.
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
