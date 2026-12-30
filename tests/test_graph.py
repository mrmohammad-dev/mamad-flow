from unittest import TestCase

from pydantic import ValidationError

from mamad_flow.actions import Connection, phone, registry
from mamad_flow.graph import MAX_DATA, Flow, StepError, bounded, compare, render
from mamad_flow.store import templates


class FormatTests(TestCase):
    def test_exact_numeric_thresholds(self):
        rule = {"operator": "lt", "left": "{{ input.amount }}", "right": "9007199254740993"}
        self.assertTrue(compare(rule, {"input": {"amount": 9007199254740992}}))
        self.assertTrue(compare({**rule, "right": "۰٫۰۰۳"}, {"input": {"amount": "۰٫۰۰۲"}}))
        with self.assertRaises(StepError):
            compare(rule, {"input": {"amount": True}})

    def test_exists_cannot_hide_oversized_input(self):
        with self.assertRaises(StepError):
            compare(
                {"operator": "exists", "left": "{{ input.x }}" * 3},
                {"input": {"x": "Z" * (MAX_DATA // 2)}},
            )

    def setUp(self):
        self.flow = templates()[0]["flow"]

    def test_examples_are_ready_for_preview(self):
        self.assertEqual(len(templates()), 6)
        for doc in templates():
            with self.subTest(template=doc["name"]):
                flow = Flow.model_validate(doc["flow"])
                self.assertEqual(flow.issues({}, registry()), [])
                self.assertEqual(flow.order()[0], flow.trigger)

    def test_duplicate_node(self):
        self.flow["nodes"].append(self.flow["nodes"][2])
        with self.assertRaisesRegex(ValidationError, "unique"):
            Flow.model_validate(self.flow)

    def test_edges(self):
        bad = [
            dict(source="start", target="priority", port="yes"),
            dict(source="value", target="priority"),
            dict(source="start", target="gone"),
            dict(source="priority", target="start"),
            self.flow["edges"][0],
            dict(source="priority", target="format"),
        ]
        for edge in bad:
            with self.subTest(edge=edge), self.assertRaises(ValidationError):
                Flow.model_validate(dict(self.flow, edges=self.flow["edges"] + [edge]))

    def test_incomplete_draft_saves_but_does_not_run(self):
        self.flow["edges"].pop()
        draft = Flow.model_validate(self.flow)
        self.assertEqual(draft.issues({}, set())[0]["node"], "standard")

    def test_single_trigger_and_known_settings_only(self):
        for params in [
            {"mode": "shell"},
            {"mode": "interval", "seconds": True},
            {"mode": "webhook", "extra": ""},
        ]:
            self.flow["nodes"][0]["params"] = params
            with self.assertRaises(ValidationError):
                Flow.model_validate(self.flow)

    def test_references_are_typed_and_single_pass(self):
        data = {"input": {"links": [4, {"id": True}], "name": "{{ input.links.0 }}"}}
        result = render(
            {
                "a": "{{input.links.1.id}}",
                "b": "item {{ input.links.0 }}",
                "c": "{{input.name}}",
                "d": "{{ input.links }}",
            },
            data,
        )
        self.assertIs(result["a"], True)
        self.assertEqual(result["b"], "item 4")
        self.assertEqual(result["c"], "{{ input.links.0 }}")
        self.assertEqual(result["d"], data["input"]["links"])
        with self.assertRaises(StepError):
            render("{{ input.links.5 }}", data)

    def test_bounded_data(self):
        with self.assertRaises(StepError):
            bounded({"amount": float("inf")})
        with self.assertRaises(StepError):
            render("{{ input.x }}" * 3, {"input": {"x": "Z" * (MAX_DATA // 2)}})

    def test_comparisons(self):
        self.assertFalse(compare({"left": "{{ data.unknown }}", "operator": "exists"}, {}))
        self.assertTrue(compare({"left": "۲۵۰", "operator": "gt", "right": "200"}, {}))
        self.assertTrue(compare({"left": "YeS", "operator": "eq", "right": "yes"}, {}))
        with self.assertRaises(StepError):
            compare({"left": "NaN", "operator": "ge", "right": "0"}, {})

    def test_plugin_phone(self):
        self.assertEqual(phone("۰۹۱۲-۱۲۳ ۴۵۶۷"), "+989121234567")
        self.assertEqual(phone("0098 9121234567"), "+989121234567")
        with self.assertRaises(ValueError):
            phone("1234")
        self.assertEqual(registry()["toman"].function("۲۵۰۰"), "2,500 تومان")

    def test_connection_constraints(self):
        for kind, values in [
            ("http", {"url": "http://example.test/"}),
            ("http", {"url": "https://user:pass@example.test"}),
            ("telegram", {"token": "bad", "chat_id": "123"}),
            ("ai", {"url": "http://example.test"}),
            ("ai", {"url": "http://localhost:3000/v1"}),
        ]:
            with self.subTest(kind=kind, values=values), self.assertRaises(ValidationError):
                Connection(kind=kind, name="example", values=values)
