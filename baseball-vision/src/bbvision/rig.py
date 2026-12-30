"""Default synthetic camera rigs. Positions in the field frame (meters)."""

from .camera import Camera

FLIGHT_MID = (0.0, 8.5, 1.3)  # middle of the pitch path


def default_rig(width=1920, height=1080):
    """Four well-separated views that each see the whole pitch from release to the mitt."""
    return [
        # Broadcast-style: behind and above the pitcher, long lens on the plate.
        Camera.look_at('cf_high', (0.9, 42.0, 6.5), (0.0, 4.0, 1.0), width, height, hfov_deg=16),
        # Side views from the dugouts.
        Camera.look_at('side_1b', (17.0, 8.5, 2.2), FLIGHT_MID, width, height, hfov_deg=62),
        Camera.look_at('side_3b', (-17.0, 8.5, 2.2), FLIGHT_MID, width, height, hfov_deg=62),
        # Behind the catcher, high (backstop camera).
        Camera.look_at('home_high', (0.0, -11.0, 5.5), (0.0, 7.0, 0.9), width, height, hfov_deg=42),
    ]
