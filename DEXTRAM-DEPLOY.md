# Dextram deploy — free real domains

Axlion Dextram 3.2 builds the app (Live Maker); `shared/dextramDeploy.mjs`
plans the deploy. It never publishes by itself and never buys anything.

## Options (all $0, HTTPS included)
| Host | Free real domain | Backend? | Watch out |
|---|---|---|---|
| Vercel Hobby | `name.vercel.app` | Yes (functions) | 200 projects, 100 deploys/day, 100 GB/mo; personal/non-commercial only |
| GitHub Pages | `user.github.io/repo` | No, static only | Public repo (source visible), site <=1 GB |
| Cloudflare Pages | `name.pages.dev` | Yes (Functions) | 100 projects, 500 builds/mo; account email unverified today |
| Netlify Free | `name.netlify.app` | Yes | 300 credits/mo hard cap, all sites pause at zero |

Custom domain (e.g. `myapp.com`) is never free to register — pipeline only
supports bring-a-domain-you-own + DNS. Free route = provider subdomain.

## Pipeline
1. Dextram writes files -> Live Maker preview (sandboxed iframe).
2. `validateDeployFiles`: path jail, `.env`/secret-pattern scan
   (Groq/sk-/GitHub/AWS/private-key), 2000-file / 16 MiB caps.
3. `planDeploy`: backend detected -> Vercel; static -> GitHub Pages.
   Status stays `awaiting-approval` with `action: null` until Afraz
   approves the exact target + URL.
4. Publish route: GitHub repo push (connector snapshot, text <=16 MiB)
   -> host auto-deploys. One-time Afraz clicks: Vercel/Netlify/Cloudflare
   repo import, or GitHub Pages enable in Settings (connector cannot
   create repos, write workflow files, or create Vercel projects —
   observed refusals, see custom connector amendments).
5. Verify live URL returns 200 + app title. Push != deployed.
6. Secrets only in host env vars (Production scope), redeploy after
   adding; never in repo/chat/browser variables.

## Not wired yet
Live Maker "Deploy" button + chat tool calling planDeploy and showing the
approval card. Planner + tests are ready (tests/dextram-deploy.test.mjs).
