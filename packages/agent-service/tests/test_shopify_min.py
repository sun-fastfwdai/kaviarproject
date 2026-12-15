"""Brand URL → new Shopify store → live products. Network + CLI are faked."""

from __future__ import annotations

import json
import os
import struct
import sys

import pytest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "src"))

from ascent.shopify_min import (  # noqa: E402
    LaunchConfig,
    Product,
    brand_logo,
    brand_scenes,
    social_links,
    authorize_store,
    brand_name,
    category_page_urls,
    create_dev_store,
    english_handle,
    launch_config,
    main,
    product_page_urls,
    product_set_input,
    products_from_jsonld,
    products_from_shopify_json,
    publish_products,
    push_products,
    read_dotenv,
    scrape,
    scrape_brand,
    shop_domain_from_output,
    slugify,
    store_name,
)

ORG_CONFIG = LaunchConfig(organization_id="4242", plan="basic")

FIXTURE_JSON = {
    "products": [
        {
            "title": "Rice Toner",
            "handle": "rice-toner",
            "body_html": "<p>Glow</p>",
            "vendor": "Kross",
            "variants": [{"price": "18.00"}],
            "images": [{"src": "https://cdn.example/toner.jpg"}],
        },
        {
            "title": "Clay Mask",
            "handle": "clay-mask",
            "variants": [{"price": "22.50"}],
            "images": [],
        },
    ]
}

JSONLD_HTML = """
<html><head>
<script type="application/ld+json">
{"@type":"Product","name":"Serum","description":"Brighten",
 "brand":{"@type":"Brand","name":"Kross"},
 "image":"https://cdn.example/serum.jpg",
 "offers":{"@type":"Offer","price":"29.00"}}
</script>
</head>
<body><a href="/products/serum">Serum</a></body></html>
"""


class FakeResponse:
    def __init__(self, raw: bytes, status: int = 200):
        self._raw = raw
        self.status = status

    def read(self, _n: int = -1) -> bytes:
        return self._raw

    def __enter__(self):
        return self

    def __exit__(self, *args):
        return False


def test_slugify():
    assert slugify("Rice Toner!") == "rice-toner"


def test_english_handle_reslugs_handles_that_came_from_a_korean_title():
    # "블러글로이 립틴트 34종" slugs to "34", which is no name for a URL.
    assert (
        english_handle("34", "블러글로이 립틴트 34종", "Blurglowy Lip Tint, 34 types")
        == "blurglowy-lip-tint-34-types"
    )
    assert (
        english_handle("product", "커버 마스터 쿠션", "Cover Master Cushion")
        == "cover-master-cushion"
    )


def test_english_handle_leaves_an_english_handle_alone():
    assert english_handle("rice-toner", "Rice Toner", "Rice Toner") == "rice-toner"
    # No translation to fall back on: better a weak handle than none.
    assert english_handle("34", "블러글로이 립틴트 34종", "") == "34"


def test_products_from_shopify_json_limit():
    products = products_from_shopify_json(FIXTURE_JSON, limit=1, source_url="https://kross.test")
    assert len(products) == 1
    assert products[0].title == "Rice Toner"
    assert products[0].price == "18.00"
    assert products[0].image_urls == ["https://cdn.example/toner.jpg"]


def test_products_from_jsonld():
    products = products_from_jsonld(JSONLD_HTML, limit=5, page_url="https://kross.test/p")
    assert [p.title for p in products] == ["Serum"]
    assert products[0].price == "29.00"
    assert products[0].vendor == "Kross"


def _product_group_html(name: str) -> str:
    payload = {
        "@type": "ProductGroup",
        "name": name,
        "hasVariant": [
            {
                "@type": "Product",
                "name": f"{name} 1EA",
                "image": ["https://cdn.example/serum.jpg"],
                "brand": {"@type": "Brand", "name": "데저트프리"},
                "description": "광채 세럼",
                "offers": {"@type": "Offer", "price": 39900, "priceCurrency": "KRW"},
            },
            {
                "@type": "Product",
                "name": f"{name} 2EA",
                "offers": {"@type": "Offer", "price": 75600, "priceCurrency": "KRW"},
            },
        ],
        "offers": {
            "@type": "AggregateOffer",
            "lowPrice": 39900,
            "highPrice": 75600,
            "priceCurrency": "KRW",
        },
    }
    return f'<script type="application/ld+json">{json.dumps(payload, ensure_ascii=False)}</script>'


