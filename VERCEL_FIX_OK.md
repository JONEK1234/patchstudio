# Verifica aggiornamento Vercel

Questo file conferma che il push da PatchStudio a GitHub contiene le correzioni per Vercel e mobile:

- `package.json`: `esbuild` aggiornato a `^0.28.0` (risolve l'errore `ERESOLVE` con `vite@8.4.6`).
- `src/components/GitHubView.tsx`: cleanup `AbortController`, controllo risposta JSON su `/api/auth/status`, fallback sicuro su `project.github` e disattivato `autoComplete="on"` / `name="password"` che mandavano in crash i browser mobile su Vercel.
- `src/utils/githubSync.ts`: disattivate le chiamate `navigator.credentials` / `PasswordCredential` su HTTPS top-level e conversione `utf8ToBase64` a blocchi.
- `src/utils/storage.ts`: stima rapida dimensione progetti prima di `JSON.stringify` per evitare picchi di RAM su telefono.
