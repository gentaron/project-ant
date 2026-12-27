# Relay chat
Node 22+, node relay-chat.js → http://127.0.0.1:8787/chat.html
Single-user host only. Local CPU requests trust loopback. Never expose port 8787.
For managed startup install llama-server (d1 tested on b13731) and fermion-research,
set any subset of RELAY_D1_FILE, RELAY_GSQ_FILE, RELAY_NEUTRINO_FILE to verified
absolute weight paths on persistent storage and run node cpu-pool.js instead.
Ports 8081/8083/8082 respectively. Avoid loading all models without sufficient RAM.
No downloads by Relay. Use licensed weights. CPU auto uses d1 when both generators
and d1 are configured, otherwise GSQ first. No retry on error.
Production requires RELAY_INFERENCE_TOKEN (32+ characters) and for each X in
D1, GSQ, NEUTRINO set RELAY_X_URL (HTTPS origin without slash),
RELAY_X_TOKEN (32+ chars), optional RELAY_X_MODEL and RELAY_X_FREE_ONLY=true
only after verifying hard zero billing at host. Use authenticated private gateways.
External providers require independent setup per INFERENCE.md.
Session history is tab-local. Stop cancels reception only. No shell or workflow dispatch.
