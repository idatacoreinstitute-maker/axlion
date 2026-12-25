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
