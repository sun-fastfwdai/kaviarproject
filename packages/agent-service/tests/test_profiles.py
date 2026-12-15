"""Profiles as data: what a valid one is, and what the loader refuses.

The loader is strict because a profile is an allowlist. A typo in `tools` or
`toolsets` would give a bot fewer tools than its author meant, which shows up
not as an error but as the model being oddly unhelpful — so these tests pin the
refusals as much as the successes.
"""

from __future__ import annotations

import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "src"))
sys.path.insert(0, os.path.dirname(__file__))

import pytest  # noqa: E402

from fakes import profiles  # noqa: E402

from ascent.profiles import (  # noqa: E402
    Profile,
    ProfileError,
    ProfileRegistry,
    default_profiles_dir,
    load_profile,
    load_profiles,
    parse_profile,
)
from ascent.tools import registry as tool_registry  # noqa: E402

MINIMAL = {"name": "demo", "chat_type": "demo", "tools": ["memory"]}


def _write(directory, manifest: str, soul: str = "# Demo\n\nBe useful.\n"):
    directory.mkdir(parents=True, exist_ok=True)
    (directory / "profile.yaml").write_text(manifest, encoding="utf-8")
    if soul is not None:
        (directory / "SOUL.md").write_text(soul, encoding="utf-8")
    return directory


# -- The manifest -----------------------------------------------------------


def test_a_minimal_manifest_gets_conservative_defaults() -> None:
    p = parse_profile(MINIMAL)
    assert p.name == "demo"
    assert p.tools == ("memory",)
    assert p.toolsets == ()
    assert p.exclude == ()
    # Off unless asked for: a profile should not inherit other bots' surface area.
    assert p.skills is False
    assert p.plugins is False
    assert p.env == "none"
    assert p.thread_role == "campaign"
    assert p.max_iterations is None
    assert p.kickoff == ""


@pytest.mark.parametrize("value,expected", [("all", True), ("none", False), (True, True)])
def test_the_skills_and_plugins_switches_read_all_or_none(value, expected) -> None:
    p = parse_profile({**MINIMAL, "skills": value, "plugins": value})
    assert (p.skills, p.plugins) == (expected, expected)


@pytest.mark.parametrize(
    "patch,complaint",
    [
        ({"name": ""}, "name"),
        ({"chat_type": ""}, "chat_type"),
        ({"tools": []}, "tools"),
        ({"tools": ["memory"], "exclude": ["memory"]}, "both"),
        ({"thread_role": "whatever"}, "thread_role"),
        ({"env": "whatever"}, "env"),
        ({"skills": "sometimes"}, "skills"),
        ({"max_iterations": 0}, "max_iterations"),
        ({"max_iterations": "lots"}, "max_iterations"),
    ],
)
def test_a_manifest_that_cannot_run_a_chat_is_refused(patch, complaint) -> None:
    with pytest.raises(ProfileError, match=complaint):
        parse_profile({**MINIMAL, **patch})


def test_a_string_tools_entry_is_read_as_one_tool() -> None:
    assert parse_profile({**MINIMAL, "tools": "memory"}).tools == ("memory",)


def test_a_toolset_is_enough_on_its_own() -> None:
    """A bot whose whole job is one plugin's set names nothing else."""
    p = parse_profile({"name": "demo", "chat_type": "demo", "toolsets": ["research"]})
    assert p.toolsets == ("research",)
    assert p.tools == ()


# -- The allowlist ----------------------------------------------------------

#: Stand-in for the registry: what each toolset holds.
SETS = {"shop": ["open_shop", "price_items", "delete_shop"]}


def _expand(name: str) -> list[str]:
    return list(SETS.get(name, []))


def test_a_profile_without_plugins_keeps_only_its_declared_tools() -> None:
    p = parse_profile({**MINIMAL, "plugins": "none"})
    assert p.enabled_tools(["plugin_thing"]) == ["memory"]


def test_a_profile_with_plugins_takes_them_after_its_own() -> None:
    p = parse_profile({**MINIMAL, "plugins": "all"})
    assert p.enabled_tools(["plugin_thing", "memory"]) == ["memory", "plugin_thing"]


def test_mcp_tools_never_join_a_chat_profile() -> None:
    """Those belong to the specialist nests that own them, not to a chat."""
    p = parse_profile({**MINIMAL, "plugins": "all"})
    assert p.enabled_tools(["mcp__shopify__query"]) == ["memory"]


