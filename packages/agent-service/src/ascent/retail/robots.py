"""robots.txt checks and public-host guards for the retailer crawler."""

from __future__ import annotations

import ipaddress
import socket
from urllib.parse import urlparse
from urllib.robotparser import RobotFileParser

from .filter import public_host

USER_AGENT = "KaviarRetailBot/1.0 (+https://kaviarproject.com; retailer discovery)"


def parse_robots(body: str, url: str, user_agent: str = USER_AGENT) -> bool:
    parser = RobotFileParser()
    parser.parse((body or "").splitlines())
    return parser.can_fetch(user_agent, url)


def allowed_by_robots(robots_txt: str | None, url: str, user_agent: str = USER_AGENT) -> bool:
    if robots_txt is None:
        return True
    return parse_robots(robots_txt, url, user_agent)


def host_is_public(host: str | None) -> bool:
    clean = public_host(host or "")
    if not clean:
        return False
    try:
        infos = socket.getaddrinfo(clean, None)
    except socket.gaierror:
        return False
    for info in infos:
        raw = info[4][0]
        try:
            ip = ipaddress.ip_address(raw)
        except ValueError:
            return False
        if ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_reserved or ip.is_multicast:
            return False
    return True


def url_is_public(url: str) -> bool:
    try:
        parsed = urlparse(url)
    except ValueError:
        return False
    if parsed.scheme not in {"http", "https"}:
        return False
    return host_is_public(parsed.hostname)