def test_products_from_jsonld_reads_a_cafe24_product_group_as_one_product():
    products = products_from_jsonld(
        _product_group_html("글로우 씨 세럼"),
        limit=5,
        page_url="https://desertfree.com/product/detail.html?product_no=20",
    )
    assert len(products) == 1
    assert products[0].title == "글로우 씨 세럼"
    assert products[0].price == "39900"
    assert products[0].currency == "krw"
    assert products[0].vendor == "데저트프리"
    assert products[0].image_urls == ["https://cdn.example/serum.jpg"]
    assert products[0].handle == "product-20"


def test_scrape_prefers_products_json():
    def opener(request, timeout=0):
        url = request.full_url
        if url.endswith("/products.json?limit=5") or "/products.json" in url:
            return FakeResponse(json.dumps(FIXTURE_JSON).encode())
        raise AssertionError(f"unexpected fetch {url}")

    source, products = scrape("https://kross.test", limit=5, opener=opener)
    assert source == "shopify_json"
    assert [p.handle for p in products] == ["rice-toner", "clay-mask"]


def test_scrape_falls_back_to_jsonld():
    def opener(request, timeout=0):
        url = request.full_url
        if "/products.json" in url:
            return FakeResponse(b"", status=404)
        if url.rstrip("/") == "https://kross.test":
            return FakeResponse(JSONLD_HTML.encode())
        raise AssertionError(f"unexpected fetch {url}")

    source, products = scrape("https://kross.test", limit=5, opener=opener)
    assert source == "jsonld"
    assert products[0].handle == "serum"


def test_push_creates_active_products_through_the_cli():
    sent: list[dict] = []

    def runner(argv):
        assert argv[:2] == ["store", "execute"]
        assert "--allow-mutations" in argv
        assert argv[argv.index("--store") + 1] == "demo.myshopify.com"
        sent.append(json.loads(argv[argv.index("--variables") + 1]))
        created = {"productSet": {"product": {"id": "gid://shopify/Product/1", "handle": "rice-toner"}}}
        return 0, json.dumps(created), ""

    product = Product(title="Rice Toner", handle="rice-toner", price="18.00")
    results = push_products([product], shop="demo.myshopify.com", runner=runner)
    assert results[0]["ok"] is True
    assert results[0]["id"] == "gid://shopify/Product/1"
    # DRAFT would keep it off the storefront even after publishing.
    assert sent[0]["input"]["status"] == "ACTIVE"
    assert sent[0]["input"]["variants"][0]["price"] == "18.00"
    # Re-running against the same store must update, not duplicate.
    assert sent[0]["identifier"] == {"handle": "rice-toner"}


ONLINE_STORE_PUB = "gid://shopify/Publication/11"
PUBLICATIONS = {
    "publications": {
        "nodes": [
            {"id": "gid://shopify/Publication/10", "catalog": {"title": "Channel Catalog 10 for Point of Sale"}},
            {"id": ONLINE_STORE_PUB, "catalog": {"title": "Channel Catalog 11 for Online Store"}},
            {"id": "gid://shopify/Publication/12", "catalog": {"title": "Channel Catalog 12 for Shop"}},
        ]
    }
}


def test_publish_puts_each_created_product_on_the_online_store():
    published: list[dict] = []

    def runner(argv):
        query = argv[argv.index("--query") + 1]
        if query.startswith("{ publications"):
            assert "--allow-mutations" not in argv
            return 0, json.dumps(PUBLICATIONS), ""
        assert "publishablePublish" in query and "--allow-mutations" in argv
        published.append(json.loads(argv[argv.index("--variables") + 1]))
        return 0, json.dumps({"publishablePublish": {"userErrors": []}}), ""

    results = [
        {"handle": "a", "ok": True, "id": "gid://shopify/Product/1"},
        {"handle": "b", "ok": False, "error": "taken"},
    ]
    publish_products(results, shop="demo.myshopify.com", runner=runner)
    assert results[0]["published"] is True
    assert "published" not in results[1]
    assert published == [
        {"id": "gid://shopify/Product/1", "input": [{"publicationId": ONLINE_STORE_PUB}]}
    ]


def test_publish_reports_a_missing_online_store_channel():
    runner = lambda argv: (0, json.dumps({"publications": {"nodes": []}}), "")  # noqa: E731
    results = [{"handle": "a", "ok": True, "id": "gid://shopify/Product/1"}]
    publish_products(results, shop="demo.myshopify.com", runner=runner)
    assert results[0]["published"] is False
    assert "not found" in results[0]["publish_error"]


