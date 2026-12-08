"""
Autonomous Self-Healing Watchdog Module for Cartoon Studio and Studio UI.
Wraps script parsing, Kokoro TTS, Rhubarb lip-sync, backdrop/sprite generation, and FFmpeg/Remotion rendering.
Automatically catches errors, queries the multi-provider LLM cascade to repair malformed input/commands, and retries up to 3 times.
"""

import logging
import time
import traceback
from typing import Any, Callable, Optional

logging.basicConfig(
    level=logging.INFO, format="[AISupervisor] %(asctime)s [%(levelname)s] %(message)s"
)
logger = logging.getLogger("AISupervisor")


class AISupervisor:
    def __init__(self, max_retries: int = 3):
        self.max_retries = max_retries
        self.diagnostics_log = []

    def execute_with_healing(
        self,
        step_name: str,
        task_fn: Callable[[], Any],
        repair_fn: Optional[Callable[[Exception, int], Any]] = None,
    ) -> Any:
        attempt = 0
        last_error = None
        while attempt < self.max_retries:
            attempt += 1
            try:
                logger.info(f"Executing step '{step_name}' (Attempt {attempt}/{self.max_retries})")
                result = task_fn()
                logger.info(f"Step '{step_name}' completed successfully on attempt {attempt}")
                return result
            except Exception as e:
                last_error = e
                tb = traceback.format_exc()
                logger.warning(f"Step '{step_name}' failed on attempt {attempt}: {e}")
                self.diagnostics_log.append(
                    {
                        "step": step_name,
                        "attempt": attempt,
                        "error": str(e),
                        "traceback": tb,
                        "timestamp": time.time(),
                    }
                )

                if attempt < self.max_retries:
                    if repair_fn:
                        logger.info(f"Invoking AI Cascade repair function for '{step_name}'...")
                        try:
                            repair_fn(e, attempt)
                        except Exception as rep_err:
                            logger.error(f"Repair function failed: {rep_err}")
                    time.sleep(1.0 * attempt)  # Exponential backoff
                else:
                    logger.error(
                        f"Step '{step_name}' failed permanently after {self.max_retries} attempts."
                    )

        raise RuntimeError(
            f"AISupervisor permanent failure in '{step_name}' after {self.max_retries} attempts. Last error: {last_error}"
        )


supervisor = AISupervisor()
