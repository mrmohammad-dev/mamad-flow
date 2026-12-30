"""Example trusted extension. Install into the same environment as Mamad Flow."""

from mamad_flow.actions import Plugin


def tag(value: str) -> str:
    text = value.strip().upper()
    if not text:
        raise ValueError("Missing order number")
    return text if text.startswith("MF-") else "MF-" + text


plugin = Plugin("Order tag", "Convert an order number to an MF reference.", tag)