def test_publish_reports_user_errors():
    def runner(argv):
        if "publications" in argv[argv.index("--query") + 1]:
            return 0, json.dumps(PUBLICATIONS), ""
        errors = {"publishablePublish": {"userErrors": [{"field": "id", "message": "nope"}]}}
        return 0, json.dumps(errors), ""

    results = [{"handle": "a", "ok": True, "id": "gid://shopify/Product/1"}]
    publish_products(results, shop="demo.myshopify.com", runner=runner)
    assert results[0]["published"] is False
    assert results[0]["publish_error"][0]["message"] == "nope"


def test_push_reports_user_errors():
    errors = {"productSet": {"product": None, "userErrors": [{"field": "handle", "message": "taken"}]}}
    results = push_products(
        [Product(title="X", handle="x")],
        shop="demo.myshopify.com",
        runner=lambda argv: (0, json.dumps(errors), ""),
    )
    assert results[0]["ok"] is False
    assert results[0]["error"][0]["message"] == "taken"


def test_push_reports_a_cli_failure():
    results = push_products(
        [Product(title="X", handle="x")],
        shop="demo.myshopify.com",
        runner=lambda argv: (1, "", "not authorized"),
    )
    assert results[0] == {"handle": "x", "ok": False, "error": "not authorized"}


def test_product_set_input_skips_non_http_images():
    product = Product(title="X", handle="x", image_urls=["/relative.jpg", "https://cdn.example/a.jpg"])
    assert product_set_input(product)["files"] == [
        {"originalSource": "https://cdn.example/a.jpg", "contentType": "IMAGE"}
    ]


def test_product_set_input_omits_files_when_there_are_no_images():
    payload = product_set_input(Product(title="X", handle="x"))
    assert "files" not in payload
    assert payload["variants"][0]["price"] == "0.00"
    # A variant still needs its option value or Shopify rejects the mutation.
    assert payload["variants"][0]["optionValues"] == [
        {"optionName": "Title", "name": "Default Title"}
    ]


# --- finding the product pages ----------------------------------------------


def test_product_page_urls_reads_makeshop_detail_html():
    html = """
    <a href="/shop/shopdetail.html?branduid=15">Foam</a>
    <a href="/shop/shopdetail.html?branduid=15&amp;xcode=016">Foam again</a>
    <a href="/shop/shopbrand.html?xcode=016&amp;type=Y">Category</a>
    """
    urls = product_page_urls(html, origin="https://beplain.co.kr", limit=10)
    assert urls == ["https://beplain.co.kr/shop/shopdetail.html?branduid=15"]


def test_product_page_urls_reads_cafe24_detail_html():
    html = """
    <a href="/product/detail.html?product_no=20&amp;cate_no=1&amp;display_group=3">Serum</a>
    <a href="/product/detail.html?product_no=20&amp;cate_no=29">Serum again</a>
    <a href="/product/detail.html">Template</a>
    <a href="/product/detail.html##param##">Placeholder</a>
    <a href="/board/product/write.html?product_no=20">Review form</a>
    <a href="/product/serum/20/">Pretty, same product</a>
    <a href="/product/detail.html?product_no=9">Cream</a>
    """
    urls = product_page_urls(html, origin="https://desertfree.com", limit=10)
    assert urls == [
        "https://desertfree.com/product/detail.html?product_no=20",
        "https://desertfree.com/product/detail.html?product_no=9",
    ]


def test_scrape_reads_cafe24_shops_that_link_detail_html():
    home = """
    <a href="/product/detail.html?product_no=20&amp;cate_no=1">Serum</a>
    <a href="/product/detail.html?product_no=9&amp;cate_no=1">Cream</a>
    """

    def opener(request, timeout=0):
        url = request.full_url
        if "/products.json" in url:
            return FakeResponse(b"{}", status=404)
        if "product_no=20" in url:
            return FakeResponse(_product_group_html("글로우 씨 세럼").encode())
        if "product_no=9" in url:
            return FakeResponse(_product_group_html("수분 크림").encode())
        if url.rstrip("/") == "https://desertfree.com":
            return FakeResponse(home.encode())
        raise AssertionError(f"unexpected fetch {url}")

    source, products = scrape("https://desertfree.com", limit=5, opener=opener)
    assert source == "product_pages"
    assert [p.title for p in products] == ["글로우 씨 세럼", "수분 크림"]
    assert [p.handle for p in products] == ["product-20", "product-9"]
    assert [p.price for p in products] == ["39900", "39900"]


