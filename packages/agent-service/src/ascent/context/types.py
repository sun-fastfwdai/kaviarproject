"""What a context read returns, and who is allowed to make it.

Two rules shape these types.

**A read never widens access.** :class:`ContextScope` is built by the server
from the authenticated session — never from a user message or a model-supplied
argument — and every loader takes one. A model cannot reach another brand's
data because it has no way to name one.

**A failed read is not an empty read.** :class:`SourceResult` keeps ``missing``
(the query ran, there is no row) apart from ``error`` (the query did not run).
Collapsing the two is how "the mailbox table was unreachable" becomes "no
mailbox is connected" — a wrong answer that reads like a fact. Consumers treat
``error`` as unknown and keep working from the sources that did load.

Secrets never leave a loader: an email connection reports that it exists and
whether it is usable, not the OAuth tokens behind it.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import TYPE_CHECKING, Generic, Literal, Optional, TypeVar

if TYPE_CHECKING:  # avoid importing the store into the type module
    from ..session_store import SessionRecord

T = TypeVar("T")

#: ``ok`` — read succeeded and ``data`` is set.
#: ``missing`` — read succeeded, the row does not exist.
#: ``error`` — the read itself failed; the value is unknown, not absent.
SourceStatus = Literal["ok", "missing", "error"]


@dataclass(frozen=True)
class ContextScope:
    """Whose data a loader may read this turn.

    ``campaign_id`` is the campaign bound to the chat session, which is what
    authorizes the read: the binding was made by the server, so following it to
    the campaign's own brand cannot escape the tenant. ``brand_id`` is for the
    profiles that are about a brand rather than a campaign (``thread_role:
    brand``), where there is no campaign to follow.
    """

    campaign_id: Optional[str] = None
    brand_id: Optional[str] = None
    user_id: Optional[str] = None

    @classmethod
    def from_session(cls, session: "SessionRecord", *, brand_id: Optional[str] = None) -> "ContextScope":
        """Scope for a campaign-threaded chat.

        A brand-threaded profile carries its brand on ``thread_id`` instead, so
        it passes ``brand_id`` explicitly — this helper will not guess which
        one a ``thread_id`` is.
        """
        return cls(
            campaign_id=getattr(session, "campaign_id", None),
            brand_id=brand_id,
            user_id=getattr(session, "user_id", None),
        )

    @property
    def has_target(self) -> bool:
        """False when there is nothing to read from — an unbound chat."""
        return bool(self.campaign_id or self.brand_id)


@dataclass(frozen=True)
class SourceResult(Generic[T]):
    """One source read, with the outcome kept separate from the value."""

    status: SourceStatus
    source: str
    data: Optional[T] = None
    #: Why an ``error`` happened. Empty otherwise. For logs, never for the user.
    detail: str = ""
    fetched_at: datetime = field(default_factory=lambda: datetime.now(timezone.utc))

    @classmethod
    def loaded(cls, source: str, data: T) -> "SourceResult[T]":
        return cls(status="ok", source=source, data=data)

    @classmethod
    def absent(cls, source: str) -> "SourceResult[T]":
        return cls(status="missing", source=source)

    @classmethod
    def failed(cls, source: str, detail: str) -> "SourceResult[T]":
        return cls(status="error", source=source, detail=detail)

    @property
    def is_ok(self) -> bool:
        return self.status == "ok" and self.data is not None

    @property
    def is_unknown(self) -> bool:
        """The read failed, so nothing may be concluded from its absence."""
        return self.status == "error"

    def value_or(self, default: T) -> T:
        return self.data if self.is_ok and self.data is not None else default


@dataclass(frozen=True)
class BrandInfo:
    """The brand behind a campaign, as the agent is allowed to see it."""

    id: str
    name: str
    website: Optional[str] = None
    tagline: Optional[str] = None
    industry: Optional[str] = None


@dataclass(frozen=True)
class EmailConnection:
    """An outreach mailbox, without the credentials that make it work.

    ``connected`` is the only thing a caller should branch on: a row can exist
    while being revoked or in error, and that is not a mailbox you can send
    from. A missing row is reported as ``SourceResult.absent`` instead, so
    "never connected" and "connected but broken" stay distinguishable.
    """

    connected: bool
    email: Optional[str] = None
    status: Optional[str] = None  # connected | error | revoked
    #: How many mailboxes the brand has. Daily send volume is per mailbox, so
    #: this is what a plan multiplies by — ``email`` above is only one of them,
    #: shown so the agent can say who the outreach comes from.
    mailbox_count: int = 0


@dataclass(frozen=True)
class MetaAdsConnection:
    """A brand's Meta ad account, without the token that makes it spend.

    ``connected`` and ``ready`` are different questions. An OAuth grant with no
    ad account picked cannot buy anything, so an agent that branches on
    ``connected`` alone will promise work it cannot do — ``ready`` is the one
    to check before reaching the Marketing API.

    A missing row is reported as ``SourceResult.absent`` instead, so "never
    connected" and "connected but revoked" stay distinguishable.
    """

    connected: bool
    ready: bool
    status: Optional[str] = None  # connected | error | revoked
    ad_account_id: Optional[str] = None
    ad_account_name: Optional[str] = None
    currency: Optional[str] = None
    meta_user_name: Optional[str] = None
    page_id: Optional[str] = None
    page_name: Optional[str] = None
    #: Names of Pages this grant can advertise as. Empty means the cache has
    #: none, not that a live read was just done.
    page_names: tuple[str, ...] = ()


@dataclass(frozen=True)
class StoreProduct:
    """One product in the brand's Kay store, as a creator would see it.

    ``url`` is the store's own product page. It is None for a product the
    catalog has no handle for, which is the honest answer — a name with an
    invented link is worse than a name.
    """

    title: str
    url: Optional[str] = None
    price: Optional[str] = None


@dataclass(frozen=True)
class StoreCatalog:
    """The brand's store and what is on it.

    This is what lets an agent put the actual product in front of a creator
    instead of the brand homepage.
    """

    slug: str
    products: tuple[StoreProduct, ...] = ()


@dataclass(frozen=True)
class CampaignSnapshot:
    """The campaign row plus its brief-intake JSON, read in one go."""

    id: str
    name: str
    stage: str
    brand_id: str
    playbook: Optional[str] = None
    #: Raw ``campaign_briefs.intake``. The owning plugin interprets it; this
    #: layer only carries it.
    brief_intake: Optional[dict] = None

    @property
    def brief_status(self) -> Optional[str]:
        """``intake`` / ``proposal`` / ``final`` when a brief row exists."""
        if not isinstance(self.brief_intake, dict):
            return None
        status = self.brief_intake.get("status")
        if status:
            return str(status)
        # Kaviar writes the product and budget on the intake itself, without a status.
        fields = self.brief_intake.get("fields") if isinstance(self.brief_intake.get("fields"), dict) else {}
        if fields.get("product") or fields.get("budget") not in (None, "") or self.brief_intake.get("product") or self.brief_intake.get("budget") not in (None, ""):
            return "proposal"
        return None
