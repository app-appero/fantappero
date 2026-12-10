"""Validation rules for profile preferences and avatar uploads (EP02-02)."""

from __future__ import annotations

import io
import re
from zoneinfo import ZoneInfo, available_timezones

from auth.exceptions import ValidationAuthError

_DISPLAY_NAME_MAX_LENGTH = 80
_LANGUAGE_PATTERN = re.compile(r"^[a-z]{2}(-[A-Z]{2})?$")
_SUPPORTED_LANGUAGES = frozenset({"it"})

_JPEG_MAGIC = b"\xff\xd8\xff"
_PNG_MAGIC = b"\x89PNG\r\n\x1a\n"
_WEBP_RIFF = b"RIFF"
_WEBP_MARKER = b"WEBP"


def validate_quiet_hour(hour: int) -> int:
    if hour < 0 or hour > 23:
        raise ValidationAuthError(
            "L'ora di inizio/fine silenzio deve essere tra 0 e 23.",
            code="invalid_quiet_hour",
        )
    return hour


def validate_quiet_hours_pair(start: int | None, end: int | None) -> None:
    """Le ore di silenzio hanno senso solo con inizio e fine insieme."""
    if (start is None) != (end is None):
        raise ValidationAuthError(
            "Imposta sia l'ora di inizio sia quella di fine del silenzio, oppure nessuna.",
            code="incomplete_quiet_hours",
        )


def validate_profile_display_name(display_name: str) -> str:
    cleaned = display_name.strip()
    if not cleaned:
        raise ValidationAuthError("Inserisci un nome visualizzato.", code="invalid_display_name")
    if len(cleaned) > _DISPLAY_NAME_MAX_LENGTH:
        raise ValidationAuthError(
            "Il nome visualizzato è troppo lungo.",
            code="invalid_display_name",
        )
    from auth.validators import ensure_visible_display_name

    return ensure_visible_display_name(cleaned)


# Solo alfabeto latino, accentate comprese (Latin-1 senza × e ÷): con `\w` e re.UNICODE
# passavano anche cirillico e greco, e «qa07nick» scritto con la «a» cirillica (U+0430)
# si spacciava per il «qa07nick» di un altro (QA 19/11). NFKC non trasforma il cirillico.
_NICKNAME_PATTERN = re.compile(r"^[0-9A-Za-zÀ-ÖØ-öø-ÿ_ .\-]{2,30}$")


def validate_profile_nickname(nickname: str) -> str | None:
    """Stringa vuota = nessun nickname (si torna al nome visualizzato)."""
    import unicodedata

    # NFKC: le lettere "a larghezza piena" (ＡＤＭＩＮ) diventano quelle normali, niente sosia;
    # gli accenti scritti come carattere combinante si ricompongono (o + U+0300 diventa ò).
    cleaned = " ".join(unicodedata.normalize("NFKC", nickname).split())
    if not cleaned:
        return None
    if not _NICKNAME_PATTERN.match(cleaned) or not any(char.isalnum() for char in cleaned):
        raise ValidationAuthError(
            "Il nickname deve avere 2-30 caratteri: lettere latine (anche accentate), "
            "numeri, spazi, punto, trattino o underscore.",
            code="invalid_nickname",
        )
    return cleaned


def validate_language(language: str) -> str:
    normalized = language.strip()
    if not _LANGUAGE_PATTERN.match(normalized):
        raise ValidationAuthError("Seleziona una lingua valida.", code="invalid_language")
    if normalized not in _SUPPORTED_LANGUAGES:
        raise ValidationAuthError(
            "La lingua selezionata non è ancora disponibile.",
            code="unsupported_language",
        )
    return normalized


def validate_timezone(timezone: str) -> str:
    candidate = timezone.strip()
    if candidate not in available_timezones():
        raise ValidationAuthError("Seleziona un fuso orario valido.", code="invalid_timezone")
    try:
        ZoneInfo(candidate)
    except Exception as exc:
        raise ValidationAuthError(
            "Seleziona un fuso orario valido.",
            code="invalid_timezone",
        ) from exc
    return candidate


def validate_policy_version(policy_version: str, expected_version: str) -> str:
    normalized = policy_version.strip()
    if normalized != expected_version:
        raise ValidationAuthError(
            "La versione della policy non è aggiornata. Ricarica la pagina e riprova.",
            code="invalid_policy_version",
        )
    return normalized


