"""
Autonomous Self-Healing Watchdog for Node.js / Desktop / UI pipeline.
"""

import os
import logging

logger = logging.getLogger("NodeAISupervisor")

class NodeAISupervisor:
    def __init__(self):
        self.max_retries = 3

    def wrap_operation(self, operation_name, fn):
        attempts = 0
        last_error = None
        while attempts < self.max_retries:
            attempts += 1
            try:
                logger.info(f"[NodeSupervisor] Executing {operation_name} (attempt {attempts})")
                return fn()
            except Exception as e:
                last_error = e
                logger.warning(f"[NodeSupervisor] {operation_name} failed on attempt {attempts}: {e}")
                if attempts >= self.max_retries:
                    break
        throw_msg = f"Operation {operation_name} failed permanently after {self.max_retries} attempts. Last error: {last_error}"
        logger.error(throw_msg)
        raise RuntimeError(throw_msg)

export_supervisor = NodeAISupervisor()
