"""Default and controlled spatial checks use the same on-screen evaluator."""
from desk_batch import CAPTURE,execute,group

TARGET=CAPTURE/"plans"
CROSS=CAPTURE/"controlled-plans"

if __name__=="__main__":
    execute(TARGET,"plan_check.mjs",skill_only=True)
    execute(CROSS,"plan_check.mjs",skill_only=True,cross=True)

