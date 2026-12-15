"""Production — the only code in the kit that costs money.

Ported from ``apps/web/src/server/stills.ts`` (Gemini native image generation,
one still per call) so the web app and the agent produce the same kind of
asset from the same model. The prompt is assembled here from the approved
asset brief — the model that wrote the brief does not also freestyle the
image prompt, so what the person approved is what gets rendered.

Modes:

* ``MARKETING_MODE=mock|live`` — stills. ``mock`` writes a real (tiny) PNG and
  never touches the network, so produce→review→final is exercisable without a
  key. When the env is unset, a present ``GEMINI_API_KEY`` selects live (the
  board can show a real still) and a missing key stays mock.
* ``MARKETING_VIDEO_MODE=mock|live`` — video. Mock writes a placeholder MP4
  stub. Live is deliberately not wired: Veo generation is a long-running
  operation that outlives a chat turn, and pretending otherwise would mean a
  tool that times out after spending money. The refusal says exactly that.

The **approved-status gate lives in the plugin handler**, not here — this
module renders whatever brief it is handed, and the handler refuses to hand it
an unapproved one. Callers get :class:`ProduceError` with a Korean reason when
production itself cannot happen (no key, bad response, live video).
"""

from __future__ import annotations

import base64
import logging
import os
import uuid
from dataclasses import dataclass
from pathlib import Path

from .schema import AssetMission

__all__ = [
    "ProduceError",
    "ProducedAsset",
    "build_still_prompt",
    "default_assets_dir",
    "marketing_mode",
    "produce_still",
    "produce_video",
    "video_mode",
]

logger = logging.getLogger("ascent.marketing.produce")

_GEMINI_MODEL_DEFAULT = "gemini-2.5-flash-image"

#: A valid 1x1 transparent PNG — the mock asset is a real image file, so the
#: screen that renders `asset_url` behaves the same in both modes.
_MOCK_PNG = base64.b64decode(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk"
    "YPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=="
)

#: Not a real MP4 — a stub whose contents say what it is. Mock video exists to
#: exercise the state machine, not to play.
_MOCK_MP4 = b"mock video placeholder (MARKETING_VIDEO_MODE=mock)"


class ProduceError(RuntimeError):
    """Production could not happen. The message is the user-facing reason."""


@dataclass(frozen=True)
class ProducedAsset:
    filename: str
    #: How the kit refers to the file: relative to the assets dir. Serving it
    #: over HTTP is the UI phase's job; the tools also return `path` for now.
    url: str
    path: str
    prompt: str
    mode: str


def _gemini_key() -> str:
    return (os.environ.get("GEMINI_API_KEY") or os.environ.get("GOOGLE_API_KEY") or "").strip(
        "\"' "
    )


def marketing_mode() -> str:
    explicit = (os.environ.get("MARKETING_MODE") or "").strip().lower()
    if explicit in ("mock", "live"):
        return explicit
    return "live" if _gemini_key() else "mock"


def video_mode() -> str:
    return (os.environ.get("MARKETING_VIDEO_MODE") or "mock").strip().lower()


def default_assets_dir() -> Path:
    root = os.environ.get("MARKETING_ASSETS_DIR")
    if root:
        return Path(root)
    return Path(__file__).resolve().parents[3] / "tmp" / "marketing-assets"


def build_still_prompt(product_name: str, mission: AssetMission, note: str = "") -> str:
    """The image prompt, assembled from the approved brief — nothing else.

    Same skeleton as the web app's ``buildStillPrompt``: editorial product
    photo, square, no typography. The mission contributes the scene
    (``visual``), the mood (``hook_en``) and the audience (``point``); a
    review's ``redo`` note is appended so "배경 밝게" actually reaches the
    second render.
    """
    bits = [
        f"Premium editorial product photograph for {product_name or 'the product'}.",
        "Beauty / wellness still life, natural light, quiet luxury.",
        "Square 1:1 composition. No typography, no logo, no watermark, no UI.",
    ]
    if mission.visual.strip():
        bits.append(f"Scene: {mission.visual.strip()}.")
    if mission.hook_en.strip():
        bits.append(f"Mood from the hook: {mission.hook_en.strip()}.")
    if mission.point.strip():
        bits.append(f"Made to feel right for: {mission.point.strip()}.")
    if note.strip():
        bits.append(f"Revision note: {note.strip()}.")
    return " ".join(bits)