def test_product_page_urls_reads_imweb_and_cafe24_and_shopify_links():
    html = """
    <a href="/shop_view/?idx=326">Tea set</a>
    <a href="/shop_view/?idx=326&amp;from=main">Tea set again</a>
    <a href="/shop_view/">No product here</a>
    <a href="/product/막걸리-3병/91/category/73/display/1/">Makgeolli</a>
    <a href="/products/rice-toner">Toner</a>
    <a href="/product/list.html?cate_no=47">Category</a>
    """
    urls = product_page_urls(html, origin="https://shop.test", limit=10)
    assert urls == [
        "https://shop.test/shop_view/?idx=326",
        "https://shop.test/product/%EB%A7%89%EA%B1%B8%EB%A6%AC-3%EB%B3%91/91/category/73/display/1/",
        "https://shop.test/products/rice-toner",
    ]


def test_category_page_urls_puts_pretty_categories_first_and_stays_on_the_host():
    html = """
    <a href="/product/list.html?cate_no=47">Raw category</a>
    <a href="/category/%EC%A0%84%EC%B2%B4-%EC%83%81%ED%92%88/73/">All products</a>
    <a href="https://blog.other.test/category/food/12/">Someone else's</a>
    <a href="/shopinfo/about.html">About</a>
    """
    assert category_page_urls(html, origin="https://shop.test") == [
        # Already escaped, and escaped once — not %25EC.
        "https://shop.test/category/%EC%A0%84%EC%B2%B4-%EC%83%81%ED%92%88/73/",
        "https://shop.test/product/list.html?cate_no=47",
    ]


def test_scrape_looks_behind_a_category_when_the_page_links_no_product():
    listing = '<a href="/product/makgeolli/91/">Makgeolli</a>'
    detail = JSONLD_HTML.replace("Serum", "Makgeolli")
    fetched: list[str] = []

    def opener(request, timeout=0):
        url = request.full_url
        fetched.append(url)
        if "/products.json" in url:
            return FakeResponse(b"{}")
        if url.rstrip("/") == "https://shop.test":
            return FakeResponse(b'<a href="/product/list.html?cate_no=7">Shop</a>')
        if "list.html" in url:
            return FakeResponse(listing.encode())
        return FakeResponse(detail.encode())

    source, products = scrape("https://shop.test", limit=2, opener=opener)
    assert source == "product_pages"
    assert [p.title for p in products] == ["Makgeolli"]
    assert "https://shop.test/product/list.html?cate_no=7" in fetched


def test_scrape_brand_comes_back_when_the_english_shop_is_empty():
    korean = (
        '<link rel="alternate" hreflang="en-US" href="https://en.kross.test/shop2/" />'
        '<a href="/products/serum">Serum</a>'
    ) + JSONLD_HTML

    def opener(request, timeout=0):
        url = request.full_url
        if "/products.json" in url:
            return FakeResponse(b"{}")
        if "en.kross.test" in url:
            return FakeResponse(b"<html><body>coming soon</body></html>")
        return FakeResponse(korean.encode())

    entry, switched, source, products = scrape_brand("https://kross.test", limit=2, opener=opener)
    assert (entry, switched, source) == ("https://kross.test", False, "jsonld")
    assert [p.title for p in products] == ["Serum"]


def test_scrape_brand_uses_the_english_shop_when_it_sells_something():
    korean = '<link rel="alternate" hreflang="en" href="https://en.kross.test/" />'

    def opener(request, timeout=0):
        url = request.full_url
        if "/products.json" in url:
            return FakeResponse(b"{}")
        if "en.kross.test" in url:
            return FakeResponse(JSONLD_HTML.encode())
        return FakeResponse(korean.encode())

    entry, switched, source, products = scrape_brand("https://kross.test", limit=2, opener=opener)
    assert (entry, switched, source) == ("https://en.kross.test/", True, "jsonld")
    assert [p.title for p in products] == ["Serum"]


def test_scrape_errors_when_empty():
    def opener(request, timeout=0):
        url = request.full_url
        if "/products.json" in url:
            return FakeResponse(b"{}")
        return FakeResponse(b"<html><body>hello</body></html>")

    with pytest.raises(RuntimeError, match="no products found"):
        scrape("https://kross.test", opener=opener)


# --- naming the new store ---------------------------------------------------


def test_brand_name_prefers_host():
    assert brand_name("https://www.allbirds.com", []) == "Allbirds"


def test_brand_name_ignores_third_party_vendor_on_a_brand_host():
    # Allbirds' first product is a returns-insurance add-on by "re:do".
    products = [Product(title="Free Returns Coverage", handle="frc", vendor="re:do")]
    assert brand_name("https://www.allbirds.com", products) == "Allbirds"


def test_brand_name_uses_majority_vendor_when_host_is_generic():
    products = [
        Product(title="a", handle="a", vendor="re:do"),
        Product(title="b", handle="b", vendor="Anua"),
        Product(title="c", handle="c", vendor="Anua"),
    ]
    assert brand_name("https://shop.example.com", products) == "Anua"


