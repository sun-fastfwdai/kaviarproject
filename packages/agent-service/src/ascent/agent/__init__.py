"""Ascent agent loop — the vendored/ported Hermes User-Turn core.

Ports the essence of hermes-agent's ``AIAgent`` (run_agent.py),
``conversation_loop.py``, ``tool_executor.py``, ``model_tools.py`` schema/dispatch,
and ``system_prompt.py`` into a small, dependency-light slice. The upstream
runtime (context compression, credential pools, streaming, telemetry, MoA,
provider zoo) is intentionally excluded — see packages/ascent/README.md.
"""
