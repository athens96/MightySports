"""Paths work in the development tree as well as in the standalone package."""

from pathlib import Path

HERE = Path(__file__).resolve().parent
PROJECT = HERE if (HERE / "soccer-vision" / "app.py").is_file() else HERE.parent
SOCCER = PROJECT / "soccer-vision"
BASEBALL = PROJECT / "baseball-vision" / "broadcast"
BUILD = BASEBALL.parent / "out" / "broadcast"
