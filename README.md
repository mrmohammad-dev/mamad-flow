# Mamad Flow

[![Tests](https://github.com/mrmohammad-dev/mamad-flow/actions/workflows/test.yml/badge.svg)](https://github.com/mrmohammad-dev/mamad-flow/actions/workflows/test.yml)
[**راهنمای فارسی**](docs/FA.md) · [Examples](#six-starter-workflows) · [Execution model](docs/ENGINE.md) · [Build a plugin](examples/order_tag/README.md)

Route orders, validate invoices, or send a digest from a local model. Mamad Flow runs on your computer with Python and SQLite. Use the English or Persian editor to connect steps, replay sample orders, and inspect the path each order took.

![The editor showing a successful priority order and the skipped standard branch](docs/editor.png)

## First run

Install **Python 3.11 or newer**. The first launch installs Python packages into a project-local virtual environment. The editor, fonts and examples ship in the repository. No Node installation, account, model or paid API key is needed for the demo.

```sh
git clone https://github.com/mrmohammad-dev/mamad-flow.git
cd mamad-flow
python start.py
```

Open [127.0.0.1:8787](http://127.0.0.1:8787). On Windows, double-click **Mamad Flow.bat**. On Linux and macOS, use `python3` if needed. Stop with Ctrl+C. To use a different local folder or port, run `python start.py --data ./data --port 8789`.

1. Click **Test run** in the preloaded **Order routing** workflow. The sample total of 2,750,000 takes the priority branch.
2. Open **Test input**, change `amount` to `900000` and click **Test once**. The amount is below 2,000,000 so this run takes the standard branch.
3. Compare both entries in **Records**. Open a row under **Runs** to inspect the input, attempts, outputs and skipped steps.
4. Click the **+** on an edge to insert a step. Drag a new step from the palette and connect the dots to create another path. Use **Version history** to restore a saved graph into the editor.

Test runs simulate HTTP, email, Telegram and AI. They still execute enabled plugins and write local records marked **Test**. Running saves edits, and saving an active workflow pauses new automatic launches. Choose **Run live** only after reviewing the connections and sample payload. Live calls may incur provider charges.

## Six starter workflows

| Template | What it does | Setup for live use |
| --- | --- | --- |
| Order routing | Sort orders into two collections by amount | None for manual runs |
| Support triage | Send urgent tickets to Telegram and log routine tickets locally | Bot token and chat ID |
| AI digest | Summarize notes with a local model and email the result | Local chat completion server and SMTP |
| API snapshot | Save a JSON response every hour | Fixed HTTPS destination |
| Iranian contacts | Convert Persian and Arabic mobile digits to `+98` | Enable **Iranian mobile** in **Plugins** before testing |
| Invoice check | Stop before saving an invoice if the total is zero or negative | None |

<details>
<summary>View the template library</summary>

![Local template gallery](docs/library.png)

</details>

## Incoming orders

Open **Activation** on the sample workflow. Click **Generate key**, copy it now, then **Activate live runs**. Copy the displayed POST endpoint into `FLOW_URL` and set `FLOW_KEY` privately in your shell.

```sh
curl -X POST "$FLOW_URL" \
  -H "Authorization: Bearer $FLOW_KEY" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: demo-order-47" \
  --data '{"order_id":"47","customer":"Sara","amount":2300000,"currency":"IRT"}'
```

A `202` response contains a run ID. A repeat with the same workflow, key and payload returns the original ID. Reusing the key with a different payload returns `409`. Use a fresh key for a new order. Rotating the bearer secret invalidates the previous one. Incoming webhooks are local by default.

## Data and deployment

- **One trusted user, one running process per data folder.** The workspace has no account login. Keep the editor on loopback. Other programs or users on the same host may be able to access it. Do not expose the port to the internet.
- **Storage.** `data/flow.sqlite3` contains graph history, runs, payloads, outputs, records and connection credentials. Credentials are stored without application-level encryption. Restrict access, use disk encryption and stop the app before backing up the entire data directory. The app does not automatically purge history.
- **Sharing.** Workflow exports remove connection references. Review sample data, prompts, URLs in text fields and other manually entered values before sharing a file. Remote responses can contain private information. Imports start inactive.
- **Delivery.** Resume reuses successful steps from a frozen run. After an interrupted external delivery, check the destination before resuming. See [execution and recovery](docs/ENGINE.md).
- **Local AI.** Set an OpenAI-compatible loopback origin such as `http://127.0.0.1:11434` and a locally installed model ID. The connector appends `/v1/chat/completions`. Verify that your server uses local inference. No model weights are bundled.

### Docker

```sh
docker compose up --build -d
docker compose logs -f flow
docker compose down
```

Compose publishes on `127.0.0.1:8787` and persists data in a named volume. Container loopback points inside the container. Use the Python launcher to reach an AI server running on the host.

### Development

The Python package includes the production bundle. Rebuild it when changing `web/`. CI compares the generated files with the checked-in assets.

```sh
python -m venv .venv
. .venv/bin/activate
python -m pip install ".[test,browser]"
ruff check .
python -m unittest -v
(cd web && npm ci && npm run build)
python -m playwright install chromium
python tests/browser_smoke.py
```

The browser check uses a temporary database. You can set `CHROMIUM_PATH` to an existing Chromium executable. Tests use simulated destinations for mail and messaging.

Frontend sources use React, React Flow and Lucide. Bundled dependencies and fonts carry their [own notices](mamad_flow/static/THIRD_PARTY.txt) including a separate [Vazirmatn license](mamad_flow/static/OFL.txt).
