"""Fewer memory pools.

glibc gives new threads their own memory pool, up to 8 for every CPU core, and rarely gives the space back. Every video
starts a new set of decoder threads, so on a Pi 5 a player that uses about 135 MB held 470 MB in 27 half-empty
pools and went past 900 MB on its first day. Two pools are plenty for what our threads allocate.
"""

import logging
import os
import sys

log = logging.getLogger("malloc_pools")
M_ARENA_MAX = -8                        # malloc.h
POOLS = 2


def limit(pools=POOLS):
    """Ask glibc for at most `pools` pools. -> True when it took it, None where there is nothing to set.
    MALLOC_ARENA_MAX or GLIBC_TUNABLES in the environment are somebody's own choice and stay in charge."""
    if not sys.platform.startswith("linux"):
        return None
    if os.environ.get("MALLOC_ARENA_MAX") or "malloc.arena_max" in os.environ.get("GLIBC_TUNABLES", ""):
        return None
    try:
        import ctypes
        return ctypes.CDLL(None).mallopt(M_ARENA_MAX, pools) == 1
    except (ImportError, OSError, AttributeError) as e:     # another C library
        log.info("memory pools not limited: %s", e)
        return None
