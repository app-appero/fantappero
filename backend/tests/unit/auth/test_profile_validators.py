"""Profile validation unit tests (EP02-02)."""

from __future__ import annotations

import pytest

from auth.exceptions import ValidationAuthError
from auth.profile_validators import (
    avatar_size_limit_label,
    detect_avatar_content_type,
    validate_avatar_upload,
    validate_language,
    validate_policy_version,
    validate_profile_display_name,
    validate_profile_nickname,
    validate_timezone,
)

_MINIMAL_PNG = (
    b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01"
    b"\x00\x00\x00\x01\x08\x06\x00\x00\x00\x1f\x15\xc4\x89"
    b"\x00\x00\x00\x0bIDATx\x9cc\x00\x01\x00\x00\x05\x00\x01"
    b"\r\n-\xb4\x00\x00\x00\x00IEND\xaeB`\x82"
)


def test_validate_profile_display_name_trims() -> None:
    assert validate_profile_display_name("  Marco  ") == "Marco"


def test_validate_profile_display_name_rejects_empty() -> None:
    with pytest.raises(ValidationAuthError, match="nome visualizzato"):
        validate_profile_display_name("   ")


def test_validate_profile_nickname_normalizes_and_allows_empty() -> None:
    assert validate_profile_nickname("  Nick  Name ") == "Nick Name"
    assert validate_profile_nickname("  ") is None


def test_validate_profile_nickname_rejects_invalid_values() -> None:
    with pytest.raises(ValidationAuthError, match="nickname"):
        validate_profile_nickname("x")
    with pytest.raises(ValidationAuthError, match="nickname"):
        validate_profile_nickname("nome!")


@pytest.mark.parametrize(
    "lookalike",
    [
        "q\u043007nick1119",  # «a» cirillica (U+0430) al posto della «a» latina
        "\u0410DMIN",  # «A» cirillica maiuscola (U+0410)
        "\u03bd\u03b9\u03ba\u03bf\u03c2",  # «nikos» in greco
        "nick\u03bf",  # «o» greca (U+03BF) in coda
        "a×b",  # «×»: tra le lettere accentate ma non è una lettera
    ],
)
def test_validate_profile_nickname_rejects_non_latin_lookalikes(lookalike: str) -> None:
    """QA 19/11: un nickname con lettere cirilliche o greche si spacciava per un altro."""
    with pytest.raises(ValidationAuthError) as exc:
        validate_profile_nickname(lookalike)
    assert exc.value.code == "invalid_nickname"
    assert "latine" in exc.value.message


def test_validate_profile_nickname_keeps_accented_latin_letters() -> None:
    assert validate_profile_nickname("Niccolò") == "Niccolò"
    assert validate_profile_nickname("José") == "José"
    assert validate_profile_nickname("Ærø_Øst-ÿ.ß") == "Ærø_Øst-ÿ.ß"
    # Accento scritto come carattere combinante: NFKC lo ricompone in «ò».
    assert validate_profile_nickname("Niccolo\u0300") == "Niccolò"
    # Le lettere a larghezza piena restano ammesse perché NFKC le riporta all'ASCII.
    assert validate_profile_nickname("ＡＤＭＩＮ") == "ADMIN"


def test_validate_language_accepts_italian() -> None:
    assert validate_language("it") == "it"


def test_validate_language_rejects_unsupported() -> None:
    with pytest.raises(ValidationAuthError, match="non è ancora disponibile"):
        validate_language("en")


def test_validate_timezone_accepts_rome() -> None:
    assert validate_timezone("Europe/Rome") == "Europe/Rome"


def test_validate_timezone_rejects_invalid() -> None:
    with pytest.raises(ValidationAuthError, match="fuso orario"):
        validate_timezone("Not/AZone")


def test_validate_policy_version_matches_expected() -> None:
    assert validate_policy_version("2026-01", "2026-01") == "2026-01"


def test_validate_policy_version_rejects_stale() -> None:
    with pytest.raises(ValidationAuthError, match="policy"):
        validate_policy_version("2025-01", "2026-01")


def test_validate_avatar_upload_accepts_png() -> None:
    content_type, extension = validate_avatar_upload(data=_MINIMAL_PNG, max_bytes=1024 * 1024)
    assert content_type == "image/png"
    assert extension == "png"


def test_validate_avatar_upload_rejects_empty() -> None:
    with pytest.raises(ValidationAuthError, match="Seleziona"):
        validate_avatar_upload(data=b"", max_bytes=1024)


def test_validate_avatar_upload_rejects_oversized() -> None:
    with pytest.raises(ValidationAuthError, match="dimensione"):
        validate_avatar_upload(data=_MINIMAL_PNG, max_bytes=10)


def test_avatar_size_limit_label_uses_configured_mebibytes() -> None:
    assert avatar_size_limit_label(5 * 1024 * 1024) == "5 MB"
    assert avatar_size_limit_label(10) == "10 byte"


