"""Unit tests for the per-session concurrency guard (queue + /stop)."""

from ascent.concurrency import TurnManager


def test_single_in_flight_turn():
    tm: TurnManager[str] = TurnManager()
    assert tm.try_acquire("s1") is True
    # A second acquire while busy fails.
    assert tm.try_acquire("s1") is False
    assert tm.is_busy("s1") is True
    tm.release("s1")
    assert tm.is_busy("s1") is False
    assert tm.try_acquire("s1") is True


def test_queue_fifo_order():
    tm: TurnManager[str] = TurnManager()
    tm.try_acquire("s1")
    assert tm.enqueue("s1", "m1") == 1
    assert tm.enqueue("s1", "m2") == 2
    assert tm.queue_len("s1") == 2
    assert tm.pop_next("s1") == "m1"
    assert tm.pop_next("s1") == "m2"
    assert tm.pop_next("s1") is None


def test_sessions_are_isolated():
    tm: TurnManager[str] = TurnManager()
    assert tm.try_acquire("a") is True
    # Different session is unaffected.
    assert tm.try_acquire("b") is True
    assert tm.is_busy("a") and tm.is_busy("b")


def test_stop_flags_and_clears_queue():
    tm: TurnManager[str] = TurnManager()
    tm.try_acquire("s1")
    tm.enqueue("s1", "m1")
    tm.enqueue("s1", "m2")
    assert tm.request_stop("s1") is True  # a turn was in flight
    assert tm.stop_requested("s1") is True
    # /stop drops any queued follow-ups.
    assert tm.queue_len("s1") == 0


def test_stop_when_idle_returns_false():
    tm: TurnManager[str] = TurnManager()
    assert tm.request_stop("idle") is False
    assert tm.stop_requested("idle") is True


def test_acquire_clears_prior_stop_flag():
    tm: TurnManager[str] = TurnManager()
    tm.request_stop("s1")
    assert tm.stop_requested("s1") is True
    # Starting a fresh turn clears the stale stop flag.
    tm.try_acquire("s1")
    assert tm.stop_requested("s1") is False


def test_clear_queue_returns_count():
    tm: TurnManager[str] = TurnManager()
    tm.try_acquire("s1")
    tm.enqueue("s1", "m1")
    tm.enqueue("s1", "m2")
    assert tm.clear_queue("s1") == 2
    assert tm.clear_queue("s1") == 0
