# Arkon graphical Chrome lane (prototype)

Goal: real GUI Chromium in a browser-streamed Linux desktop, enough RAM
to actually run it (Chrome wants >=2GB shm, 4GB RAM comfortable).

## Run (manual, on an allowed free lane)
1. Start the host yourself (e.g. GitHub Codespace 4-core/16GB — quota
   burns while it runs; stop it when done. No auto-restart bots.)
2. Set GRAPHICAL_CHROME_USER / GRAPHICAL_CHROME_PASSWORD in the host's
   secret store (never in this repo).
3. `docker compose up -d` in this folder.
4. Open forwarded port 3000 through the platform's authenticated
   forwarding; log in; launch Chromium from the XFCE desktop.
5. `docker compose down` + stop the host when finished.

## Honest limits
- Persistence = ./config volume on the host disk only; Codespaces
  storage counts against quota and idle hosts stop.
- This is a prototype config, not device-proven. Afraz's screen decides.
- Never expose port 3000 publicly without auth; localhost bind above.
- Automation must obey each site's terms; no fake age/accounts.

## Local laptop companion (Afraz's own machine, his step to install)
Two routes, nothing installed without Afraz/Shohel doing it:
1. Webtop compose above on the laptop (Docker Desktop) — desktop in a
   browser tab at localhost:3000, full multi-tab Chromium, device RAM.
2. Chromium remote debugging: launch Chrome with
   --remote-debugging-port=9222 --user-data-dir=<separate profile>,
   then a local agent can list/open/close tabs via http://localhost:9222.
   Keep it localhost-only; never expose the debug port to the network,
   and use a separate profile, not his main logged-in profile.

## Axlion Browser panel honest limits
Server Chromium screenshot head: click/type/scroll parity is replayed
actions, not a live video stream; no audio; cross-origin sites cannot
be iframed with device GPU. Tabs/history/closed-stack now persist on
the device (localStorage) and restore after reload on phone/laptop.
