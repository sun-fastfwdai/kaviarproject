"""US prices for a Korean brand's catalog. The model is faked."""

from __future__ import annotations

import io
import json
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "src"))

from ascent.store import pricing  # noqa: E402
from ascent.store.pricing import Item, main, price_for_us  # noqa: E402

ITEMS = [
    Item(
        handle="blurglowy-lip-tint",
        title="Blurglowy Lip Tint",
        description="A blurred matte tint.",
        source_price="15000",
        source_currency="krw",
    ),
    Item(
        handle="soft-glow-cheek",
        title="Soft Glow Liquid Cheek",
        source_price="18000",
        source_currency="krw",
    ),
]


class _Reply:
    def __init__(self, content: str) -> None:
        self.content = content


class _Model:
    """Records the prompt, replies with whatever the test handed it."""

    def __init__(self, content: str) -> None:
        self.content = content
        self.messages: list[dict[str, str]] = []

    async def complete(self, messages, tools, options=None):  # noqa: ANN001, ARG002
        self.messages = messages
        return _Reply(self.content)


def _model(monkeypatch, content: str) -> _Model:
    model = _Model(content)
    monkeypatch.setattr("ascent.translate._client", lambda env: model)
    return model


def test_price_for_us_takes_the_price_and_the_reasoning_behind_it(monkeypatch):
    _model(
        monkeypatch,
        json.dumps(
            {
                "items": [
                    {
                        "i": 0,
                        "usd": 22,
                        "basis": "미국 립틴트 마스티지 밴드",
                        "comparables": [
                            {"brand": "rhode", "product": "Peptide Lip Tint", "usd": 20}
                        ],
                    },
                    {"i": 1, "usd": 26, "basis": "블러셔 평균가", "comparables": []},
                ]
            }
        ),
    )

    priced = price_for_us(ITEMS, brand="Dinto")

    assert [p.usd for p in priced] == [22, 26]
    assert priced[0].handle == "blurglowy-lip-tint"
    assert priced[0].basis == "미국 립틴트 마스티지 밴드"
    assert priced[0].comparables[0].brand == "rhode"
    assert priced[1].comparables == ()


def test_price_for_us_sends_the_home_price_as_context_not_as_the_answer(monkeypatch):
    model = _model(monkeypatch, json.dumps({"items": [{"i": 0, "usd": 22}]}))

    price_for_us(ITEMS[:1], brand="Dinto")

    sent = json.loads(model.messages[-1]["content"].rsplit("\n\n", 1)[-1])
    assert sent["brand"] == "Dinto"
    assert sent["market"] == "United States"
    assert sent["items"][0] == {
        "i": 0,
        "title": "Blurglowy Lip Tint",
        "description": "A blurred matte tint.",
        "home_price": "15000",
        "home_currency": "KRW",
    }
    assert "not by exchange rate" in model.messages[0]["content"]


def test_price_for_us_drops_an_entry_it_cannot_read_and_keeps_the_rest(monkeypatch):
    _model(
        monkeypatch,
        json.dumps({"items": [{"i": 0, "usd": "twenty-two"}, {"i": 1, "usd": 26}]}),
    )

    priced = price_for_us(ITEMS)

    assert priced[0] is None
    assert priced[1].usd == 26


def test_price_for_us_reads_a_fenced_reply(monkeypatch):
    _model(monkeypatch, '```json\n{"items": [{"i": 0, "usd": 22}]}\n```')

    assert price_for_us(ITEMS[:1])[0].usd == 22


def test_price_for_us_comes_back_empty_handed_when_the_model_talks_nonsense(monkeypatch):
    _model(monkeypatch, "sure, here are some prices!")

    assert price_for_us(ITEMS) == [None, None]


def test_price_for_us_returns_nothing_when_no_model_is_configured(monkeypatch):
    def no_client(env):  # noqa: ANN001, ARG001
        raise RuntimeError("No LLM configured")

    monkeypatch.setattr("ascent.translate._client", no_client)

    assert price_for_us(ITEMS) == [None, None]


def test_price_for_us_refuses_a_price_that_is_not_a_price(monkeypatch):
    _model(
        monkeypatch,
        json.dumps({"items": [{"i": 0, "usd": 0}, {"i": 1, "usd": 10**6}]}),
    )

    assert price_for_us(ITEMS) == [None, None]


def test_main_reads_a_request_on_stdin_and_streams_what_it_priced(monkeypatch, capsys):
    _model(
        monkeypatch,
        json.dumps({"items": [{"i": 0, "usd": 22, "basis": "밴드", "comparables": []}]}),
    )
    monkeypatch.setattr(
        pricing.sys,
        "stdin",
        io.StringIO(
            json.dumps(
                {
                    "brand": "Dinto",
                    "products": [
                        {
                            "handle": "blurglowy-lip-tint",
                            "title": "Blurglowy Lip Tint",
                            "sourcePrice": "15000",
                            "sourceCurrency": "krw",
                        }
                    ],
                }
            )
        ),
    )

    assert main([]) == 0

    events = [json.loads(line) for line in capsys.readouterr().out.splitlines() if line]
    assert [e["event"] for e in events] == ["pricing", "priced"]
    assert events[0]["count"] == 1
    assert events[1]["products"] == [
        {"handle": "blurglowy-lip-tint", "usd": 22, "basis": "밴드", "comparables": []}
    ]


def test_main_says_so_when_the_request_is_not_json(monkeypatch, capsys):
    monkeypatch.setattr(pricing.sys, "stdin", io.StringIO("not json"))

    assert main([]) == 1

    events = [json.loads(line) for line in capsys.readouterr().out.splitlines() if line]
    assert events[0]["event"] == "error"


def test_main_prices_nothing_when_the_request_lists_no_product(monkeypatch, capsys):
    monkeypatch.setattr(pricing.sys, "stdin", io.StringIO(json.dumps({"products": []})))

    assert main([]) == 0

    events = [json.loads(line) for line in capsys.readouterr().out.splitlines() if line]
    assert events[-1] == {"event": "priced", "products": []}