def test_the_disabled_list_wins_over_the_profile() -> None:
    p = parse_profile({**MINIMAL, "tools": ["memory", "todo"]})
    assert p.enabled_tools([], ["todo"]) == ["memory"]


def test_a_toolset_comes_in_whole_and_before_the_named_tools() -> None:
    """The job first, then the plumbing — the order a turn offers them in."""
    p = parse_profile({**MINIMAL, "toolsets": ["shop"]})
    assert p.enabled_tools([], None, _expand) == [
        "open_shop",
        "price_items",
        "delete_shop",
        "memory",
    ]


def test_exclude_drops_a_member_of_a_set_the_profile_took() -> None:
    """How a bot says "all of it except that one" without copying the rest."""
    p = parse_profile({**MINIMAL, "toolsets": ["shop"], "exclude": ["delete_shop"]})
    assert p.enabled_tools([], None, _expand) == ["open_shop", "price_items", "memory"]


def test_exclude_also_reaches_a_tool_that_arrived_with_plugins_all() -> None:
    p = parse_profile({**MINIMAL, "plugins": "all", "exclude": ["plugin_thing"]})
    assert p.enabled_tools(["plugin_thing", "other"]) == ["memory", "other"]


def test_an_unregistered_toolset_adds_nothing_rather_than_guessing() -> None:
    p = parse_profile({**MINIMAL, "toolsets": ["nosuchset"]})
    assert p.enabled_tools([], None, _expand) == ["memory"]


# -- Loading a directory ----------------------------------------------------


def test_a_directory_becomes_a_profile(tmp_path) -> None:
    _write(tmp_path / "demo", "name: demo\nchat_type: demo\ntools: [memory]\n")
    loaded = load_profile(tmp_path / "demo")
    assert isinstance(loaded, Profile)
    assert "Be useful." in loaded.soul


def test_a_directory_with_no_manifest_is_not_a_profile(tmp_path) -> None:
    (tmp_path / "notes").mkdir()
    (tmp_path / "notes" / "SOUL.md").write_text("hi", encoding="utf-8")
    assert load_profile(tmp_path / "notes") is None


def test_a_profile_without_a_soul_is_refused(tmp_path) -> None:
    d = tmp_path / "demo"
    d.mkdir()
    (d / "profile.yaml").write_text("name: demo\nchat_type: demo\ntools: [memory]\n", encoding="utf-8")
    with pytest.raises(ProfileError, match="SOUL.md"):
        load_profile(d)


def test_an_empty_soul_is_refused(tmp_path) -> None:
    _write(tmp_path / "demo", "name: demo\nchat_type: demo\ntools: [memory]\n", soul="\n\n")
    with pytest.raises(ProfileError, match="SOUL.md"):
        load_profile(tmp_path / "demo")


def test_a_souls_frontmatter_description_is_used_when_the_manifest_omits_one(tmp_path) -> None:
    _write(
        tmp_path / "demo",
        "name: demo\nchat_type: demo\ntools: [memory]\n",
        soul="---\ndescription: The demo bot.\n---\n\n# Demo\n\nBe useful.\n",
    )
    loaded = load_profile(tmp_path / "demo")
    assert loaded is not None
    assert loaded.description == "The demo bot."
    assert loaded.soul.startswith("# Demo")


def test_dot_and_underscore_directories_are_skipped(tmp_path) -> None:
    _write(tmp_path / "demo", "name: demo\nchat_type: demo\ntools: [memory]\n")
    _write(tmp_path / "_wip", "name: wip\nchat_type: wip\ntools: [memory]\n")
    assert load_profiles(tmp_path).names() == ["demo"]


def test_a_missing_profiles_directory_is_an_error(tmp_path) -> None:
    with pytest.raises(ProfileError, match="not found"):
        load_profiles(tmp_path / "nowhere")


def test_a_directory_with_no_profiles_is_an_error(tmp_path) -> None:
    with pytest.raises(ProfileError, match="no profiles"):
        load_profiles(tmp_path)


# -- The registry -----------------------------------------------------------


def test_two_profiles_claiming_one_chat_type_would_collide_sessions() -> None:
    a = parse_profile({"name": "a", "chat_type": "shared", "tools": ["memory"]})
    b = parse_profile({"name": "b", "chat_type": "shared", "tools": ["memory"]})
    with pytest.raises(ProfileError, match="collide"):
        ProfileRegistry([a, b])


