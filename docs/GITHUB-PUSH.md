# Pushing to GitHub

One-time: install Git (https://git-scm.com/downloads) and create an **empty private** repo on github.com
(no README, no .gitignore, no license) named `nirman-one-erp`.

```
cd nirman-one-erp
git init -b main            # skip if this folder already has .git
git add .
git status                  # confirm .env is NOT listed
git commit -m "Initial commit: Nirman One ERP"
git remote add origin https://github.com/<your-username>/nirman-one-erp.git
git push -u origin main
```
Authentication: when asked for a password, use a **Personal Access Token** (GitHub → Settings → Developer settings), or sign in via Git Credential Manager.

Checklist before pushing
- `.env` is git-ignored (verify with `git status`). Never commit real passwords or secrets.
- Keep the repo **private** — it contains your product spec and business logic.
- After the first push, the **CI** workflow (`.github/workflows/ci.yml`) runs typecheck + tests + migration on every push. Check the Actions tab.
