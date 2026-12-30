"""Collect all live pass options before consulting any events."""
from desk_batch import CAPTURE,execute

TARGET=CAPTURE/"options"

if __name__=="__main__":
    execute(TARGET,"options.mjs")

