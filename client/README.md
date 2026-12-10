# Ledgerline web client

Ledgerline turns Indian bank alerts and UPI screenshots into a personal spending ledger. The client displays money in INR and groups entries by Indian calendar dates.

## Local development

Run these commands from the repository root with Node.js 24 and the API's local environment configured.

```sh
npm ci
npm run dev -w server
```

In a second terminal:

```sh
npm run dev -w client
```

Open [localhost:5173](http://localhost:5173). The client defaults to the API on port 4000. To choose another API, set `VITE_API_URL` in `client/.env.local` and allow the client origin in the API's `CLIENT_ORIGIN` setting.

Create an account and open **Import → Try sample alerts → Import alerts** to fill a December 2026 ledger. Open **View transactions** to jump to that month.

## Checks and deployment

```sh
npm run typecheck -w client
npm run build -w client
```

For Vercel, select the `client` workspace, keep the shared workspace available to the build, and set `VITE_API_URL` to the deployed API origin. The build writes `client/dist`. The SPA rewrite in `vercel.json` handles direct visits to client routes.