def test_two_profiles_with_one_name_are_refused() -> None:
    a = parse_profile({"name": "a", "chat_type": "one", "tools": ["memory"]})
    b = parse_profile({"name": "a", "chat_type": "two", "tools": ["memory"]})
    with pytest.raises(ProfileError, match="named"):
        ProfileRegistry([a, b])


def test_lookup_works_by_name_and_by_chat_type() -> None:
    reg = profiles()
    assert reg.get("creator-campaign") is reg.for_chat_type("user")
    assert reg.get("kay") is reg.for_chat_type("kay")
    assert reg.get("store") is reg.for_chat_type("store")
    assert reg.get("research") is reg.for_chat_type("research")
    assert reg.get("inbox") is reg.for_chat_type("inbox")
    assert reg.get("logistics") is reg.for_chat_type("logistics")
    assert reg.get("ads") is reg.for_chat_type("ads")
    assert reg.get("nobody") is None


def test_slacks_own_chat_types_belong_to_no_profile_and_fall_back_to_default() -> None:
    """A DM is the CM reached another way, so it is the default, not a profile."""
    reg = profiles()
    assert reg.for_chat_type("dm") is None
    assert reg.for_chat_type("channel") is None
    assert reg.default().name == "creator-campaign"


# -- The profiles this repo actually ships ---------------------------------


def test_the_chats_that_speak_first_are_the_ones_opened_from_a_screen() -> None:
    """A kickoff exists where landing on the page is itself the question."""
    assert profiles().get("creator-campaign").kickoff.startswith("[kickoff:intake]")
    assert profiles().get("ads").kickoff.startswith("[kickoff:ads]")
    for name in ("store", "research", "marketing", "inbox", "logistics", "kay"):
        assert profiles().get(name).kickoff == "", name
    assert set(profiles().names()) == {
        "creator-campaign",
        "kay",
        "marketing",
        "research",
        "store",
        "inbox",
        "logistics",
        "ads",
    }


def test_ads_reads_its_ad_account_but_cannot_spend() -> None:
    """Reads and the account pick, nothing that moves money."""
    ads = profiles().get("ads")
    assert ads is not None
    assert ads.thread_role == "brand"
    assert ads.env == "ads_brand"
    assert set(ads.tools) == {"clarify", "memory", "todo"}
    assert ads.toolsets == ("ads",)

    enabled = ads.enabled_tools(plugin_tools=[])
    assert {"ads_context_get", "get_ads_connection", "list_ad_campaigns"} <= set(enabled)
    # Spending is a person's call and these are not wrapped; a profile that
    # quietly gained one is the failure this guards.
    for forbidden in ("create_ad_campaign", "update_ad_campaign", "pause_ad_campaign"):
        assert forbidden not in enabled


def test_the_default_profiles_directory_is_the_one_next_to_the_package() -> None:
    assert os.path.isdir(default_profiles_dir())
    assert set(load_profiles().names()) == set(profiles().names())


def test_every_shipped_profile_names_only_tools_and_toolsets_that_exist() -> None:
    """A typo here is silent in production: the bot just can't do the thing.

    A name can come from the global registry or from a plugin. Session
    conftest loads plugins the same way `__main__.py` boots, which is why a
    profile may name a plugin's toolset at all.
    """
    for p in profiles().all():
        hollow = [t for t in p.toolsets if not tool_registry.names_in_toolset(t)]
        assert hollow == [], f"{p.name} names toolsets that hold nothing: {hollow}"

        unknown = [t for t in p.tools if not tool_registry.has(t)]
        assert unknown == [], f"{p.name} declares tools that exist nowhere: {unknown}"

        # An exclude can name a tool or a whole toolset (other bots' jobs).
        stale = [
            t
            for t in p.exclude
            if not tool_registry.has(t) and not tool_registry.names_in_toolset(t)
        ]
        assert stale == [], f"{p.name} excludes tools that exist nowhere: {stale}"


def test_every_shipped_profile_has_a_soul_and_a_purpose() -> None:
    for p in profiles().all():
        assert p.description, f"{p.name} has no description"
        assert len(p.soul) > 200, f"{p.name}'s SOUL.md is too thin to be an identity"