def _ext_from_mime(mime: str) -> str:
    lowered = (mime or "").lower()
    if "jpeg" in lowered or "jpg" in lowered:
        return "jpg"
    if "webp" in lowered:
        return "webp"
    return "png"


async def _generate_still_live(prompt: str) -> tuple[bytes, str]:
    """One Gemini image, or a ProduceError that says why not."""
    key = _gemini_key()
    if not key:
        raise ProduceError("GEMINI_API_KEY가 없습니다 — live 생성에는 키가 필요합니다.")

    import httpx

    model = (os.environ.get("GEMINI_IMAGE_MODEL") or _GEMINI_MODEL_DEFAULT).strip()
    url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"
    async with httpx.AsyncClient(timeout=90.0) as client:
        response = await client.post(
            url,
            params={"key": key},
            json={
                "contents": [{"parts": [{"text": prompt}]}],
                "generationConfig": {"responseModalities": ["TEXT", "IMAGE"]},
            },
        )
    if response.status_code != 200:
        raise ProduceError(f"이미지 생성 실패 ({response.status_code}): {response.text[:300]}")

    data = response.json()
    candidates = data.get("candidates") or []
    parts = (candidates[0].get("content") or {}).get("parts") or [] if candidates else []
    for part in parts:
        inline = part.get("inlineData") or part.get("inline_data") or {}
        if inline.get("data"):
            return (
                base64.b64decode(inline["data"]),
                _ext_from_mime(inline.get("mimeType") or inline.get("mime_type") or "image/png"),
            )
    raise ProduceError("이미지 응답에 파일이 없습니다.")


def _write_asset(assets_dir: Path, kit_id: str, mission_name: str, ext: str, data: bytes) -> ProducedAsset:
    assets_dir.mkdir(parents=True, exist_ok=True)
    stem = f"{kit_id}_{mission_name}_{uuid.uuid4().hex[:8]}"
    safe = "".join(c if c.isalnum() or c in "-_" else "-" for c in stem)
    filename = f"{safe}.{ext}"
    path = assets_dir / filename
    path.write_bytes(data)
    return ProducedAsset(
        filename=filename,
        url=f"assets/{filename}",
        path=str(path),
        prompt="",
        mode="",
    )


async def produce_still(
    kit_id: str,
    mission: AssetMission,
    *,
    product_name: str = "",
    assets_dir: Path | None = None,
) -> ProducedAsset:
    """Render one still for an asset mission. One call, one image, one file."""
    prompt = build_still_prompt(product_name, mission, note=mission.review_note)
    mode = marketing_mode()
    if mode == "live":
        data, ext = await _generate_still_live(prompt)
    else:
        data, ext = _MOCK_PNG, "png"
    asset = _write_asset(assets_dir or default_assets_dir(), kit_id, mission.name, ext, data)
    logger.info("[marketing] still produced kit=%s mission=%s mode=%s", kit_id, mission.name, mode)
    return ProducedAsset(
        filename=asset.filename, url=asset.url, path=asset.path, prompt=prompt, mode=mode
    )


async def produce_video(
    kit_id: str,
    mission: AssetMission,
    *,
    product_name: str = "",
    assets_dir: Path | None = None,
) -> ProducedAsset:
    """One video per call. Live mode is refused until async jobs exist —
    a chat turn cannot wait out a Veo render, and a tool that times out after
    starting a paid job is worse than a refusal."""
    prompt = build_still_prompt(product_name, mission, note=mission.review_note)
    mode = video_mode()
    if mode == "live":
        raise ProduceError(
            "비디오 live 생성은 아직 연결되지 않았습니다 — Veo 렌더는 턴보다 오래 걸려 "
            "비동기 작업이 필요합니다. MARKETING_VIDEO_MODE=mock으로 흐름을 확인하세요."
        )
    asset = _write_asset(assets_dir or default_assets_dir(), kit_id, mission.name, "mp4", _MOCK_MP4)
    logger.info("[marketing] video produced (mock) kit=%s mission=%s", kit_id, mission.name)
    return ProducedAsset(
        filename=asset.filename, url=asset.url, path=asset.path, prompt=prompt, mode=mode
    )