def detect_avatar_content_type(data: bytes) -> str | None:
    if len(data) >= 3 and data[:3] == _JPEG_MAGIC:
        return "image/jpeg"
    if len(data) >= 8 and data[:8] == _PNG_MAGIC:
        return "image/png"
    if len(data) >= 12 and data[:4] == _WEBP_RIFF and data[8:12] == _WEBP_MARKER:
        return "image/webp"
    return None


def avatar_size_limit_label(max_bytes: int) -> str:
    mebibyte = 1024 * 1024
    if max_bytes > 0 and max_bytes % mebibyte == 0:
        return f"{max_bytes // mebibyte} MB"
    if max_bytes >= mebibyte:
        return f"{max_bytes / mebibyte:.1f} MB"
    return f"{max_bytes} byte"


def validate_avatar_upload(*, data: bytes, max_bytes: int) -> tuple[str, str]:
    if not data:
        raise ValidationAuthError("Seleziona un'immagine da caricare.", code="invalid_avatar")
    if len(data) > max_bytes:
        raise ValidationAuthError(
            "L'immagine supera la dimensione massima consentita "
            f"({avatar_size_limit_label(max_bytes)}).",
            code="avatar_too_large",
        )
    content_type = detect_avatar_content_type(data)
    if content_type is None:
        raise ValidationAuthError(
            "Formato non supportato. Usa JPEG, PNG o WebP.",
            code="invalid_avatar_format",
        )
    extension = {
        "image/jpeg": "jpg",
        "image/png": "png",
        "image/webp": "webp",
    }[content_type]
    return content_type, extension


# Oltre questa dimensione l'avatar non serve e la decodifica costa troppo.
_AVATAR_MAX_PIXELS = 25_000_000
_AVATAR_PIL_FORMAT = {"image/jpeg": "JPEG", "image/png": "PNG", "image/webp": "WEBP"}


def _declared_png_pixels(data: bytes) -> int | None:
    """Pixel dichiarati nell'intestazione PNG (IHDR, sempre il primo blocco), senza Pillow.

    Rivalidazione 10/12 (N1): con un PNG animato di pochi byte che dichiara dimensioni enormi,
    Pillow 12.3 riservava ~1 GB già dentro ``Image.open``, prima del nostro controllo sui pixel.
    """
    if len(data) < 24 or data[12:16] != b"IHDR":
        return None
    return int.from_bytes(data[16:20], "big") * int.from_bytes(data[20:24], "big")


def reencode_avatar(data: bytes, content_type: str) -> bytes:
    """Decodifica l'immagine per intero e la risalva (decisione 13, 18/11).

    I primi byte da soli non bastano: un file che inizia come JPEG ma contiene
    altro (per esempio HTML) passava. Risalvarla toglie anche dati in coda,
    metadati e fotogrammi successivi al primo.
    """
    from PIL import Image, ImageOps, UnidentifiedImageError

    invalid = ValidationAuthError(
        "Il file non è un'immagine valida. Usa JPEG, PNG o WebP.",
        code="invalid_avatar_format",
    )
    too_many_pixels = ValidationAuthError(
        "L'immagine ha troppi pixel: usane una più piccola.",
        code="avatar_too_large",
    )
    expected = _AVATAR_PIL_FORMAT[content_type]
    if expected == "PNG" and (_declared_png_pixels(data) or 0) > _AVATAR_MAX_PIXELS:
        raise too_many_pixels
    try:
        with Image.open(io.BytesIO(data)) as image:
            if image.format != expected:
                raise invalid
            # Prima di qualsiasi decodifica (load, exif_transpose): Image.open legge solo
            # l'intestazione.
            if image.width * image.height > _AVATAR_MAX_PIXELS:
                raise too_many_pixels
            image.load()
            picture = ImageOps.exif_transpose(image)
            output = io.BytesIO()
            if expected == "JPEG":
                if picture.mode not in ("RGB", "L"):
                    picture = picture.convert("RGB")
                picture.save(output, "JPEG", quality=90)
            elif expected == "PNG":
                picture.save(output, "PNG")
            else:
                if picture.mode not in ("RGB", "RGBA"):
                    picture = picture.convert("RGBA")
                picture.save(output, "WEBP", quality=90)
    except ValidationAuthError:
        raise
    except (UnidentifiedImageError, Image.DecompressionBombError, OSError, SyntaxError, ValueError):
        raise invalid from None
    return output.getvalue()
