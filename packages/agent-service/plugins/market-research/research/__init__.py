"""Market Research Analyst — one brand URL to a cited US market brief.

The library is the agent. ``run_market_research`` fetches the brand's own pages,
runs three fixed search batches (market, competitors/VoC, then compliance once
the product class is known), has the LLM fill :class:`MarketResearchBrief` in a
single forced tool call, and refuses the result if
:func:`~ascent.research.sanitize.check_brief` finds it unusable.

Two callers wrap the same functions and add nothing: the HTTP route
(``POST /v1/cm/market-research``) and the ``market-research`` plugin's tools. A
Research specialist can later drive those tools in a ReAct loop without this
module changing.

Model Arena is not involved. Its search helper was ported into
:mod:`ascent.research.search`; ``packages/model-arena`` is never imported.
"""

from .brand import BrandPages, FetchFailed, fetch_brand
from .mock import MOCK_BRAND_URL, mock_brief
from .queries import (
    CategoryHint,
    classify_site,
    competitor_seeds,
    competitor_voc_queries,
    compliance_queries,
    market_queries,
    presence_queries,
)
from .run import (
    MarketResearchInput,
    MarketResearchResult,
    ResearchError,
    research_mode,
    run_market_research,
)
from .sanitize import SanitizeResult, check_brief, sanitize_brief
from .schema import (
    COMPETITOR_KINDS,
    DISCLAIMER_KO,
    PRODUCT_CLASSES,
    SCHEMA_VERSION,
    Brand,
    Competitor,
    Compliance,
    MarketResearchBrief,
    Segment,
    UsPosition,
)
from .search import SearchHit, search_web, search_web_batch
from .store import (
    BriefStore,
    FileBriefStore,
    brief_id_for,
    host_slug_for,
    host_slug_of_id,
    looks_like_brief_id,
)

__all__ = [
    "COMPETITOR_KINDS",
    "DISCLAIMER_KO",
    "MOCK_BRAND_URL",
    "PRODUCT_CLASSES",
    "SCHEMA_VERSION",
    "Brand",
    "BrandPages",
    "BriefStore",
    "CategoryHint",
    "Competitor",
    "Compliance",
    "FetchFailed",
    "FileBriefStore",
    "MarketResearchBrief",
    "MarketResearchInput",
    "MarketResearchResult",
    "ResearchError",
    "SanitizeResult",
    "SearchHit",
    "Segment",
    "UsPosition",
    "brief_id_for",
    "check_brief",
    "classify_site",
    "competitor_seeds",
    "competitor_voc_queries",
    "compliance_queries",
    "fetch_brand",
    "host_slug_for",
    "host_slug_of_id",
    "looks_like_brief_id",
    "market_queries",
    "mock_brief",
    "presence_queries",
    "research_mode",
    "run_market_research",
    "sanitize_brief",
    "search_web",
    "search_web_batch",
]
