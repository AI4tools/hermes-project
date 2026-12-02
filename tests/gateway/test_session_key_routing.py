"""S3 — scoped session keys: one session id, two regions, two cells."""

import pytest

from gateway.session_key import (
    EMPTY_SCOPE,
    Scope,
    assert_same_scope,
    build_key,
    make_scope,
    parse_key,
    route_key,
    same_scope,
    scope_of,
)


def test_same_session_id_in_two_regions_yields_two_keys():
    cn = build_key("main", make_scope("acme", "cn", "pc-a"))
    us = build_key("main", make_scope("acme", "us", "pc-a"))

    assert cn != us
    assert cn == "acme.cn.pc-a:main"
    assert us == "acme.us.pc-a:main"
    # The id survives intact — only the cell differs.
    assert parse_key(cn)[1] == parse_key(us)[1] == "main"


def test_same_region_is_stable_and_idempotent():
    scope = make_scope("acme", "cn", "pc-a")
    once = build_key("main", scope)

    assert build_key("main", scope) == once
    assert route_key(once) == once  # already scoped: never double-prefixed


def test_legacy_bare_id_is_its_own_cell():
    assert route_key("main") == "main"
    assert parse_key("main") == (EMPTY_SCOPE, "main")
    assert scope_of("main").is_empty


def test_scoped_and_unscoped_never_cross():
    scoped = build_key("main", make_scope("acme", "cn", "pc-a"))

    assert same_scope(scoped, scoped) is True
    assert same_scope("main", scoped) is False
    with pytest.raises(PermissionError):
        assert_same_scope("main", scoped, what="approval")


def test_cross_region_answer_is_refused():
    cn = build_key("main", make_scope("acme", "cn", "pc-a"))
    us = build_key("main", make_scope("acme", "us", "pc-a"))

    with pytest.raises(PermissionError):
        assert_same_scope(us, cn, what="approval")


def test_scope_parts_are_validated():
    with pytest.raises(ValueError):
        make_scope("ACME", "cn", "pc-a")  # case is a tenant boundary, not a typo
    with pytest.raises(ValueError):
        make_scope("a b", "cn", "pc-a")
    with pytest.raises(ValueError):
        build_key("has:colon", Scope("acme", "cn", "pc-a"))