def test_store_name_adds_us_once():
    assert store_name("Anua") == "Anua US"
    assert store_name("Anua US") == "Anua US"


def test_store_name_strips_characters_shopify_cannot_use():
    assert store_name("re:do") == "re do US"
    assert store_name("!!!") == "New Brand US"


# --- creating the store -----------------------------------------------------


def test_shop_domain_from_json_output():
    stdout = json.dumps({"storeFqdn": "anua-us.myshopify.com"})
    assert shop_domain_from_output(stdout, "") == "anua-us.myshopify.com"


def test_shop_domain_from_human_output():
    assert shop_domain_from_output("Created https://Anua-US.myshopify.com/admin", "") == (
        "anua-us.myshopify.com"
    )


def test_create_dev_store_passes_org_and_country():
    seen: list[list[str]] = []

    def runner(argv):
        seen.append(argv)
        return 0, json.dumps({"storeFqdn": "anua-us.myshopify.com"}), ""

    shop = create_dev_store("Anua US", config=ORG_CONFIG, runner=runner)
    assert shop == "anua-us.myshopify.com"
    argv = seen[0]
    assert argv[:3] == ["store", "create", "dev"]
    assert argv[argv.index("--name") + 1] == "Anua US"
    assert argv[argv.index("--organization-id") + 1] == "4242"
    assert argv[argv.index("--country") + 1] == "US"
    assert argv[argv.index("--plan") + 1] == "basic"
    assert "--json" in argv


def test_create_dev_store_surfaces_cli_error():
    def runner(argv):
        return 1, "", "Store name already taken"

    with pytest.raises(RuntimeError, match="Store name already taken"):
        create_dev_store("Anua US", config=ORG_CONFIG, runner=runner)


# --- authorizing the app on that new store -----------------------------------


def test_authorize_store_asks_for_products_and_publications_on_that_store():
    seen: list[list[str]] = []

    def runner(argv):
        seen.append(argv)
        return 0, json.dumps({"store": "anua-us.myshopify.com", "scopes": ["write_products"]}), ""

    authorize_store("anua-us.myshopify.com", runner=runner)
    assert seen[0][:2] == ["store", "auth"]
    assert seen[0][seen[0].index("--store") + 1] == "anua-us.myshopify.com"
    scopes = seen[0][seen[0].index("--scopes") + 1].split(",")
    # Publishing to the Online Store channel is a separate permission.
    assert {"write_products", "write_publications"} <= set(scopes)


def test_authorize_store_surfaces_the_cli_error():
    with pytest.raises(RuntimeError, match="store auth failed: port in use"):
        authorize_store("s.myshopify.com", runner=lambda argv: (1, "", "port in use"))


# --- config -----------------------------------------------------------------


def test_read_dotenv_parses_quotes_and_comments(tmp_path):
    path = tmp_path / ".env.local"
    path.write_text('# c\nSHOPIFY_ORGANIZATION_ID="99"\nSHOPIFY_STORE_PLAN=grow\nbad line\n')
    values = read_dotenv(path)
    assert values["SHOPIFY_ORGANIZATION_ID"] == "99"
    assert values["SHOPIFY_STORE_PLAN"] == "grow"


def test_launch_config_env_overrides_dotenv(monkeypatch):
    monkeypatch.setenv("SHOPIFY_ORGANIZATION_ID", "from-env")
    monkeypatch.delenv("SHOPIFY_STORE_PLAN", raising=False)
    config = launch_config({"SHOPIFY_ORGANIZATION_ID": "from-file", "SHOPIFY_STORE_PLAN": "grow"})
    assert config.organization_id == "from-env"
    assert config.plan == "grow"
    assert config.ready is True
    assert config.missing() == []


def test_launch_config_without_an_org_is_not_ready(monkeypatch):
    monkeypatch.delenv("SHOPIFY_ORGANIZATION_ID", raising=False)
    config = launch_config({})
    assert config.ready is False
    assert config.missing() == ["SHOPIFY_ORGANIZATION_ID"]


# --- end to end (fake CLI + fake network) -----------------------------------


def _no_org_env(monkeypatch):
    for name in ("SHOPIFY_ORGANIZATION_ID", "SHOPIFY_STORE_PLAN"):
        monkeypatch.delenv(name, raising=False)
    monkeypatch.setattr("ascent.shopify_min.read_dotenv", lambda path=None: {})


