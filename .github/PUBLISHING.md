# How to Set Up Auto-Publishing to Chrome Web Store

Once configured, your release workflow is:
```
git tag v2.1.0
git push origin v2.1.0
```
→ GitHub automatically packages and submits to Web Store. Done.

---

## Step 1 — Get your Extension ID

1. Go to https://chromewebstore.google.com/devconsole
2. Click your TabFlow listing
3. The URL contains your extension ID:
   `https://chrome.google.com/webstore/devconsole/xxx/YOUR_EXTENSION_ID/xxx`
4. Save it — you'll need it in Step 4.

---

## Step 2 — Create Google Cloud OAuth credentials

The Web Store API requires OAuth. This is a one-time setup.

**2a. Create a project**
1. Go to https://console.cloud.google.com
2. Create a new project called "TabFlow Publisher" (or any name)

**2b. Enable the Chrome Web Store API**
1. Go to APIs & Services → Library
2. Search "Chrome Web Store API"
3. Click Enable

**2c. Create OAuth credentials**
1. Go to APIs & Services → Credentials
2. Click "Create Credentials" → OAuth client ID
3. Application type: **Desktop app**
4. Name: "TabFlow Publisher"
5. Click Create
6. Download the JSON — you'll see `client_id` and `client_secret`

---

## Step 3 — Get a Refresh Token

Run this in your terminal (replace with your actual client_id and client_secret):

```bash
# Install the helper (one-time)
npm install -g chrome-webstore-upload-cli

# Authenticate — this opens a browser window
npx chrome-webstore-upload-cli init \
  --client-id YOUR_CLIENT_ID \
  --client-secret YOUR_CLIENT_SECRET
```

Follow the browser prompts. At the end it prints a **refresh token** — save it.

---

## Step 4 — Add secrets to your GitHub repo

Go to your GitHub repo → Settings → Secrets and variables → Actions → New repository secret

Add these four secrets:

| Secret name | Value |
|---|---|
| `CHROME_EXTENSION_ID` | Your extension ID from Step 1 |
| `CHROME_CLIENT_ID` | From the OAuth JSON in Step 2 |
| `CHROME_CLIENT_SECRET` | From the OAuth JSON in Step 2 |
| `CHROME_REFRESH_TOKEN` | From Step 3 |

---

## Step 5 — First manual upload (required once)

The Chrome Web Store API cannot create a *new* listing — it can only update existing ones.
So you need to do the very first submission manually:

1. Go to https://chromewebstore.google.com/devconsole
2. Click "New item"
3. Upload `TabFlow-extension.zip` (the one we already built)
4. Fill in the listing details from `store-listing-copy.md`
5. Submit for review
6. After approval, grab your Extension ID → add to GitHub secrets

After that, every future release goes through GitHub Actions automatically.

---

## Step 6 — Release a new version

```bash
# Make your code changes, commit them
git add .
git commit -m "Add new feature"
git push

# When ready to release:
git tag v2.1.0
git push origin v2.1.0
```

GitHub Actions will:
1. Update the version in manifest.json to match your tag
2. Package extension/ into tabflow.zip
3. Create a GitHub Release with the zip attached
4. Submit the zip to Chrome Web Store
5. Users get the update automatically within ~1 hour of approval

---

## Controlling when updates go live

In `publish.yml`, the last line is:
```yaml
publish: true   # change to false to submit but NOT publish yet
```

Set `publish: false` if you want to review the submission in Dev Console before it goes live to users.

---

## Troubleshooting

**"Extension not found"** → Check your CHROME_EXTENSION_ID secret matches the one in Dev Console

**"Invalid credentials"** → Your refresh token may have expired. Re-run Step 3.

**"Package is invalid"** → Usually means manifest.json has an error. Test locally first with Load unpacked.
