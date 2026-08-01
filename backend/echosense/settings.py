"""Django settings for EchoSense AI.

SQLite by default so the platform runs with zero infrastructure; point
``ECHOSENSE_DATABASE_URL`` at PostgreSQL for deployment without a code change.
"""

from __future__ import annotations

import os
from pathlib import Path
from datetime import timedelta

BASE_DIR = Path(__file__).resolve().parent.parent

SECRET_KEY = os.environ.get("ECHOSENSE_SECRET_KEY", "dev-only-change-me-in-production")
DEBUG = os.environ.get("ECHOSENSE_DEBUG", "1") == "1"
ALLOWED_HOSTS = os.environ.get("ECHOSENSE_ALLOWED_HOSTS", "*").split(",")

INSTALLED_APPS = [
    "django.contrib.contenttypes",
    "django.contrib.auth",
    "django.contrib.staticfiles",
    "rest_framework",
    "corsheaders",
    "api",
]

MIDDLEWARE = [
    "corsheaders.middleware.CorsMiddleware",
    "django.middleware.common.CommonMiddleware",
    "api.middleware.TimingMiddleware",
]

ROOT_URLCONF = "echosense.urls"
WSGI_APPLICATION = "echosense.wsgi.application"
ASGI_APPLICATION = "echosense.asgi.application"

TEMPLATES = [
    {
        "BACKEND": "django.template.backends.django.DjangoTemplates",
        "DIRS": [BASE_DIR / "templates"],
        "APP_DIRS": True,
        "OPTIONS": {"context_processors": ["django.template.context_processors.request"]},
    }
]

# --------------------------------------------------------------------------- #
# Database
# --------------------------------------------------------------------------- #
DATABASE_URL = os.environ.get("ECHOSENSE_DATABASE_URL", "")

if DATABASE_URL.startswith("postgres"):
    # postgresql://user:pass@host:port/name
    from urllib.parse import urlparse

    parsed = urlparse(DATABASE_URL)
    DATABASES = {
        "default": {
            "ENGINE": "django.db.backends.postgresql",
            "NAME": (parsed.path or "/echosense").lstrip("/"),
            "USER": parsed.username or "",
            "PASSWORD": parsed.password or "",
            "HOST": parsed.hostname or "localhost",
            "PORT": str(parsed.port or 5432),
            "CONN_MAX_AGE": 60,
        }
    }
else:
    # `sqlite:///<path>` selects an alternative file. The verification harness
    # uses it to run smoke tests against a disposable database so exercising the
    # API never writes audit rows into the demo data.
    if DATABASE_URL.startswith("sqlite"):
        raw = DATABASE_URL.split("://", 1)[-1].lstrip("/") or "echosense.sqlite3"
        sqlite_path = Path(raw) if Path(raw).is_absolute() else BASE_DIR / raw
    else:
        sqlite_path = BASE_DIR / "echosense.sqlite3"

    DATABASES = {
        "default": {
            "ENGINE": "django.db.backends.sqlite3",
            "NAME": sqlite_path,
            "OPTIONS": {
                # WAL keeps concurrent reads from blocking the writer, so the demo
                # database behaves like the production Postgres under load.
                "init_command": "PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;",
                "transaction_mode": "IMMEDIATE",
            },
        }
    }

DEFAULT_AUTO_FIELD = "django.db.models.BigAutoField"
AUTH_USER_MODEL = "api.User"

AUTH_PASSWORD_VALIDATORS = [
    {"NAME": "django.contrib.auth.password_validation.MinimumLengthValidator", "OPTIONS": {"min_length": 8}},
    {"NAME": "django.contrib.auth.password_validation.CommonPasswordValidator"},
]

LANGUAGE_CODE = "en-gb"
TIME_ZONE = "UTC"
USE_I18N = True
USE_TZ = True

STATIC_URL = "static/"
STATIC_ROOT = BASE_DIR / "staticfiles"

