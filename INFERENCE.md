# RELAY: free-only inference (disabled by default)

This addition does not change the existing compute planner or quantum monitors. The separate browser screen is /inference.html; the authenticated JSON endpoint is GET/POST /api/inference. POST accepts only prompt, provider (auto/openrouter/groq), and mode (chat/agent). The agent harness is deliberately bounded to plan and answer, without tools, side effects, retries, or loops. No model download or local inference.

## Safety and activation
Do not activate until each account is actually free-only. Do not buy credits or add payment methods. Use **Production-only** Vercel secret environment variables, never expose keys in source/browser/chat. Preview deployments remain disabled.

- RELAY_INFERENCE_ENABLED: true only after setup; remove/set false for emergency stop and redeploy.
- RELAY_INFERENCE_TOKEN: random >=32-character access token; only the owner receives it.
- RELAY_LEDGER_REPO: dedicated **private** GitHub repository under gentaron, default branch main, not connected to Vercel. Create relay-inference-ledger.json with the initial content below once; do not reset counters during normal operation.
- RELAY_LEDGER_TOKEN: fine-grained GitHub token restricted to that private repository, Contents read/write only. Every reservation uses a blob-SHA compare-and-swap; unknown writes stop, as do competing calls. No prompts, keys or output saved in ledger.
- OPENROUTER_API_KEY: dedicated zero-budget (credit limit $0) key, no paid funding/BYOK; the live key endpoint must report limit, remaining credit and usage all zero before each request. The only model is openrouter/free, with zero price ceilings, no paid fallback, and zero response cost required. If the API/account does not support zero-limit free usage, it stays stopped.
- GROQ_API_KEY: optional, separate free-only organization with no payment method; never upgrade it. Keep absent unless confirmed.
- GROQ_FREE_ONLY: true only after checking the Groq Console billing page.
- GROQ_FREE_VERIFIED_UNTIL: UTC ISO timestamp no more than 24 hours ahead, after verifying the free plan and organization limits. Remove the Groq key if billing is enabled. No documented inference API proves plan status, so operator verification is necessary; there is no unconditional software guarantee if the organization is upgraded externally. If this residual risk is unacceptable, keep Groq disabled.

Initial ledger (create once):
```json
{"version":1,"revision":0,"events":[],"halted":false,"inflight":false}
```

Quota caps (rolling windows, conservative 10% reserve for documented free tier): OpenRouter 18/min, 45/24h; Groq 9/min, 90/24h, 7,200 tokens/min and 180,000 tokens/24h. Groq is fixed to openai/gpt-oss-20b; confirm the organization's actual limits are at least these values before enabling. The ledger counts attempted calls before dispatch, with a conservative 3,600 token reservation per call, never refunding attempts. Agent reserves both calls up front. External use is not tracked, so dedicate keys/organization to this service; provider rejections stop globally. OpenRouter may have lower per-model availability. Quota exhaustion returns 429; no paid model or automatic retry. Upstream errors, missing usage, nonzero cost, unknown completion, expired verification latch the global stop. A crash leaves a durable inflight lock. Clear a safety lock only after disabling inference, verifying no in-flight calls and reviewing provider usage; preserve all events and increment revision. Then re-enable consciously.

The service itself uses the existing Vercel and GitHub plans; their independent hosting limits still apply. No new paid services, payment methods, credits or subscriptions are required or created.

## Test
```sh
node --test test/free-inference.test.js
```
Mock-provider tests only: no live API calls, no spend, and no secret required.

Official docs: https://openrouter.ai/collections/free-models/ ; https://openrouter.ai/docs/faq ; https://console.groq.com/docs/rate-limits ; https://console.groq.com/docs/billing-faqs .