def test_main_dry_run_names_the_store_without_creating_it(capsys, monkeypatch):
    _no_org_env(monkeypatch)
    monkeypatch.setattr(
        "ascent.shopify_min.urlopen",
        lambda request, timeout=0: FakeResponse(json.dumps(FIXTURE_JSON).encode()),
    )

    def forbidden(argv):
        raise AssertionError("dry-run must not create a store")

    monkeypatch.setattr("ascent.shopify_min._run_shopify", forbidden)

    assert main(["https://kross.test", "--limit", "1", "--dry-run"]) == 0
    out = json.loads(capsys.readouterr().out)
    assert out["dry_run"] is True
    assert out["would_create_store"] == "Kross US"
    assert out["products"][0]["title"] == "Rice Toner"


def test_main_without_org_credentials_stays_dry(capsys, monkeypatch):
    _no_org_env(monkeypatch)
    monkeypatch.setattr(
        "ascent.shopify_min.urlopen",
        lambda request, timeout=0: FakeResponse(json.dumps(FIXTURE_JSON).encode()),
    )
    monkeypatch.setattr(
        "ascent.shopify_min._run_shopify",
        lambda argv: (_ for _ in ()).throw(AssertionError("no credentials, no store")),
    )

    assert main(["https://kross.test", "--limit", "1"]) == 0
    assert json.loads(capsys.readouterr().out)["dry_run"] is True


def _org_env(monkeypatch):
    monkeypatch.setenv("SHOPIFY_ORGANIZATION_ID", "4242")
    monkeypatch.setattr("ascent.shopify_min.read_dotenv", lambda path=None: {})


def _fake_cli(shop: str = "kross-us.myshopify.com", log: list | None = None):
    """Stand-in for the shopify CLI: create the store, authorize it, mutate."""

    def runner(argv):
        if log is not None:
            log.append(argv)
        if argv[:3] == ["store", "create", "dev"]:
            return 0, json.dumps({"storeFqdn": shop}), ""
        if argv[:2] == ["store", "auth"]:
            return 0, json.dumps({"store": shop, "scopes": ["write_products"]}), ""
        if argv[:2] == ["store", "execute"]:
            query = argv[argv.index("--query") + 1]
            if query.startswith("{ publications"):
                return 0, json.dumps(PUBLICATIONS), ""
            if "publishablePublish" in query:
                return 0, json.dumps({"publishablePublish": {"userErrors": []}}), ""
            handle = json.loads(argv[argv.index("--variables") + 1])["input"]["handle"]
            created = {"product": {"id": f"gid://shopify/Product/{handle}", "handle": handle}}
            return 0, json.dumps({"productSet": {**created, "userErrors": []}}), ""
        raise AssertionError(f"unexpected argv {argv}")

    return runner


def test_main_creates_a_new_store_then_pushes_into_it(capsys, monkeypatch):
    _org_env(monkeypatch)
    calls: list[list[str]] = []
    monkeypatch.setattr("ascent.shopify_min._run_shopify", _fake_cli(log=calls))
    monkeypatch.setattr(
        "ascent.shopify_min.urlopen",
        lambda request, timeout=0: FakeResponse(json.dumps(FIXTURE_JSON).encode()),
    )

    assert main(["https://kross.test", "--limit", "2"]) == 0
    out = json.loads(capsys.readouterr().out)
    created = [a[a.index("--name") + 1] for a in calls if a[:3] == ["store", "create", "dev"]]
    assert created == ["Kross US"]
    assert out["store_created"] is True
    assert out["shop"] == "kross-us.myshopify.com"
    assert out["pushed"] == 2
    assert out["published"] == 2
    assert all(r["published"] for r in out["results"])
    assert out["admin_url"] == "https://admin.shopify.com/store/kross-us/products"
    # Every product went into the store we just created, not somewhere shared.
    targets = {a[a.index("--store") + 1] for a in calls if a[:2] == ["store", "execute"]}
    assert targets == {"kross-us.myshopify.com"}


def test_main_reports_create_failure_without_a_traceback(capsys, monkeypatch):
    _org_env(monkeypatch)
    monkeypatch.setattr(
        "ascent.shopify_min.urlopen",
        lambda request, timeout=0: FakeResponse(json.dumps(FIXTURE_JSON).encode()),
    )
    monkeypatch.setattr(
        "ascent.shopify_min._run_shopify",
        lambda argv: (_ for _ in ()).throw(RuntimeError("shopify CLI not found")),
    )

    assert main(["https://kross.test", "--limit", "1"]) == 1
    captured = capsys.readouterr()
    assert "error: shopify CLI not found" in captured.err
    assert captured.out == ""


