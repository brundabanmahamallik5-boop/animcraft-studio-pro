# AnimCraft Studio Pro

Mobile-first Adobe Animate CC-style 2D animation studio web app (PWA + Canvas + Timeline + Symbols + Tweens + Cloud Sync).

## Run Locally

```bash
npm install
npm start
```

Open `http://localhost:8080`.

## Deploy to Google Cloud Run (Any Account)

1. Update `firebase-applet-config.json` and `.firebaserc` if you want to connect your own Firebase project & Firestore database.
2. Deploy to Cloud Run:

```bash
gcloud run deploy animcraft-studio --source . --region asia-east1 --allow-unauthenticated
```