# --------------------------------------------------------------------------- #
# REST framework
# --------------------------------------------------------------------------- #
REST_FRAMEWORK = {
    "DEFAULT_AUTHENTICATION_CLASSES": (
        "rest_framework_simplejwt.authentication.JWTAuthentication",
    ),
    "DEFAULT_PERMISSION_CLASSES": ("rest_framework.permissions.IsAuthenticated",),
    "DEFAULT_RENDERER_CLASSES": (
        "rest_framework.renderers.JSONRenderer",
        "rest_framework.renderers.BrowsableAPIRenderer",
    ),
    "UNAUTHENTICATED_USER": None,
    "EXCEPTION_HANDLER": "api.exceptions.handler",
}

SIMPLE_JWT = {
    "ACCESS_TOKEN_LIFETIME": timedelta(hours=12),
    "REFRESH_TOKEN_LIFETIME": timedelta(days=7),
    "AUTH_HEADER_TYPES": ("Bearer",),
    "USER_ID_FIELD": "id",
    "USER_ID_CLAIM": "user_id",
}

# --------------------------------------------------------------------------- #
# CORS — the SPA is served separately in development
# --------------------------------------------------------------------------- #
CORS_ALLOWED_ORIGIN_REGEXES = [r"^http://(localhost|127\.0\.0\.1):\d+$"]
CORS_ALLOW_CREDENTIALS = True
# Content-Disposition must be exposed explicitly: it is not a CORS-safelisted
# response header, so without this the SPA's fetch-based downloader cannot read
# the server's filename and every export would fall back to a generic name.
CORS_EXPOSE_HEADERS = [
    "X-Process-Time",
    "X-Consented-Patients",
    "X-Rows",
    "Content-Disposition",
]

# --------------------------------------------------------------------------- #
# Domain settings (read via echosense.appconfig by the framework-free packages)
# --------------------------------------------------------------------------- #
ARTIFACTS_DIR = BASE_DIR / "artifacts"
MODEL_VERSION = "esai-predict-2.0.0"
ANTHROPIC_API_KEY = os.environ.get("ECHOSENSE_ANTHROPIC_API_KEY") or None
ANTHROPIC_MODEL = os.environ.get("ECHOSENSE_ANTHROPIC_MODEL", "claude-sonnet-5")

APP_NAME = "EchoSense AI"
API_VERSION = "2.0.0"

# --------------------------------------------------------------------------- #
# Teleconsultation
# --------------------------------------------------------------------------- #
# **One standing room for every consultation.**
#
# Requiring a clinician to create and paste a Meet link per appointment was the
# single most common reason a patient arrived at their consultation and found a
# disabled button: the appointment was confirmed, the clinician had not got to
# the link yet, and nothing in the booking flow forced them to. A standing room
# removes that failure mode entirely — the link exists before the appointment
# does.
#
# The trade-off is real and worth stating: one room means two consultations
# running at the same minute would share it. That is prevented upstream by the
# scheduler, which already refuses to double-book a clinician slot
# (`uniq_clinician_slot_active`), so the only way to collide is two *different*
# clinicians at the same minute. If this service grows past one clinical team,
# this becomes a per-clinician standing room rather than a global one — the
# resolution already goes through `_meeting_link_for`, so that is a one-function
# change.
#
# Overridable by environment so a deployment can point at its own room without
# a code change.
CONSULTATION_MEET_LINK = os.environ.get(
    "ECHOSENSE_MEET_LINK", "https://meet.google.com/kdz-zwyj-vqp"
)

# How long before the start the join button and the notice appear.
CONSULTATION_JOIN_OPENS_MINUTES = int(os.environ.get("ECHOSENSE_JOIN_OPENS_MINUTES", "10"))

LOGGING = {
    "version": 1,
    "disable_existing_loggers": False,
    "handlers": {"console": {"class": "logging.StreamHandler"}},
    "root": {"handlers": ["console"], "level": "INFO"},
    "loggers": {"django.request": {"handlers": ["console"], "level": "ERROR", "propagate": False}},
}
