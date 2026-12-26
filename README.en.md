# dsh-oauth

Subscription accounts, third-party model platforms, and a takeover of DSH's Models page: fetch models and fill their parameters in one click.

## Features

- **Models page takeover**: a **Model parameters** row inside every provider card on Settings → Models, with a preview of the diff before one click fills it; **Fill all** covers every declared route.
- **Fetch models and parameters**: reads the route's own model listing (OpenAI / Anthropic / Gemini / LiteLLM / enriched gateways), the installed pi-ai catalog, the public models.dev directory, and vendor conventions. Every value shows its source.
- **What gets filled**: context window, output cap, input modalities, thinking levels (with their wire spellings), and protocol compatibility switches.
- **Fill-only by default**: declared values are never overwritten; proposals are validated against the adapter's rules, unusable levels are dropped, and the previous array is kept for rollback.
- **Custom routes managed in one place**: hand-declared `llm-pi-ai` routes appear as **Custom route** in the OAuth panel, where their parameters can be fetched too.
- **Subscriptions and keys**: browser sign-in, device code, plan/API keys, and reuse of local CLI authorization. Credentials stay in the host credential store.
- **Usage**: plan windows, allowances, and balances come from read-only provider APIs; no inference is sent to probe them.

## Install

```sh
dsh plugin --profile desktop add @lks347/dsh-oauth
```

Offline:

```sh
tarball=$(npm pack --quiet)
dsh plugin --profile desktop add "$PWD/$tarball" --offline
```

Restart DSH after installing.

## Usage

**Fill model parameters**

1. Open Settings → Models and find the provider card.
2. Press **Preview** to see which fields would change and where they come from.
3. Press **Fill**. Declared fields stay as they are, and the page refreshes itself.

Use **Fill all** at the end of the list to update every declared route at once (vendor guesses are excluded).

**Add a provider**

1. Settings → Models → **Add model provider**, then pick a catalog provider or **Custom model API** and fill in the endpoint, protocol, and models.
2. After saving, press **Fill** on that card for context window, output cap, and thinking levels.

**OAuth panel**

The **OAuth** section (or `/oauth/`) signs in subscriptions, connects plan keys, reuses local authorization, fetches models, and reads usage. Custom routes are listed there as well.

## Compatibility

- The minimum DSH version is `0.2.0-rc.2`. The manifest has no upper bound. Compatibility depends on the credential, authorization and model catalog APIs provided by the running DSH.
- Models page extensions use the slots provided by the host. If those slots are absent, the OAuth panel remains available at `/oauth/`.
- [Validation records](docs/VALIDATION.md) list the releases and offline scenarios tested.

## Docs

- [Model parameter completion](docs/CAPABILITIES.md)
- [Connections and support](docs/CONNECTIONS.md)
