"""All-time scoreboard, shared by every room and kept on disk across deploys.

A player is identified by their name *plus* an account id: the signed-in
account if the proxy in front of the app tells us (see `account_from_headers`),
otherwise a random id the browser keeps in localStorage. Bots are never
recorded, and neither are rounds played alone.
"""

from __future__ import annotations

import hashlib
import json
import logging
import os
import time
from pathlib import Path

log = logging.getLogger("papercut.scoreboard")

# Headers an auth proxy might set for the signed-in (Google) user, in order of preference.
ACCOUNT_HEADERS = ("X-Forwarded-Email", "X-Auth-Request-Email", "X-Email",
                   "X-Forwarded-User", "X-Auth-Request-User", "Remote-User")


def account_from_headers(headers) -> str | None:
    for name in ACCOUNT_HEADERS:
        value = (headers.get(name) or "").strip().lower()
        if value:
            return "acct:" + value
    return None


def player_key(account: str, name: str) -> str:
    """Stable, non-reversible key for (account, name): the account id itself is never stored."""
    raw = f"{account}\n{name.strip().lower()}"
    return hashlib.sha256(raw.encode()).hexdigest()[:16]


def clean_uid(uid: object) -> str | None:
    text = "".join(ch for ch in str(uid or "") if ch.isalnum())[:40]
    return "uid:" + text if len(text) >= 8 else None


class Scoreboard:
    def __init__(self, path: Path):
        self.path = Path(path)
        self.players: dict[str, dict] = {}
        self.rounds = 0
        try:
            data = json.loads(self.path.read_text())
            self.players = dict(data.get("players", {}))
            self.rounds = int(data.get("rounds", 0))
        except FileNotFoundError:
            pass
        except (OSError, ValueError, TypeError, AttributeError):
            log.exception("could not read %s; starting a fresh scoreboard", self.path)
            # keep the unreadable file around rather than overwriting it
            try:
                self.path.rename(self.path.with_suffix(f".broken-{int(time.time())}"))
            except OSError:
                pass

    def record(self, mode: str, results: list[dict]) -> None:
        """Add one finished round.

        `results` has one entry per human: {key, name, score, place, party}
        where place is 0-based (None if they didn't score) and party is the
        party points they earned this round.
        """
        if not results:
            return
        self.rounds += 1
        now = int(time.time())
        for r in results:
            e = self._entry(r["key"], r["name"], now)
            e["rounds"] += 1
            e["stars"] += r["party"]
            e["last"] = now
            place = r.get("place")
            if place == 0:
                e["wins"] += 1
                e["modes"][mode] = e["modes"].get(mode, 0) + 1
            if place is not None and place < 3:
                e["podiums"] += 1
            e["best"][mode] = max(e["best"].get(mode, 0), r["score"])
            played = e.setdefault("played", {})
            played[mode] = played.get(mode, 0) + 1
        self.save()

    def _entry(self, key: str, name: str, now: int) -> dict:
        e = self.players.setdefault(key, {
            "name": name, "stars": 0, "wins": 0, "podiums": 0, "rounds": 0,
            "modes": {}, "best": {}, "first": now})
        e["name"] = name
        return e

    def record_tour(self, results: list[dict]) -> None:
        """A finished tournament: {key, name, points, champion} per human.

        Everyone gets a tournament played, champions (ties share) a cup.
        """
        if not results:
            return
        now = int(time.time())
        for r in results:
            e = self._entry(r["key"], r["name"], now)
            e["tours"] = e.get("tours", 0) + 1
            if r.get("champion"):
                e["cups"] = e.get("cups", 0) + 1
            e["last"] = now
        self.save()

    def save(self) -> None:
        try:
            self.path.parent.mkdir(parents=True, exist_ok=True)
            tmp = self.path.with_suffix(".tmp")
            tmp.write_text(json.dumps({"rounds": self.rounds, "players": self.players}))
            os.replace(tmp, self.path)
        except OSError:
            log.exception("could not save the scoreboard to %s", self.path)

    def top(self, limit: int = 50, mode: str | None = None) -> dict:
        if mode:
            return self._top_mode(limit, mode)
        ranked = sorted(self.players.items(),
                        key=lambda kv: (-kv[1]["stars"], -kv[1]["wins"], kv[1]["rounds"],
                                        kv[1]["name"].lower()))
        names = self._name_counts()
        rows = []
        for key, e in ranked[:limit]:
            fav = max(e["modes"].items(), key=lambda kv: kv[1])[0] if e["modes"] else None
            rows.append({"key": key, "name": e["name"], "stars": e["stars"], "wins": e["wins"],
                         "podiums": e["podiums"], "rounds": e["rounds"], "fav": fav,
                         "cups": e.get("cups", 0), "tours": e.get("tours", 0),
                         # two different people with the same name get a short tag
                         "tag": key[:4] if names[e["name"].lower()] > 1 else None})
        return {"rounds": self.rounds, "players": len(self.players), "top": rows}

    def _name_counts(self) -> dict[str, int]:
        names: dict[str, int] = {}
        for e in self.players.values():
            names[e["name"].lower()] = names.get(e["name"].lower(), 0) + 1
        return names

    def _top_mode(self, limit: int, mode: str) -> dict:
        """One game's board: wins in that game, then best score. Only players who played it.

        Entries written before per-game round counts existed have `best` but no `played`;
        they show up with played = None.
        """
        ranked = sorted(((k, e) for k, e in self.players.items() if mode in e["best"]),
                        key=lambda kv: (-kv[1]["modes"].get(mode, 0), -kv[1]["best"][mode],
                                        kv[1]["name"].lower()))
        names = self._name_counts()
        rows = [{"key": key, "name": e["name"], "wins": e["modes"].get(mode, 0),
                 "best": e["best"][mode], "played": e.get("played", {}).get(mode),
                 "tag": key[:4] if names[e["name"].lower()] > 1 else None}
                for key, e in ranked[:limit]]
        return {"mode": mode, "rounds": self.rounds, "players": len(ranked), "top": rows}
