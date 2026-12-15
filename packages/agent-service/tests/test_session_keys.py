"""Unit tests for the session key builder (no external deps)."""

import pytest

from ascent.session_keys import SessionSource, build_session_key


def test_dm_key():
    src = SessionSource(platform="slack", chat_type="dm", chat_id="U123", user_id="U123")
    assert build_session_key(src) == "ascent:cm:slack:dm:U123"


def test_channel_key_without_thread():
    src = SessionSource(platform="slack", chat_type="channel", chat_id="C999", user_id="U1")
    assert build_session_key(src) == "ascent:cm:slack:channel:C999"


def test_channel_key_with_thread():
    src = SessionSource(
        platform="slack", chat_type="channel", chat_id="C999", thread_id="1699999999.001", user_id="U1"
    )
    assert build_session_key(src) == "ascent:cm:slack:channel:C999:1699999999.001"


def test_thread_shares_one_key_across_users():
    a = SessionSource(platform="slack", chat_type="channel", chat_id="C1", thread_id="t1", user_id="U1")
    b = SessionSource(platform="slack", chat_type="channel", chat_id="C1", thread_id="t1", user_id="U2")
    assert build_session_key(a) == build_session_key(b)


def test_missing_chat_id_raises():
    with pytest.raises(ValueError):
        build_session_key(SessionSource(platform="slack", chat_type="dm", chat_id=""))
