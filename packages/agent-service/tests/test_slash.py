"""Unit tests for inline slash-command parsing."""

from ascent.slash import parse_slash


def test_plain_text_is_not_a_command():
    assert parse_slash("how's the campaign?") is None
    assert parse_slash("") is None
    assert parse_slash(None) is None


def test_known_commands():
    assert parse_slash("/stop").name == "stop"
    assert parse_slash("/new").name == "new"
    assert parse_slash("/status").name == "status"
    assert parse_slash("/help").name == "help"


def test_campaign_with_arg():
    cmd = parse_slash("/campaign 123e4567-e89b-12d3-a456-426614174000")
    assert cmd is not None
    assert cmd.name == "campaign"
    assert cmd.arg == "123e4567-e89b-12d3-a456-426614174000"


def test_campaign_without_arg():
    cmd = parse_slash("/campaign")
    assert cmd is not None and cmd.name == "campaign" and cmd.arg is None


def test_unknown_command_is_ignored():
    assert parse_slash("/frobnicate") is None


def test_leading_whitespace_and_case():
    assert parse_slash("   /STOP") is not None
    assert parse_slash("   /STOP").name == "stop"
