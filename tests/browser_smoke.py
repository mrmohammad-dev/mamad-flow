"""Exercise the bundled editor against a throwaway local database."""

import json
import os
import socket
import subprocess
import sys
import time
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.error import URLError
from urllib.request import urlopen

from playwright.sync_api import expect, sync_playwright


def exercise(p, url):
    p.set_default_timeout(9000)
    errors = []
    p.on("pageerror", lambda error: errors.append(str(error)))
    p.goto(url, wait_until="networkidle")

    def click(name):
        p.get_by_role("button", name=name, exact=True).first.click()

    click("Test run")
    expect(p.locator('[data-node="priority"].success')).to_be_visible()
    p.locator(".run-summary").click()
    expect(p.locator("dialog .summary-row")).to_have_count(5)
    click("Close")
    click("Test input")
    field = p.locator("textarea")
    payload = json.loads(field.input_value())
    field.fill('{"amount":9007199254740993}')
    click("Test once")
    expect(p.locator(".errorbox")).to_contain_text("keep all digits")
    payload["amount"] = 1200000
    field.fill(json.dumps(payload))
    click("Test once")
    expect(p.locator('[data-node="standard"].success')).to_be_visible()
    expect(p.locator('[data-node="priority"].skipped')).to_be_visible()
    click("Records")
    expect(p.locator(".history details")).to_have_count(2)
    click("Editor")
    p.locator(".wire.out").first.click()
    click("Insert a step here")
    p.locator("dialog .choice").filter(has_text="Delay").click()
    expect(p.locator(".step")).to_have_count(6)
    expect(p.locator(".wire")).to_have_count(5)
    click("Undo")
    expect(p.locator(".step")).to_have_count(5)
    click("Redo")
    expect(p.locator(".step")).to_have_count(6)
    click("Save")
    expect(p.locator(".foot")).to_contain_text("v2")
    click("Version history")
    p.locator("dialog .listrow").filter(has_text="v1").get_by_role("button").click()
    expect(p.locator(".step")).to_have_count(5)
    click("Save")
    expect(p.locator(".foot")).to_contain_text("v3")
    click("Templates")
    expect(p.locator(".library button")).to_have_count(6)
    click("Plugins")
    p.locator("dialog .listrow").filter(has_text="Iranian mobile").get_by_role("button").click()
    expect(p.locator("dialog")).to_contain_text("Disable")
    p.locator("dialog").get_by_role("button", name="Templates", exact=True).click()
    p.locator("dialog .library button").filter(has_text="Iranian contacts").click()
    expect(p.locator(".name")).to_have_text("Iranian contacts")
    click("Test run")
    expect(p.locator(".run-summary .success")).to_be_visible()
    click("Records")
    p.locator(".history summary").click()
    expect(p.locator(".history pre")).to_contain_text("+989121234567")
    click("فارسی")
    expect(p.locator("html")).to_have_attribute("lang", "fa")
    p.set_viewport_size({"width": 390, "height": 838})
    expect(p.locator(".react-flow__handle-bottom").first).to_be_visible()
    p.locator('[data-node="mobile"] .node-body').click()
    expect(p.locator("dialog")).to_contain_text("تنظیم مرحله")
    click("بستن")
    click("قالب‌ها")
    p.locator("dialog .library button").filter(has_text="تفکیک سفارش‌ها").click()
    expect(p.locator('[data-node="priority"]')).to_contain_text("صف اولویت‌دار")
    click("اجرای تست")
    expect(p.locator('[data-node="priority"].success')).to_be_visible()
    assert not errors, errors


def main():
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    url = f"http://127.0.0.1:{port}"
    with TemporaryDirectory() as tmp, sync_playwright() as pw:
        command = [sys.executable, "-m", "mamad_flow", "--data", tmp, "--port", str(port)]
        server = subprocess.Popen(command, cwd=Path(__file__).resolve().parents[1])
        try:
            for _ in range(100):
                if server.poll() is not None:
                    raise RuntimeError("Server exited")
                try:
                    with urlopen(url + "/health", timeout=1) as response:
                        if response.status == 200:
                            break
                except URLError:
                    time.sleep(0.1)
            else:
                raise TimeoutError("Server did not start")
            browser = pw.chromium.launch(executable_path=os.getenv("CHROMIUM_PATH"))
            try:
                exercise(browser.new_page(viewport={"width": 1440, "height": 888}), url)
            finally:
                browser.close()
        finally:
            server.terminate()
            server.wait(timeout=10)
    print("Editor checks passed.")


if __name__ == "__main__":
    main()
