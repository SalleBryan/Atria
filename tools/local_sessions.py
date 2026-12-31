"""The hours of the made-up queue sessions tools/local_api.py opens for today."""


def sessions_at(hour: int) -> tuple[tuple[str, str], ...]:
    """Two sessions, one running now, neither longer than the 12 hours allowed.

    One gives way to the next at noon, or at two when noon is near, so that no
    journey is under way then. By that time nobody needs the hours after midnight.
    """
    if 11 <= hour < 13:
        return ("02:00", "14:00"), ("14:00", "23:50")
    return ("00:00", "12:00"), ("12:00", "23:50")