def test_detect_avatar_content_type_rejects_unknown() -> None:
    assert detect_avatar_content_type(b"not-an-image") is None


def _real_image(fmt: str, size: tuple[int, int] = (4, 4)) -> bytes:
    import io

    from PIL import Image

    output = io.BytesIO()
    Image.new("RGB", size, (200, 30, 30)).save(output, fmt)
    return output.getvalue()


def test_reencode_avatar_accepts_real_images_and_strips_trailing_data() -> None:
    """Decisione 13 (18/11): l'avatar deve essere un'immagine vera."""
    from auth.profile_validators import reencode_avatar

    for content_type, fmt in (
        ("image/jpeg", "JPEG"),
        ("image/png", "PNG"),
        ("image/webp", "WEBP"),
    ):
        payload = _real_image(fmt) + b"<script>alert(1)</script>"
        cleaned = reencode_avatar(payload, content_type)
        assert b"<script>" not in cleaned
        assert detect_avatar_content_type(cleaned) == content_type
    assert reencode_avatar(_MINIMAL_PNG, "image/png")


def test_reencode_avatar_rejects_fake_images() -> None:
    from auth.profile_validators import reencode_avatar

    fake_jpeg = b"\xff\xd8\xff\xe0" + b"<html><script>alert(1)</script></html>"
    fake_png = b"\x89PNG\r\n\x1a\n" + b"<html>not a picture</html>"
    for data, content_type in ((fake_jpeg, "image/jpeg"), (fake_png, "image/png")):
        with pytest.raises(ValidationAuthError) as exc:
            reencode_avatar(data, content_type)
        assert exc.value.code == "invalid_avatar_format"
    # Firma PNG ma contenuto JPEG: rifiutato.
    with pytest.raises(ValidationAuthError):
        reencode_avatar(_real_image("JPEG"), "image/png")


def _png_declaring(width: int, height: int, *, animated: bool = False) -> bytes:
    """PNG di pochi byte che dichiara le dimensioni date: i pixel veri non ci sono."""
    import struct
    import zlib

    def chunk(kind: bytes, payload: bytes) -> bytes:
        crc = zlib.crc32(kind + payload) & 0xFFFFFFFF
        return struct.pack(">I", len(payload)) + kind + payload + struct.pack(">I", crc)

    header = struct.pack(">IIBBBBB", width, height, 8, 6, 0, 0, 0)
    parts = [b"\x89PNG\r\n\x1a\n", chunk(b"IHDR", header)]
    if animated:
        # PNG animato, fotogramma con smaltimento «sfondo»: Pillow 12.3 riservava la tela
        # intera (~1 GB a 16.000×16.000) già dentro Image.open.
        parts.append(chunk(b"acTL", struct.pack(">II", 1, 0)))
        frame = struct.pack(">IIIIIHHBB", 0, width, height, 0, 0, 1, 1, 1, 0)
        parts.append(chunk(b"fcTL", frame))
    parts += [chunk(b"IDAT", zlib.compress(b"")), chunk(b"IEND", b"")]
    return b"".join(parts)


@pytest.mark.parametrize("animated", [False, True])
@pytest.mark.parametrize("size", [(16_000, 16_000), (5_001, 5_000)])
def test_reencode_avatar_rejects_huge_declared_png_before_pillow(
    monkeypatch: pytest.MonkeyPatch, animated: bool, size: tuple[int, int]
) -> None:
    """Rivalidazione 10/12 (N1): troppi pixel dichiarati → rifiuto prima di Image.open."""
    from PIL import Image

    from auth.profile_validators import reencode_avatar

    data = _png_declaring(*size, animated=animated)
    assert len(data) < 200

    def _must_not_open(*args: object, **kwargs: object) -> None:
        raise AssertionError("Image.open non deve nemmeno partire")

    monkeypatch.setattr(Image, "open", _must_not_open)
    with pytest.raises(ValidationAuthError) as exc:
        reencode_avatar(data, "image/png")
    assert exc.value.code == "avatar_too_large"
    assert exc.value.message == "L'immagine ha troppi pixel: usane una più piccola."


def test_reencode_avatar_rejects_huge_declared_jpeg_before_decoding(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Gli altri formati: il controllo sui pixel arriva prima di load() ed exif_transpose."""
    from PIL import ImageFile

    from auth.profile_validators import reencode_avatar

    data = bytearray(_real_image("JPEG"))
    sof = data.index(b"\xff\xc0")
    data[sof + 5 : sof + 9] = (6_000).to_bytes(2, "big") * 2  # altezza, larghezza

    def _must_not_load(*args: object, **kwargs: object) -> None:
        raise AssertionError("la decodifica non deve partire")

    monkeypatch.setattr(ImageFile.ImageFile, "load", _must_not_load)
    with pytest.raises(ValidationAuthError) as exc:
        reencode_avatar(bytes(data), "image/jpeg")
    assert exc.value.code == "avatar_too_large"
