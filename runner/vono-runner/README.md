# Vono runner prep

Prep only — nothing here burns GPU. `server.py` (stdlib only) matches
the live contract in `netlify/lib/vono.mjs`: `POST /vono/synthesize`,
bearer token, plain mode only, adapter sha pinned per voice
(vono-0-2 `8e127677…`, afraz B-plain `13e24342…`), honest 503 until a
synth command is configured. Never substitutes external voice as Vono.

## Afraz steps when he approves a GPU lane
1. On the lane (Kaggle/Render/Lightning free), stage CosyVoice2 +
   `adapter-best.pt`; verify its sha256 matches the voice being served.
2. Write the synth script: JSON on stdin `{text, voiceId, mode}`,
   WAV bytes on stdout, plain mode only. Point `VONO_SYNTH_CMD` at it,
   set `VONO_ADAPTER_PATH` + `VONO_RUNNER_TOKEN` on the lane.
3. Run `python3 server.py` (PORT env), expose its HTTPS URL.
4. Paste `VONO_RUNNER_URL` + same `VONO_RUNNER_TOKEN` in Vercel
   Production env, redeploy. Values never go in chat or the repo.
5. First line needs his approval tap in Axlion (approved:true gate).
