"""Frame counts observed with the product decoder. TACDEC, doi:10.1145/3625468.3652166."""
from __future__ import annotations


def observed(n,hz):
    # In this release the only non-integer-second duration is 28.04 seconds.
    # The two files end with one extra source frame, but the 6/10 Hz product
    # decoder emits samples only up to 27.8333/27.9s for both. Do not pad.
    if hz not in (6,10) or n not in (300,350,400,450,500,550,600,650,700,701):
        raise ValueError("duration outside this benchmark")
    return (n//25)*hz


def source_ids(n,hz):
    return [(j*25)//hz for j in range(observed(n,hz))]