def test_main_stops_when_the_store_cannot_be_authorized(capsys, monkeypatch):
    _org_env(monkeypatch)
    monkeypatch.setattr(
        "ascent.shopify_min.urlopen",
        lambda request, timeout=0: FakeResponse(json.dumps(FIXTURE_JSON).encode()),
    )

    def runner(argv):
        if argv[:3] == ["store", "create", "dev"]:
            return 0, json.dumps({"storeFqdn": "kross-us.myshopify.com"}), ""
        if argv[:2] == ["store", "auth"]:
            return 1, "", "Port 13387 is already in use."
        raise AssertionError("must not push products without authorization")

    monkeypatch.setattr("ascent.shopify_min._run_shopify", runner)

    assert main(["https://kross.test", "--limit", "1"]) == 1
    assert "Port 13387 is already in use." in capsys.readouterr().err


def test_main_into_shop_skips_creation(capsys, monkeypatch):
    monkeypatch.delenv("SHOPIFY_ORGANIZATION_ID", raising=False)
    monkeypatch.setattr("ascent.shopify_min.read_dotenv", lambda path=None: {})
    monkeypatch.setattr(
        "ascent.shopify_min.urlopen",
        lambda request, timeout=0: FakeResponse(json.dumps(FIXTURE_JSON).encode()),
    )

    def runner(argv):
        if argv[:3] == ["store", "create", "dev"]:
            raise AssertionError("--into-shop must not create a store")
        return _fake_cli("existing.myshopify.com")(argv)

    monkeypatch.setattr("ascent.shopify_min._run_shopify", runner)

    assert main(["https://kross.test", "--limit", "1", "--into-shop", "existing.myshopify.com"]) == 0
    out = json.loads(capsys.readouterr().out)
    assert out["store_created"] is False
    assert out["shop"] == "existing.myshopify.com"


# --- ndjson stream (what the /launch page reads) -----------------------------


def _events(out: str) -> list[dict]:
    return [json.loads(line) for line in out.splitlines() if line.strip()]


def test_main_ndjson_streams_each_stage_then_done(capsys, monkeypatch):
    _org_env(monkeypatch)
    monkeypatch.setattr("ascent.shopify_min._run_shopify", _fake_cli())
    monkeypatch.setattr(
        "ascent.shopify_min.urlopen",
        lambda request, timeout=0: FakeResponse(json.dumps(FIXTURE_JSON).encode()),
    )

    assert main(["https://kross.test", "--limit", "1", "--ndjson"]) == 0
    events = _events(capsys.readouterr().out)
    # The three between `scraping` and `scraped` are the slow parts of a scrape
    # (catalog, hero vetting, translation) reporting themselves, so a build can
    # show where it is instead of a spinner.
    assert [e["event"] for e in events] == [
        "scraping",
        "extracted",
        "banners",
        "translating",
        "translated",
        "scraped",
        "creating_store",
        "store_ready",
        "authorizing",
        "pushing",
        "publishing",
        "done",
    ]
    scraped = next(e for e in events if e["event"] == "scraped")
    assert scraped["store_name"] == "Kross US"
    assert scraped["products"][0]["title"] == "Rice Toner"
    done = events[-1]
    assert done["shop"] == "kross-us.myshopify.com"
    assert done["admin_url"] == "https://admin.shopify.com/store/kross-us/products"


def test_main_ndjson_reports_missing_credentials_as_a_dry_done(capsys, monkeypatch):
    _no_org_env(monkeypatch)
    monkeypatch.setattr(
        "ascent.shopify_min.urlopen",
        lambda request, timeout=0: FakeResponse(json.dumps(FIXTURE_JSON).encode()),
    )

    assert main(["https://kross.test", "--limit", "1", "--ndjson"]) == 0
    done = _events(capsys.readouterr().out)[-1]
    assert done["event"] == "done"
    assert done["dry_run"] is True
    assert done["missing"] == ["SHOPIFY_ORGANIZATION_ID"]


def test_main_ndjson_emits_an_error_event_when_the_cli_fails(capsys, monkeypatch):
    _org_env(monkeypatch)
    monkeypatch.setattr(
        "ascent.shopify_min.urlopen",
        lambda request, timeout=0: FakeResponse(json.dumps(FIXTURE_JSON).encode()),
    )
    monkeypatch.setattr(
        "ascent.shopify_min._run_shopify",
        lambda argv: (_ for _ in ()).throw(RuntimeError("shopify CLI not found")),
    )

    assert main(["https://kross.test", "--limit", "1", "--ndjson"]) == 1
    last = _events(capsys.readouterr().out)[-1]
    assert last == {"event": "error", "message": "shopify CLI not found"}


