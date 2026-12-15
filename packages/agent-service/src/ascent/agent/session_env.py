"""Turn-scoped environment variables for tools that read session context.

Ports the intent of hermes-agent's ``HERMES_SESSION_*`` turn env: some tool code
reads the "current session" from the process environment. We set Ascent
names for the duration of one turn and restore afterwards, and also alias the
upstream ``HERMES_SESSION_*`` names in case any vendored code still reads them.
"""

from __future__ import annotations

import contextlib
import contextvars
import os
from collections.abc import Iterator

# The store chat's prompt needs the signed-in brand, and the session row has
# no column for it. Set for the request, copied into the turn task.
_turn_brand: contextvars.ContextVar[str | None] = contextvars.ContextVar(
    "ascent_turn_brand", default=None
)


def set_turn_brand(brand_id: str | None) -> contextvars.Token[str | None]:
    cleaned = (brand_id or "").strip() or None
    return _turn_brand.set(cleaned)


def reset_turn_brand(token: contextvars.Token[str | None]) -> None:
    _turn_brand.reset(token)


def turn_brand_id() -> str | None:
    return _turn_brand.get()


@contextlib.contextmanager
def turn_env(
    *,
    session_id: str,
    session_key: str,
    campaign_id: str | None,
    slack_channel: str | None,
) -> Iterator[None]:
    values: dict[str, str] = {
        "ASCENT_SESSION_ID": session_id,
        "ASCENT_SESSION_KEY": session_key,
        # Upstream aliases (defensive; vendored code may still read these).
        "HERMES_SESSION_ID": session_id,
        "HERMES_SESSION_KEY": session_key,
    }
    if campaign_id:
        values["ASCENT_CAMPAIGN_ID"] = campaign_id
    if slack_channel:
        values["ASCENT_SLACK_CHANNEL"] = slack_channel

    previous: dict[str, str | None] = {k: os.environ.get(k) for k in values}
    os.environ.update(values)
    try:
        yield
    finally:
        for key, prior in previous.items():
            if prior is None:
                os.environ.pop(key, None)
            else:
                os.environ[key] = prior
