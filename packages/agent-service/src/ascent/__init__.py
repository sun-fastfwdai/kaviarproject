"""Ascent agent — Campaign Manager chat runtime (Slack + HTTP).

A thin gateway that runs the Hermes-ported Campaign Manager agent loop in-process
for each turn. It accepts turns over HTTP (behind the api-gateway) and, optionally,
Slack Socket Mode; routes each chat to a durable session (Postgres); and enforces
one in-flight turn per session with a queue and `/stop`.

Patterns (session keys, message-event normalization, busy guard, `/stop` /`/new`)
are vendored/adapted from the upstream hermes-agent gateway. SQLite is replaced
by the shared Ascent Postgres.
"""

__version__ = "0.1.0"