def test_social_links_keeps_one_profile_and_drops_share_buttons():
    html = """
      <a href="https://www.instagram.com/percentscience_global/">ig</a>
      <a href="https://www.instagram.com/share/abc">share</a>
      <a href="https://www.facebook.com/sharer/sharer.php?u=1">fb</a>
      <a href="https://www.tiktok.com/@percent">tt</a>
    """
    assert social_links(html) == [
        {"kind": "instagram", "url": "https://www.instagram.com/percentscience_global"},
        {"kind": "tiktok", "url": "https://www.tiktok.com/@percent"},
    ]


def test_brand_logo_prefers_jsonld_then_a_file_named_logo():
    html = '<script type="application/ld+json">{"@type":"Organization","logo":"https://cdn.test/mark.png"}</script>'
    assert brand_logo(html, base_url="https://brand.test") == "https://cdn.test/mark.png"
    named = '<img src="https://cdn.test/files/brand-logo.png">'
    assert brand_logo(named, base_url="https://brand.test") == "https://cdn.test/files/brand-logo.png"


def test_brand_scenes_skips_product_photos_and_banners():
    html = """
      <img src="https://cdn.test/files/product.jpg">
      <img src="https://cdn.test/files/scene.jpg">
    """

    def opener(request, timeout=0):
        url = request.full_url if hasattr(request, "full_url") else request
        # 800x800 scene, 2000x1000 banner-shaped product stand-in
        if "scene" in str(url):
            body = b"\x89PNG\r\n\x1a\n" + b"\x00" * 8 + struct.pack(">II", 800, 900)
        else:
            body = b"\x89PNG\r\n\x1a\n" + b"\x00" * 8 + struct.pack(">II", 1920, 1080)
        return FakeResponse(body)

    scenes = brand_scenes(
        html,
        base_url="https://brand.test",
        exclude=["https://cdn.test/files/product.jpg"],
        opener=opener,
    )
    assert scenes == [{"url": "https://cdn.test/files/scene.jpg", "width": 800, "height": 900}]


def test_brand_scenes_skips_video_posters():
    html = """
      <img src="https://cdn.test/files/preview_images/abc.thumbnail.0000000000.jpg">
      <img src="https://cdn.test/files/pour.jpg">
    """

    def opener(request, timeout=0):
        return FakeResponse(b"\x89PNG\r\n\x1a\n" + b"\x00" * 8 + struct.pack(">II", 1200, 1600))

    scenes = brand_scenes(html, base_url="https://brand.test", exclude=[], opener=opener)
    assert scenes == [{"url": "https://cdn.test/files/pour.jpg", "width": 1200, "height": 1600}]


def test_brand_scenes_drops_a_product_photo_served_from_another_cdn():
    """The page and `products.json` name one file from two hosts."""
    html = '<img src="https://percentscience.com/cdn/shop/files/sunserum.webp?v=1">'

    def opener(request, timeout=0):
        return FakeResponse(b"\x89PNG\r\n\x1a\n" + b"\x00" * 8 + struct.pack(">II", 2216, 2216))

    scenes = brand_scenes(
        html,
        base_url="https://percentscience.com",
        exclude=["https://cdn.shopify.com/s/files/1/0602/files/sunserum.webp?v=1748595628"],
        opener=opener,
    )
    assert scenes == []


def test_image_size_reads_gif_and_lossless_webp():
    gif = b"GIF89a" + struct.pack("<HH", 1200, 900) + b"\x00" * 16
    assert _image_size("https://cdn.test/a.gif", opener=lambda *a, **k: FakeResponse(gif)) == (1200, 900)
    # VP8L packs width-1 and height-1 into 14 bits each after the signature byte.
    bits = (1000 - 1) | ((800 - 1) << 14)
    webp = b"RIFF" + b"\x00" * 4 + b"WEBPVP8L" + b"\x00" * 4 + b"\x2f" + bits.to_bytes(4, "little") + b"\x00" * 8
    assert _image_size("https://cdn.test/a.webp", opener=lambda *a, **k: FakeResponse(webp)) == (1000, 800)


def test_brand_scenes_reads_protocol_relative_srcset_once():
    html = """
      <img srcset="//cdn.test/files/scene.webp?v=1&amp;width=300 300w, //cdn.test/files/scene.webp?v=1&amp;width=1200 1200w">
    """

    def opener(request, timeout=0):
        return FakeResponse(b"\x89PNG\r\n\x1a\n" + b"\x00" * 8 + struct.pack(">II", 1200, 1400))

    scenes = brand_scenes(html, base_url="https://brand.test", exclude=[], opener=opener)
    assert scenes == [{"url": "https://cdn.test/files/scene.webp?v=1", "width": 1200, "height": 1400}]
