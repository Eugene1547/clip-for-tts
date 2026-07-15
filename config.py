"""Shared local configuration for the review tool."""

import os
import sys

APP_NAME = "TTS New Market Tool"
BASE_DIR = os.path.dirname(os.path.abspath(__file__))


def default_data_dir():
    """Return a user-local storage directory outside the source checkout."""
    if sys.platform == "darwin":
        return os.path.expanduser(os.path.join("~/Library/Application Support", APP_NAME))
    if os.name == "nt":
        base = os.environ.get("LOCALAPPDATA") or os.path.expanduser("~")
        return os.path.join(base, APP_NAME)
    return os.path.expanduser(os.path.join("~/.local/share", APP_NAME))


DATA_DIR = os.path.abspath(os.path.expanduser(
    os.environ.get("TTS_TOOL_DATA_DIR", default_data_dir())
))
DB_PATH = os.path.join(DATA_DIR, "tasks.db")
EXPORT_DIR = os.path.abspath(os.path.expanduser(
    os.environ.get(
        "TTS_TOOL_EXPORT_DIR",
        os.path.join("~/Downloads", "TTS New Market Exports"),
    )
))
