"""Supabase session-pooler URLs must not reach asyncpg as port 5432."""

from urllib.parse import parse_qs, urlparse

from ascent.config import Config, asyncpg_connect_kwargs, pooled_database_url, resolve_sslrootcert


def test_session_pooler_moves_to_transaction_mode():
    raw = "postgresql://postgres.ref:secret@aws-0-us-west-2.pooler.supabase.com:5432/postgres"
    url = urlparse(pooled_database_url(raw))
    assert url.port == 6543
    assert url.password == "secret"
    assert url.username == "postgres.ref"
    assert asyncpg_connect_kwargs(pooled_database_url(raw)) == {"statement_cache_size": 0}


def test_encoded_password_and_existing_transaction_port_stay_intact():
    encoded = (
        "postgresql://postgres.ref:p%40ss@aws-0-us-west-2.pooler.supabase.com:5432/postgres"
        "?sslmode=require"
    )
    moved = pooled_database_url(encoded)
    assert "p%40ss" in moved
    assert urlparse(moved).port == 6543
    assert "sslmode=require" in moved

    already = "postgresql://postgres.ref:secret@aws-0-us-west-2.pooler.supabase.com:6543/postgres"
    assert pooled_database_url(already) == already


def test_direct_and_local_urls_are_left_alone():
    direct = "postgresql://postgres:secret@db.ref.supabase.co:5432/postgres"
    local = "postgresql://postgres:postgres@127.0.0.1:5432/ascent"
    assert pooled_database_url(direct) == direct
    assert pooled_database_url(local) == local
    assert asyncpg_connect_kwargs(local) == {}


def test_config_rewrites_the_pooler_before_the_agent_connects():
    cfg = Config.from_env(
        {
            "DATABASE_URL": "postgresql://postgres.ref:secret@aws-0-us-west-2.pooler.supabase.com:5432/postgres",
        }
    )
    assert urlparse(cfg.database_url).port == 6543

    clone = Config.from_env(
        {
            "DATABASE_URL": "postgresql://postgres:postgres@127.0.0.1:5432/ascent",
            "CREATOR_TEST_DB": "1",
            "CREATOR_TEST_DATABASE_URL": (
                "postgresql://postgres.ref:secret@aws-0-us-west-2.pooler.supabase.com:5432/postgres"
            ),
        }
    )
    assert urlparse(clone.database_url).port == 6543


def test_sslrootcert_is_rewritten_to_the_ca_file_on_disk():
    raw = (
        "postgresql://postgres.ref:secret@aws-0-us-west-2.pooler.supabase.com:6543/postgres"
        "?sslmode=verify-full&sslrootcert=certs/supabase-ca.crt"
    )
    resolved = resolve_sslrootcert(raw)
    path = parse_qs(urlparse(resolved).query)["sslrootcert"][0]
    assert path.startswith("/")
    assert path.endswith("certs/supabase-ca.crt")

