"""Field coordinate system and regulation dimensions.

Field frame (PITCHf/x / Statcast convention, see docs/vision/00 section 2):
  origin = catcher-side point of home plate, +x = first-base side (catcher's right),
  +y = toward the pitcher, +z = up. Units: meters, seconds.
"""

FT = 0.3048
INCH = 0.0254

# Distance from the plate point to the front edge of the pitching rubber (60 ft 6 in).
RUBBER_Y = 60.5 * FT
RUBBER_Z = 10 * INCH  # rubber height above home plate level
MOUND_RADIUS = 9 * FT

# Home plate: 17 in wide, front edge 17 in from the point.
PLATE_WIDTH = 17 * INCH
PLATE_FRONT_Y = 17 * INCH

# Baseball (MLB rule 3.01): 5-5.25 oz, 9-9.25 in circumference.
BALL_MASS = 0.145
BALL_RADIUS = 9.125 * INCH / (2 * 3.141592653589793)

# Default strike-zone height for evaluation (generic adult batter).
ZONE_BOTTOM = 0.50
ZONE_TOP = 1.05

GRAVITY = 9.80665
AIR_DENSITY = 1.204  # kg/m^3 at 20 C, sea level

# Where the ball is considered caught: catcher's mitt plane behind the plate point.
CATCH_Y = -0.45
