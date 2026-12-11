# Fieldnote Newsroom

A lightweight newsroom website with a protected editor, public article pages, and media uploads. It runs on Node.js without third-party packages.

## Run it

Use Node.js 20 or newer. Set an editor password of at least 12 characters, then start the server:

```sh
ADMIN_PASSWORD='choose-a-long-private-password' npm start
```

Open `http://localhost:3000`. To use it from another phone or computer on the same Wi-Fi, open `http://<computer-local-ip>:3000` on that device. The editor sign-in button uses the `ADMIN_PASSWORD` value.

Stories and uploaded media are stored in the `DATA_DIR` directory (defaults to `data/`). Back up this directory to retain your work. The server accepts media up to 250 MB each.

## Deploy on Render

This project includes a Render Blueprint in `render.yaml`. Push the repository to GitHub, then in Render choose **New → Blueprint** and select that repository. The Blueprint creates a paid Node.js web service with a 1 GB persistent disk mounted at `/var/data`; set a strong `ADMIN_PASSWORD` during setup. The persistent disk is server storage—not your phone's storage—and its capacity and cost are limited by the Render disk plan. The app shows current disk availability in the editor. Back up the disk separately; this app does not provide managed backups or high availability.

The public website URL is assigned by Render after deploy. Enable HTTPS (Render provides it for its service domains) and use that URL for TikTok's callback configuration.

## Connect TikTok

Direct posting uses TikTok's Content Posting API and requires a TikTok developer app with the `video.publish` scope, approval for direct posting, and the TikTok account owner's consent. Create/configure the app in the TikTok developer portal, add its redirect URL as `https://YOUR-RENDER-DOMAIN/api/tiktok/callback`, then set `TIKTOK_CLIENT_KEY`, `TIKTOK_CLIENT_SECRET`, and `TIKTOK_REDIRECT_URI` in Render's environment settings. Never commit the client secret or paste it into source code. After redeploying, sign in, connect TikTok, save a story with a video, choose an allowed privacy setting, and submit it from the editor. TikTok can restrict unreviewed apps to private posts; public posting depends on TikTok's app review and account eligibility.

## Current capabilities and limits

- Write and edit drafts, format a pasted script into editable article paragraphs, and publish story pages.
- Add one image, video, and audio file to each story. Public pages play the uploaded media and have a phone-friendly share button.
- Choose a one- or two-presenter newsroom visual on the story page. Presenter graphics are a layout preview, not generated AI video.
- Install the site on a phone and cache its app shell. Publishing and media uploads still need an internet connection.
- Connect an approved TikTok Content Posting API app and upload a saved story video directly to TikTok. The TikTok developer app, account authorization, and platform approval are external prerequisites.

Script formatting is local text formatting, not AI rewriting or transcription. Generating realistic presenter video or combining media into a finished social video still requires a separate AI/rendering service. This app does not collect TikTok credentials; access tokens are stored on the server's persistent disk.
