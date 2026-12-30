// Long rollers and throws can remain visible for several seconds at 30 fps.
// Limit image samples independently of pose and plate measurements.
export const fieldBallLimit = 96
// Everywhere else a ball is followed for little more than a second.
export const ballLimit = 36
