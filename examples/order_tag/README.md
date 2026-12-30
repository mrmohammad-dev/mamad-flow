# Add a local Python plugin

Inspect [the example](order_tag.py) before installing it. A plugin is trusted Python code with full access to the local account. It can run during tests. Keep functions deterministic and avoid side effects.

From the repository root in an activated virtual environment, run these commands.

```sh
python -m pip install . ./examples/order_tag
python -m mamad_flow --plugin order_tag
```

Open **Templates → Plugins**, enable **Order tag** and insert it after **New order**. Set the input to `{{ input.order_id }}` and the output field to `tag`. Test with `{"order_id":"ab42","customer":"Sara","amount":2500000}`. The step output is `{"tag":"MF-AB42"}`.

Each entry point in `mamad_flow.plugins` exports a `Plugin` object. Its function accepts a string and returns a string. A raised exception stops the step. Supply `--plugin order_tag` on each launch. Remove or disable dependent automatic flows before uninstalling.
