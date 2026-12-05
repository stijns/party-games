"""Room and round logic for Papercut Party.

The server is authoritative for things players could fight over: who is in a
room, where coins are, who picked them up, scores and the round timer.
Movement is simulated on each client and relayed, which keeps the game
responsive on a home connection. Bots are the exception: they live on the
server (see bots.py) and are moved by `Room.update()`.

A room plays one of several party games (`MODES`); the host picks which.
"""

from __future__ import annotations

import math
import random
import string
import time
from dataclasses import dataclass, field
from typing import Callable

import maze
import quiz
import trails
from bots import BOT_NAMES, JUMP_V, PH, PW, RUN, Bot

WIDTH, HEIGHT = 960, 540
ROUND_SECONDS = 90
MAX_PLAYERS = 8
MAX_COINS = 6
FRENZY_COINS = 10     # Button Snatch: the board fills up in the last seconds
FRENZY_SECONDS = 15
GOLD_CHANCE = 0.15    # chance a new button is a golden one (worth GOLD_VALUE)
GOLD_VALUE = 3
KNOCKBACK = 520       # sideways shove when someone lands on your head
KNOCK_UP = 420
PICKUP_RADIUS = 48  # generous: positions are up to ~100 ms stale
STOMP_RADIUS = 70
BONK_COOLDOWN = 1.5
STUN_SECONDS = 0.9

# Hot Potato
PASS_RADIUS = 46
PASS_COOLDOWN = 0.75
FUSE_RANGE = (12.0, 22.0)
SIZZLE_SECONDS = 3.0  # the bomb starts sizzling this long before it pops
# Crown Hill
HILL_SECONDS = 12.0
HILL_WARNING = 3.0    # the next crowned platform is shown this long before the move
KING_RATE = 2.0       # alone on the hill: points per second (shared hill: 1)
# Pencil Rain
LIVES = 3
HIT_GRACE = 1.5
SURVIVOR_BONUS = 3
WAVE_FIRST = 20.0     # first pencil wave (a wall of pencils with one gap)
WAVE_EVERY = 15.0
WAVE_GAP = 150
WAVE_SPEED = 250
# Perfect Match (think Fall Guys' Perfect Match): memorise the tile colours, then a
# colour is called and every other tile drops away. Fall and you're out.
COLOR_COUNT = 4
COLOR_FIRST = 2.0     # first reveal this long after the start
COLOR_REST = 1.2      # pause between the tiles coming back and the next reveal
DROP_SECONDS = 2.2    # how long the wrong tiles stay away
# Block Party: headbutt ? blocks from below for a random prize
BLOCK_SPOTS = [(350, 380), (610, 380), (900, 380), (210, 270), (750, 270),
               (140, 100), (820, 100), (480, 190), (480, 30), (60, 380)]
BLOCKS_ON = 3
BLOCK_RESPAWN = 1.2
LUCKY_CHANCE = 0.12   # a golden block only holds big prizes
BLOCK_PRIZES = ((1, 35), (2, 25), (3, 15), (5, 7), (-2, 18))   # (points, weight); -2 is a dud bomb
LUCKY_PRIZES = ((5, 60), (8, 40))
BUMP_COOLDOWN = 0.35
# Star Chase: grab the star and hold it; stomp whoever has it to steal it
STAR_SLOW = 0.9       # the holder runs a bit slower so people can catch up
STAR_GRACE = 1.2      # a fresh holder can't be robbed straight away
STAR_RUSH = 20.0      # the last seconds score double
# Jump Rope: a rope sweeps across one level of the stage; jump it or lose a life
ROPE_LIVES = 2
ROPE_FIRST = 2.5
# Bumper Brawl: shoves are much harder; knock people off the ring
BUMPER_POWER = 1.7    # knockback multiplier
SHOVE_RADIUS = 40     # side bump: bodies this close sideways (and level) shove each other
SHOVE_SPEED = 560
SHOVE_COOLDOWN = 0.6
KO_POINTS = 2
KO_CREDIT = 4.0       # a fall counts as your knockout if you shoved them this recently
SUDDEN_DEATH = 20.0   # the last seconds: fall and you're out
FALL_Y = HEIGHT + 60  # below this you've fallen in the pit
# Hex-A-Gone (think Fall Guys): three floors of small tiles. A tile you touch falls
# TILE_FUSE seconds later and never comes back. Last one up wins.
CRUMBLE_START = 2.0   # nothing falls before this (time to look around)
TILE_FUSE = 1.3
# Pencil Rain: shelters stop pencils, but each one only takes so many hits
SHELTER_HP = 4
SHELTER_BACK = 7.0
# Micro Mayhem (think WarioWare): a quick instruction, a few seconds to do it
MICRO_LIVES = 3
MICRO_INTRO = 1.0     # the instruction shows this long before the clock runs
MICRO_REST = 1.2      # pause after the verdict
MICRO_FIRST = 1.5
MICRO_HIGH = 305      # GET HIGH: feet at or above this (the top platforms)
# kind -> min players. The wording lives in the client (main.js MICRO_TEXT).
MICROS = {"jump": {}, "freeze": {}, "high": {}, "floor": {}, "lava": {}, "left": {},
          "right": {}, "stomp": {"min": 2}, "touch": {}, "hug": {"min": 2},
          "apart": {"min": 2}, "move": {}, "dodge": {}}
# Snowball Fight (think Pummel Party): throw snowballs, +1 per hit
THROW_COOLDOWN = 0.6
BALL_SPEED = 640
BALL_LIFT = 180       # thrown slightly upwards
BALL_GRAVITY = 700
BALL_RADIUS = 10
BALL_HIT = 30         # how close a ball must pass a body's centre line to hit
BALL_KNOCK = 380
FROZEN_SECONDS = 0.7
# Paint Party: paint the floor tiles you walk on; most tiles at the end wins
CELL = 40             # width of a paintable cell
SPLASH = 2            # a stomp splashes this many cells either side of where you land
# Obstacle Dash (think Fall Guys races): a course several screens wide. First across
# the line scores most; after the first finish there's RACE_HURRY seconds left.
FINISH_POINTS = (12, 10, 8, 7, 6, 5, 5, 5)
RACE_HURRY = 25.0
HAZARD_STUN = 0.5     # a hammer or boulder stuns you this long
HAMMER_R = 30         # radius of a hammer head / its hitbox
# Lava Tower: climb while the lava rises; +1 per metre (50 px) climbed, bonus at the top
METRE = 50
SUMMIT_BONUS = (15, 10, 7, 5, 4, 3, 3, 3)
LAVA_KO = 3           # stomp someone and they fall in the lava within KO_CREDIT: +3
CRUMBLY_FUSE = 0.8
CRUMBLY_BACK = 3.5
# Party standings: points for 1st/2nd/3rd place in each round, kept across rounds.
PARTY_POINTS = (3, 2, 1)

MODES = {
    "buttons": {"name": "Button Snatch", "icon": "\U0001f518", "seconds": ROUND_SECONDS,
                "blurb": "Grab the most sewing buttons on the Rooftop Loop, where the screen wraps "
                         "around and conveyor belts carry you along. Golden ones are worth 3; "
                         "stomp heads to steal. The last 15 seconds are a frenzy."},
    "potato": {"name": "Hot Potato", "icon": "\U0001f4a3", "seconds": 150,
               "blurb": "Touch someone to pass the bomb, in a Bouncy Castle full of springs. "
                        "It sizzles just before it pops; holding it then? You're out."},
    "crown": {"name": "Crown Hill", "icon": "\U0001f451", "seconds": 75,
              "blurb": "King of the hill on Ice Peak: everything is slippery. Stand on the crowned "
                       "platform to score (double if you're alone) and shove rivals off it."},
    "rain": {"name": "Pencil Rain", "icon": "\u270f\ufe0f", "seconds": 90,
             "blurb": "Hide under the shelters, but each one only takes 4 hits. Waves smash "
                      "straight through: run for the gap. Three hits and you're out."},
    "color": {"name": "Perfect Match", "icon": "\U0001f3a8", "seconds": 120,
              "blurb": "Memorise the tile colours before they go blank. Then a colour is called "
                       "and every other tile drops into the void. Fall and you're out."},
    "blocks": {"name": "Block Party", "icon": "\u2753", "seconds": 75,
               "blurb": "Headbutt ? blocks in the Conveyor Factory for 1-5 points (golden ones "
                        "hold more); the floor belts push everyone to the middle. Watch for duds."},
    "star": {"name": "Star Chase", "icon": "\u2b50", "seconds": 75,
             "blurb": "Low gravity on the Moon Base: grab the star and hold on, it scores every "
                      "second (double in the last 20). Stomp whoever has it to steal it."},
    "rope": {"name": "Jump Rope", "icon": "\U0001faa2", "seconds": 90,
             "blurb": "A rope sweeps across the floor, then the ledges, faster and faster. "
                      "Jump it! Two hits and you're out."},
    "bumper": {"name": "Bumper Brawl", "icon": "\U0001f94a", "seconds": 90,
               "blurb": "Sumo on a floating ring: every bump is a big shove. Push rivals off "
                        "the edge for 2 points. Last 20 seconds: Sudden Death."},
    "crumble": {"name": "Hex-A-Gone", "icon": "\U0001f9f1", "seconds": 90,
                "blurb": "Four floors of tiles; every tile you touch falls a moment later. Keep "
                         "hopping and drop down a floor when you must. Last one up wins."},
    "micro": {"name": "Micro Mayhem", "icon": "\u26a1", "seconds": 120,
              "blurb": "Lightning-quick micro games: JUMP! FREEZE! GET HIGH! STOMP SOMEONE! "
                       "Do it before the fuse runs out. Fail and lose a heart; they speed up."},
    "snowball": {"name": "Snowball Fight", "icon": "\u2744\ufe0f", "seconds": 75,
                 "blurb": "Press F (or the \u2744 button) to throw. +1 for every hit; a hit "
                          "freezes and shoves. Platforms are cover: duck behind them."},
    "paint": {"name": "Paint Party", "icon": "\U0001f58c\ufe0f", "seconds": 60,
              "blurb": "Every tile you walk on turns your colour; stomp someone for a paint "
                       "splash. Whoever owns the most tiles at the end wins."},
    "race": {"name": "Obstacle Dash", "icon": "\U0001f3c1", "seconds": 120,
             "blurb": "A race over five screens: swinging hammers, a tile bridge where half the "
                      "tiles are fake, a backwards conveyor, rolling boulders. First across the "
                      "line wins; after that, 25 seconds for everyone else."},
    "tower": {"name": "Lava Tower", "icon": "\U0001f30b", "seconds": 100,
              "blurb": "Climb! The lava rises faster and faster. Cracked ledges crumble, springs "
                       "skip floors, stomps knock rivals down. A point per metre, a big bonus "
                       "for reaching the top first."},
    # Not platformers: seen from above ("top") or a quiz show ("show"). Their rules live
    # in their own modules (GAMES below); the client draws them in public/arcade.js.
    "boom": {"name": "Boom Maze", "icon": "\U0001f4a5", "seconds": 120, "view": "top",
             "blurb": "Top-down bomb maze: arrows to walk, Space to drop a bomb. Blast crates for "
                      "power-ups (\U0001f525 bigger blasts, \U0001f4a3 more bombs, \U0001f45f speed), "
                      "catch rivals in the flames. Two hearts each; last one standing wins big."},
    "trails": {"name": "Light Trails", "icon": "\U0001f3cd\ufe0f", "seconds": 100, "view": "top",
               "blurb": "Light cycles seen from above: your bike never stops and leaves a wall behind "
                        "it. Steer with the arrows, Space to boost. Every crash scores for everyone "
                        "still riding; the last rider of each heat gets +3."},
    "quiz": {"name": "Brain Blitz", "icon": "\U0001f9e0", "seconds": 180, "view": "show",
             "blurb": "A quiz show: count the stampede, quick sums, remember the order, spot what's "
                      "missing, a quick draw\u2026 Answer with 1-4 or tap a card. Right answers score, "
                      "the fastest score extra."},
}

# The game picker groups the games by how they play (each game is in exactly one
# group). The 🎲 buttons pick at random from a group, or from everything.
GROUPS = {
    "points": {"name": "Grab & score", "icon": "\U0001f4b0",
               "modes": ["buttons", "crown", "blocks", "star", "paint"]},
    "survival": {"name": "Survival", "icon": "\U0001f480",
                 "modes": ["potato", "rain", "color", "rope", "crumble"]},
    "battle": {"name": "Battle", "icon": "\u2694\ufe0f", "modes": ["bumper", "snowball"]},
    "race": {"name": "Race & climb", "icon": "\U0001f3c3", "modes": ["race", "tower"]},
    "top": {"name": "Top-down", "icon": "\U0001f5fa\ufe0f", "modes": ["boom", "trails"]},
    "brains": {"name": "Quick wits", "icon": "\U0001f4a1", "modes": ["micro", "quiz"]},
}
for _group, _info in GROUPS.items():
    for _mode in _info["modes"]:
        MODES[_mode]["group"] = _group

# Tournament: TOUR_GAMES games in a row (picked or random), placings score
# TOUR_POINTS and the final counts double. The next game starts by itself.
TOUR_GAMES = 4
TOUR_POINTS = (10, 7, 5, 4, 3, 2, 1, 1)
TOUR_FIRST_DELAY = 8.0   # after "start tournament": the roulette, then get ready
TOUR_BREAK = 15.0        # between games: time to read the results card
ROULETTE_SECONDS = 2.6   # the client spins this long (the server only needs the pool)

# The non-platform games: each keeps its own state in an object (Room.game) with
# update/update_bots/on_msg/snapshot.
GAMES = {"boom": maze.BoomMaze, "trails": trails.LightTrails, "quiz": quiz.BrainBlitz}
PREVIEWS = {"boom": maze.preview(), "trails": trails.preview(), "quiz": quiz.preview()}

# Modes where you can be knocked out (latecomers watch as ghosts).
ELIMINATION = ("potato", "rain", "color", "rope", "crumble", "micro", "tower", "boom")
# Modes where falling into the pit counts (the server watches for it).
PIT_MODES = ("bumper", "crumble", "color")

# Art themes. The host picks one for the room; every client draws the level in it.
# The drawing itself lives in public/main.js (THEMES); this is just the menu.
THEMES = {
    "toon": {"name": "Wiggle World", "icon": "\U0001f308",
             "blurb": "32-bit cartoon: a grinning sun, clouds with faces, bubbly platforms, "
                      "googly eyes, white gloves and falling pianos."},
    "retro": {"name": "Pixel Riot", "icon": "\U0001f579\ufe0f",
              "blurb": "16-bit neon night: a burning skyline, skulls on chains, spiked "
                       "girders, falling daggers and CRT glitches."},
    "paper": {"name": "Cut Paper", "icon": "\u2702\ufe0f",
              "blurb": "Kraft paper, cardboard platforms and clouds on strings."},
    "winter": {"name": "Gingerbread Night", "icon": "\u2744\ufe0f",
               "blurb": "Snowfall, a paper moon and iced gingerbread platforms."},
}
DEFAULT_THEME = "toon"

COLORS = ["#ff6b5b", "#3fb8af", "#ffc94a", "#7d6bff",
          "#ff8fc7", "#5fcf6b", "#ff9f40", "#4aa3ff"]


# -- arenas ------------------------------------------------------------------
# Every game has its own stage. Platforms are (x, y, w, h) in logical pixels; anything
# taller than 30 is drawn as a floor slab. Optional extras (mirrored in step() in
# public/main.js and Bot.physics in bots.py):
#   physics  multipliers on gravity (g), jump speed, top speed (run), accel and friction
#   pads     springs (x, y, w, launch speed): land on one and you're thrown up
#   belts    [platform index, speed]: conveyor belts carry whoever stands on them
#   wrap     run off one side of the screen and come back on the other
#   hazard   what fills the pit (lava, water, void, slime): only the look
#   hue      colour shift for the backdrop, so every arena looks different
#   deco     backdrop decoration drawn by the client (drawDeco in main.js)
#   width    wider than the screen: the camera scrolls sideways (Obstacle Dash)
#   top      above 0: the level goes up off the screen and the camera climbs (Lava Tower)
def _arena(name, icon, platforms, *, spawns=None, spots=None, **extra) -> dict:
    platforms = [tuple(p) for p in platforms]
    if spots is None:  # a few points above every platform (buttons, the star)
        spots = []
        for x, y, w, _ in platforms:
            n = max(1, int(w // 170))
            spots += [(round(x + w * (k + 0.5) / n), y - 40) for k in range(n)]
    if spawns is None:
        spawns = [(x + w / 2, y - PH / 2 - 2) for x, y, w, _ in platforms][:8]
    return {"name": name, "icon": icon, "width": WIDTH, "height": HEIGHT,
            "platforms": platforms, "spawns": [tuple(s) for s in spawns],
            "spots": [tuple(s) for s in spots], "physics": {}, "pads": [], "belts": [],
            "wrap": False, "hazard": None, "hue": 0, "top": 0, **extra}


def _tiles(rows, w, gap, y_list, offset=0):
    """Rows of equal tiles centred on the stage."""
    out = []
    for n, y in zip(rows, y_list):
        total = n * w + (n - 1) * gap
        x0 = (WIDTH - total) / 2 + offset
        out += [(round(x0 + k * (w + gap)), y, w, 22) for k in range(n)]
    return out


def _race_course() -> dict:
    """Obstacle Dash: start -> Hammer Alley -> Tip Toe -> Treadmill -> Boulder Run -> finish.

    Extras the client and bots read: `hammers` (pivot x, y, length, swing in radians,
    period, phase), `boulders` (from x, to x, ground y, radius, speed, period, phase),
    `tiptoe` (pairs of tile indexes: one of each pair is fake every round),
    `checkpoints` (line x, respawn x, respawn y) and `finish` (line x).
    """
    stand = 500 - PH / 2 - 2
    plats = [(0, 500, 560, 40),                                    # 0 start
             (640, 500, 1000, 40), (880, 370, 150, 22), (1220, 350, 150, 22),  # Hammer Alley
             ]
    tiptoe = []
    for k in range(7):                                             # Tip Toe: two rows over lava
        x = 1700 + k * 125
        tiptoe.append((len(plats), len(plats) + 1))
        plats += [(x, 370, 95, 22), (x, 470, 95, 22)]
    tread = len(plats)
    plats += [(2600, 500, 900, 40),                                # Treadmill (runs backwards)
              (2880, 380, 120, 22), (3200, 380, 120, 22),         # ledges up to the fast lane
              (2760, 250, 220, 22), (3060, 250, 220, 22), (3340, 250, 200, 22)]
    plats += [(3580, 500, 920, 40),                                # Boulder Run
              (3820, 380, 140, 22), (4120, 360, 140, 22),
              (4560, 500, 240, 40)]                                # the finish podium
    return _arena(
        "Dash Course", "\U0001f3c1", plats, width=4800,
        spawns=[(60 + k * 55, stand) for k in range(8)],
        hammers=[(830, 110, 330, 1.05, 2.6, 0.0), (1070, 110, 330, 1.05, 2.2, 1.6),
                 (1310, 110, 330, 1.05, 2.8, 3.1), (1530, 110, 330, 1.05, 2.0, 4.4)],
        boulders=[(4480, 3560, 500, 28, 330, 3.4, 0.0), (4480, 3560, 500, 22, 420, 4.1, 1.7)],
        tiptoe=tiptoe, belts=[[tread, -150]], pads=[(2690, 500, 60, 1250)],
        checkpoints=[(1560, 1590, stand), (2620, 2660, stand), (3600, 3640, stand)],
        signs=[(470, 500, "HAMMER ALLEY"), (1590, 500, "TIP TOE: some tiles are FAKE"),
               (2650, 500, "TREADMILL: take the spring!"), (3640, 500, "BOULDER RUN")],
        finish=4580, hazard="lava", hue=15, deco="stands")


def _lava_tower(seed: int = 35, storeys: int = 30) -> dict:
    """Lava Tower: two zig-zagging lanes of ledges up a shaft, a summit at the top.

    Built from a fixed seed so the layout is the same every round (and on every client).
    Ledges narrow on the way up and more of them are `crumbly`.
    """
    rng = random.Random(seed)
    plats = [FLOOR]
    lanes = [260.0, 700.0]
    crumbly, belts, pads = [], [], []
    for k in range(1, storeys + 1):
        y = 500 - 100 * k
        up = k / storeys
        for li in range(2):
            lanes[li] += rng.choice((-1, 1)) * rng.uniform(60, 160)
            lo, hi = (80, 400) if li == 0 else (560, 880)
            lanes[li] = min(max(lanes[li], lo), hi)
            w = rng.uniform(170, 210) - 70 * up
            x = round(min(max(lanes[li] - w / 2, 0), WIDTH - w))
            i = len(plats)
            plats.append((x, y, round(w), 22))
            roll = rng.random()
            if k % 6 == 3 and li == (k // 6) % 2:  # a spring that skips three floors
                pads.append((x + round(w / 2) - 25, y, 50, 1150))
            elif k > 3 and roll < 0.15 + 0.35 * up:
                crumbly.append(i)
            elif 10 <= k <= 22 and roll < 0.55:
                belts.append([i, rng.choice((-1, 1)) * 120])
    summit_y = 500 - 100 * (storeys + 1)
    plats.append((330, summit_y, 300, 40))
    return _arena(
        "Volcano Shaft", "\U0001f5fb", plats, top=summit_y - 300,
        spawns=[(80 + k * 114, 500 - PH / 2 - 2) for k in range(8)],
        crumbly=crumbly, belts=belts, pads=pads, summit=len(plats) - 1,
        # lava_y(t) = start - (v0 t + acc t^2 / 2) after `grace` seconds, never above `stop`
        lava={"start": 590, "v0": 16, "acc": 0.75, "grace": 5.0, "stop": summit_y + 70},
        hazard="lava", hue=5, deco="shaft")


FLOOR = (0, 500, WIDTH, 40)
HEX =[(k * 60 + 2, y, 56, 22) for y in (150, 260, 370, 480) for k in range(16)]

ARENAS = {
    "buttons": _arena("Rooftop Loop", "\U0001f3d9\ufe0f", [
        (0, 500, 300, 40), (380, 500, 200, 40), (660, 500, 300, 40),
        (0, 390, 150, 22), (810, 390, 150, 22), (230, 380, 150, 22), (580, 380, 150, 22),
        (390, 280, 180, 22), (70, 260, 160, 22), (730, 260, 160, 22), (400, 160, 160, 22)],
        wrap=True, belts=[[7, 110], [1, -110]], hazard="lava", hue=0, deco="portals"),
    "potato": _arena("Bouncy Castle", "\U0001f3f0", [
        FLOOR, (140, 390, 170, 22), (650, 390, 170, 22), (395, 300, 170, 22),
        (40, 250, 150, 22), (770, 250, 150, 22), (400, 150, 160, 22)],
        pads=[(55, 500, 70, 1150), (445, 500, 70, 1150), (835, 500, 70, 1150)], hue=300,
        deco="bunting"),
    "crown": _arena("Ice Peak", "\U0001f3d4\ufe0f", [
        (60, 500, 840, 40), (190, 400, 580, 22), (300, 300, 360, 22), (400, 200, 160, 22),
        (0, 330, 150, 22), (810, 330, 150, 22), (60, 190, 140, 22), (760, 190, 140, 22)],
        physics={"accel": 0.4, "fric": 0.14}, hazard="water", hue=170, deco="snow"),
    "rain": _arena("Shelter Field", "\u26fa", [
        FLOOR, (90, 380, 190, 22), (385, 360, 190, 22), (680, 380, 190, 22),
        (220, 240, 150, 22), (590, 240, 150, 22)], hue=25, deco="clouds"),
    "color": _arena("Perfect Match", "\U0001f0cf", _tiles((5, 4, 3), 156, 30, (440, 320, 200)),
                    hazard="void", hue=255, deco="spotlights"),
    "blocks": _arena("Conveyor Factory", "\U0001f3ed", [
        (0, 500, 480, 40), (480, 500, 480, 40), (120, 390, 180, 22), (660, 390, 180, 22),
        (380, 300, 200, 22), (60, 220, 160, 22), (740, 220, 160, 22), (400, 150, 160, 22)],
        belts=[[0, 120], [1, -120]], hue=40, deco="gears"),
    "star": _arena("Moon Base", "\U0001f319", [
        (0, 500, 330, 40), (630, 500, 330, 40), (380, 420, 200, 22), (130, 340, 160, 22),
        (670, 340, 160, 22), (390, 260, 180, 22), (40, 190, 150, 22), (770, 190, 150, 22),
        (400, 100, 160, 22)],
        physics={"g": 0.45, "jump": 0.72}, hazard="void", hue=210, deco="planet"),
    "rope": _arena("Jump Club", "\U0001f3df\ufe0f", [
        FLOOR, (100, 400, 160, 22), (700, 400, 160, 22), (400, 310, 160, 22),
        (180, 220, 140, 22), (640, 220, 140, 22)],
        bands=[(440, 500), (340, 400), (250, 310), (160, 220)], hue=120, deco="disco"),
    "bumper": _arena("Sumo Ring", "\U0001f3af", [
        (180, 430, 600, 40), (40, 330, 110, 22), (810, 330, 110, 22), (400, 300, 160, 22)],
        spawns=[(240, 404), (720, 404), (360, 404), (600, 404), (480, 404), (95, 304),
                (865, 304), (480, 274)],
        physics={"fric": 0.5}, hazard="lava", hue=335, deco="lanterns"),
    "crumble": _arena("Hex-A-Gone", "\u2b22", HEX,
                      spawns=[(k * 120 + 60, 150 - PH / 2 - 2) for k in range(8)],
                      hazard="slime", hue=95, deco="hex"),
    "micro": _arena("Game Show", "\U0001f4fa", [
        FLOOR, (60, 380, 180, 22), (720, 380, 180, 22), (390, 300, 180, 22),
        (150, 200, 160, 22), (650, 200, 160, 22)], hue=280, deco="spotlights"),
    "snowball": _arena("Snow Forts", "\U0001f3f0", [
        FLOOR, (40, 380, 180, 22), (740, 380, 180, 22), (400, 330, 160, 22),
        (210, 240, 150, 22), (600, 240, 150, 22), (400, 140, 160, 22)],
        physics={"fric": 0.6}, hue=190, deco="snow"),
    "paint": _arena("Paint Studio", "\U0001f3a8", [
        FLOOR, (100, 400, 200, 22), (660, 400, 200, 22), (380, 320, 200, 22),
        (60, 260, 180, 22), (720, 260, 180, 22), (380, 180, 200, 22)],
        pads=[(455, 500, 50, 1100)], hue=320, deco="splats"),
    "race": _race_course(),
    "tower": _lava_tower(),
    # The non-platform games don't use platforms; a plain floor keeps the bots' bodies
    # (and everything that expects an arena) happy. `view` and `board` tell the client
    # what to draw instead (the lobby shows the board as a preview).
    "boom": _arena("Crate Maze", "\U0001f9f1", [FLOOR], deco="none", view="top",
                   board=PREVIEWS["boom"]),
    "trails": _arena("Neon Grid", "\U0001f310", [FLOOR], deco="none", view="top",
                     board=PREVIEWS["trails"]),
    "quiz": _arena("Quiz Studio", "\U0001f3a4", [FLOOR], deco="none", view="show",
                   board=PREVIEWS["quiz"]),
}

# The classic stage (still used before anyone has picked a game).
LEVEL = ARENAS["buttons"]
PLATFORMS = LEVEL["platforms"]
SPAWNS = LEVEL["spawns"]


def _sign(v: float) -> int:
    return (v > 0) - (v < 0)


# Moving hazards are pure functions of the round clock, so the browser (main.js
# hammerHead / boulderAt / lavaY) and the server agree on where they are without
# sending them every frame.
def hammer_head(h, t: float) -> tuple[float, float, float]:
    """Centre of a swinging hammer head at time t, and which way it's swinging."""
    x, y, length, amp, period, phase = h
    w = 2 * math.pi / period
    a = amp * math.sin(w * t + phase)
    swing = amp * w * math.cos(w * t + phase)
    return x + length * math.sin(a), y + length * math.cos(a), swing


def boulder_at(b, t: float) -> tuple[float, float] | None:
    """Where a rolling boulder is at time t (None between boulders)."""
    x0, x1, ground, r, speed, period, phase = b
    d = ((t + phase) % period) * speed
    if d > abs(x1 - x0):
        return None
    return x0 + _sign(x1 - x0) * d, ground - r


def lava_y(lava: dict, t: float) -> float:
    """Height of the lava surface t seconds into a Lava Tower round."""
    s = max(0.0, t - lava["grace"])
    return max(lava["stop"], lava["start"] - (lava["v0"] * s + 0.5 * lava["acc"] * s * s))


def body_hits_circle(px: float, py: float, cx: float, cy: float, r: float) -> bool:
    """Does a player box centred on (px, py) touch the circle?"""
    nx = min(max(cx, px - PW / 2), px + PW / 2)
    ny = min(max(cy, py - PH / 2), py + PH / 2)
    return (nx - cx) ** 2 + (ny - cy) ** 2 < r * r


def new_room_code(existing: set[str], rng: random.Random | None = None) -> str:
    rng = rng or random.Random()
    letters = "ABCDEFGHJKLMNPQRSTUVWXYZ"  # no I/O to avoid confusion
    while True:
        code = "".join(rng.choice(letters) for _ in range(4))
        if code not in existing:
            return code


def clean_name(name: object) -> str:
    text = str(name or "").strip()
    text = "".join(ch for ch in text if ch.isprintable())[:16]
    return text or "Player"


@dataclass
class Player:
    id: str
    name: str
    color: str
    x: float = 0.0
    y: float = 0.0
    score: int = 0
    last_bonked: float = -100.0
    bot: bool = False
    out: bool = False      # knocked out of an elimination game
    lives: int = LIVES
    safe_until: float = 0.0
    hill_time: float = 0.0
    party: int = 0         # party standings, kept across rounds
    knock: int = 1         # direction of the last shove this player got
    stolen: bool = False   # did the last stomp on this player steal a point?
    key: str | None = None  # all-time scoreboard identity (humans only)
    falling: bool = False   # in the pit right now (Bumper Brawl / Crumble)
    hit_by: str | None = None  # who shoved this player last, and when
    hit_at: float = -100.0
    f: int = 1                 # which way they face (snowballs fly that way)
    progress: int = 0          # Obstacle Dash: checkpoints passed; Lava Tower: metres climbed
    bonus: int = 0             # Lava Tower: summit bonus and lava knockouts
    done: int | None = None    # finishing place (Obstacle Dash finish / Lava Tower summit)
    prev_feet: float | None = None

    def public(self) -> dict:
        return {"id": self.id, "name": self.name, "color": self.color,
                "x": self.x, "y": self.y, "score": self.score,
                "bot": self.bot, "out": self.out, "lives": self.lives,
                "party": self.party, "progress": self.progress, "done": self.done}


@dataclass
class Room:
    code: str
    rng: random.Random = field(default_factory=random.Random)
    players: dict[str, Player] = field(default_factory=dict)
    coins: dict[str, tuple[float, float]] = field(default_factory=dict)
    golden: set[str] = field(default_factory=set)
    frenzy: bool = False
    state: str = "lobby"  # lobby | playing | results
    mode: str = "buttons"
    theme: str = DEFAULT_THEME
    round_ends: float = 0.0
    host: str | None = None
    bots: dict[str, Bot] = field(default_factory=dict)
    # Hot Potato
    bomb: str | None = None
    fuse_ends: float = 0.0
    last_pass: float = 0.0
    sizzling: bool = False
    # Crown Hill
    hill: int | None = None
    hill_ends: float = 0.0
    hill_next: int | None = None
    king: str | None = None       # alone on the hill
    on_hill_count: int = 0
    # Pencil Rain
    drops: dict[str, list[float]] = field(default_factory=dict)  # id -> [x, tip_y, speed]
    next_drop: float = 0.0
    next_wave: float = 0.0
    wave_gap: tuple[float, float] | None = None  # (x, until) of the current wave's gap
    # Color Panic
    panels: list[int] = field(default_factory=list)  # colour index per platform
    call_color: int | None = None
    call_ends: float = 0.0
    call_next: float = 0.0
    calls: int = 0
    # Block Party
    blocks: dict[str, tuple[float, float, bool]] = field(default_factory=dict)  # id -> x, y, lucky
    next_block: float = 0.0
    last_bump: dict[str, float] = field(default_factory=dict)
    # Star Chase
    star: tuple[float, float] | None = None   # where the loose star sits
    star_holder: str | None = None
    star_grace: float = 0.0
    star_rush: bool = False
    _star_clock: float = 0.0
    # Jump Rope
    rope: dict | None = None      # {band, x, dir, speed, starts}
    rope_next: float = 0.0
    ropes: int = 0
    # Bumper Brawl
    sudden: bool = False
    last_shove: dict[tuple[str, str], float] = field(default_factory=dict)
    # Crumble
    cracks: dict[int, float] = field(default_factory=dict)  # platform -> standing time left
    crack_level: dict[int, int] = field(default_factory=dict)  # platform -> 1..4 (for drawing)
    gone: dict[int, float] = field(default_factory=dict)    # platform -> comes back at (inf: never)
    # Pencil Rain shelters
    shelter_hp: dict[int, int] = field(default_factory=dict)
    # Perfect Match: reveal -> blank + call -> drop
    reveal_ends: float = 0.0
    # Micro Mayhem
    micro: dict | None = None     # the current micro game (see _new_micro)
    micro_next: float = 0.0
    micros: int = 0
    # Snowball Fight
    balls: dict[str, list] = field(default_factory=dict)  # id -> [x, y, vx, vy, owner]
    last_throw: dict[str, float] = field(default_factory=dict)
    _ball_seq: int = 0
    # Paint Party: platform -> owner id per cell
    paint: dict[int, list] = field(default_factory=dict)
    _paint_clock: float = 0.0
    # Obstacle Dash: fake Tip Toe tiles not found yet; finishing order (also Lava Tower's summit)
    fakes: set[int] = field(default_factory=set)
    finishers: list[str] = field(default_factory=list)
    # The non-platform games (Boom Maze, Light Trails, Brain Blitz): see GAMES
    game: object | None = None
    # called with (mode, results) when a round ends; results are humans with a scoreboard key
    on_round_end: Callable[[str, list[dict]], None] | None = None
    # Tournament (see start_tour) and the last random pick (the client spins a roulette)
    tour: dict | None = None
    roulette: dict | None = None
    # called with the final standings of a tournament (humans with a scoreboard key)
    on_tour_end: Callable[[list[dict]], None] | None = None
    _block_seq: int = 0
    round_started: float = 0.0
    started_with: int = 0
    _coin_seq: int = 0
    _drop_seq: int = 0
    _last_update: float | None = None
    _survive_clock: float = 0.0

    @property
    def level(self) -> dict:
        """The arena of the game that's picked (every game has its own)."""
        return ARENAS[self.mode]

    @property
    def plats(self) -> list:
        return ARENAS[self.mode]["platforms"]

    # -- membership -------------------------------------------------------
    def add_player(self, name: str, bot: bool = False, key: str | None = None) -> Player:
        if len(self.players) >= MAX_PLAYERS:
            raise ValueError("room is full")
        used = {p.color for p in self.players.values()}
        color = next((c for c in COLORS if c not in used), COLORS[0])
        pid = "".join(self.rng.choice(string.ascii_lowercase + string.digits)
                      for _ in range(8))
        spawns = self.level["spawns"]
        x, y = spawns[len(self.players) % len(spawns)]
        player = Player(id=pid, name=clean_name(name), color=color, x=x, y=y, bot=bot,
                        key=None if bot else key)
        # Joining mid-way through an elimination game: watch as a ghost.
        player.out = self.state == "playing" and self.mode in ELIMINATION
        self.players[pid] = player
        if self.host is None and not bot:
            self.host = pid
        return player

    def add_bot(self) -> Player:
        taken = {p.name for p in self.players.values()}
        names = [n for n in BOT_NAMES if n not in taken] or ["Bot"]
        player = self.add_player(self.rng.choice(names), bot=True)
        body = Bot(self.level, random.Random(self.rng.random()))
        body.place(player.x, player.y)
        self.bots[player.id] = body
        return player

    def remove_bot(self, pid: str | None = None) -> str | None:
        """Remove the given bot (or the newest one). Returns its id."""
        if pid is None:
            pid = next(reversed(self.bots), None)
        if pid not in self.bots:
            return None
        self.remove_player(pid)
        return pid

    def humans(self) -> list[Player]:
        return [p for p in self.players.values() if not p.bot]

    def remove_player(self, pid: str) -> None:
        self.players.pop(pid, None)
        self.bots.pop(pid, None)
        if self.host == pid:
            self.host = next((p.id for p in self.humans()), None)

    def set_mode(self, mode: str) -> bool:
        """The host picks the next game (not during a round or a running tournament)."""
        if mode not in MODES or self.state == "playing" or self.tour_running():
            return False
        self.tour = None  # a finished tournament's standings go once you pick something else
        self._switch_mode(mode)
        return True

    def pick_random(self, group: str | None = None) -> str | None:
        """🎲: the host lets chance pick the next game, from one group or from all."""
        if self.state == "playing" or self.tour_running():
            return None
        if group is not None and group not in GROUPS:
            return None
        pool = GROUPS[group]["modes"] if group else list(MODES)
        mode = self.rng.choice([k for k in pool if k != self.mode] or pool)
        self.tour = None
        self._switch_mode(mode)
        self._spin(mode, pool)
        return mode

    def _spin(self, mode: str, pool: list[str]) -> None:
        """Tell clients to show the roulette landing on `mode` (seq: show each spin once)."""
        seq = (self.roulette or {}).get("seq", 0) + 1
        self.roulette = {"seq": seq, "mode": mode, "pool": list(pool)}

    # -- tournament ---------------------------------------------------------
    def tour_running(self) -> bool:
        return self.tour is not None and not self.tour["done"]

    def start_tour(self, slots: object, now: float | None = None) -> bool:
        """Start a tournament of TOUR_GAMES games.

        Each slot is a mode key (that game), "?" / None (any game, picked when it
        comes up) or "?<group>" (a random game from that group).
        """
        now = time.monotonic() if now is None else now
        if self.state == "playing" or self.tour_running():
            return False
        if slots is None:
            slots = []
        if not isinstance(slots, (list, tuple)):
            return False
        clean: list[str] = []
        for s in list(slots)[:TOUR_GAMES]:
            s = "?" if s is None else str(s)
            if s in MODES or s == "?" or (s.startswith("?") and s[1:] in GROUPS):
                clean.append(s)
            else:
                return False
        clean += ["?"] * (TOUR_GAMES - len(clean))
        self.tour = {"slots": clean, "games": [None] * TOUR_GAMES, "winners": [None] * TOUR_GAMES,
                     "i": 0, "points": {}, "wins": {}, "done": False, "champions": [],
                     "next_at": now + TOUR_FIRST_DELAY}
        self._tour_pick(0)
        return True

    def end_tour(self) -> bool:
        if self.tour is None:
            return False
        self.tour = None
        return True

    def _tour_pick(self, i: int) -> None:
        """Settle which game the i-th slot is and switch to it."""
        tour = self.tour
        slot = tour["slots"][i]
        used = [g for g in tour["games"] if g]
        if slot in MODES:
            mode = slot
        else:
            pool = GROUPS[slot[1:]]["modes"] if len(slot) > 1 else list(MODES)
            used_groups = {MODES[g]["group"] for g in used}
            # variety: a game we haven't had, ideally of a kind we haven't had either
            fresh = [k for k in pool if k not in used]
            mode = self.rng.choice([k for k in fresh if MODES[k]["group"] not in used_groups]
                                   or fresh or pool)
            self._spin(mode, pool)
        tour["games"][i] = mode
        self._switch_mode(mode)

    def _tour_round_over(self, now: float) -> None:
        """Score the game just played into the tournament and line up the next one."""
        tour = self.tour
        i = tour["i"]
        final = i == TOUR_GAMES - 1
        ranked = sorted(self.players.values(), key=lambda p: -p.score)
        place = 0
        for n, p in enumerate(ranked):
            if n and p.score < ranked[n - 1].score:
                place = n
            gain = TOUR_POINTS[min(place, len(TOUR_POINTS) - 1)] if p.score > 0 else 0
            tour["points"][p.id] = tour["points"].get(p.id, 0) + gain * (2 if final else 1)
            if p.score > 0 and place == 0:
                tour["wins"][p.id] = tour["wins"].get(p.id, 0) + 1
        best = ranked[0].score if ranked else 0
        tour["winners"][i] = [p.name for p in ranked if best > 0 and p.score == best]
        tour["i"] = i + 1
        if tour["i"] < TOUR_GAMES:
            self._tour_pick(tour["i"])
            tour["next_at"] = now + TOUR_BREAK
            return
        tour["done"], tour["next_at"] = True, None
        standings = self.tour_standings()
        top = standings[0] if standings else None
        tour["champions"] = [s["id"] for s in standings
                             if top and (s["points"], s["wins"]) == (top["points"], top["wins"])]
        if self.on_tour_end is None or len(standings) < 2:
            return
        results = [{"key": self.players[s["id"]].key, "name": s["name"], "points": s["points"],
                    "champion": s["id"] in tour["champions"]}
                   for s in standings if self.players[s["id"]].key]
        if results:
            try:
                self.on_tour_end(results)
            except Exception:  # never let bookkeeping break the game
                import logging
                logging.getLogger("papercut").exception("recording the tournament failed")

    def tour_standings(self) -> list[dict]:
        """Everyone still here, best first: tournament points, then games won."""
        if self.tour is None:
            return []
        pts, wins = self.tour["points"], self.tour["wins"]
        rows = [{"id": p.id, "name": p.name, "points": pts.get(p.id, 0), "wins": wins.get(p.id, 0)}
                for p in self.players.values()]
        return sorted(rows, key=lambda r: (-r["points"], -r["wins"]))

    def tour_snapshot(self, now: float) -> dict | None:
        tour = self.tour
        if tour is None:
            return None
        return {"slots": tour["slots"], "games": tour["games"], "winners": tour["winners"],
                "i": tour["i"], "done": tour["done"], "champions": tour["champions"],
                "final": tour["i"] == TOUR_GAMES - 1,
                "nextIn": round(max(0.0, tour["next_at"] - now), 1) if tour["next_at"] else None,
                "standings": self.tour_standings()}

    def _switch_mode(self, mode: str) -> None:
        self.mode = mode
        spawns = self.level["spawns"]
        for i, (pid, body) in enumerate(self.bots.items()):  # bots move to the new arena
            body.set_level(self.level)
            body.place(*spawns[i % len(spawns)])
            self.players[pid].x, self.players[pid].y = body.x, body.y

    def set_theme(self, theme: str) -> bool:
        """Change the art theme. Purely cosmetic, so it's allowed mid-round."""
        if theme not in THEMES:
            return False
        self.theme = theme
        return True

    def active(self) -> list[Player]:
        return [p for p in self.players.values() if not p.out]

    # -- round flow -------------------------------------------------------
    def start_round(self, now: float | None = None) -> None:
        now = time.monotonic() if now is None else now
        if self.tour is not None:
            if self.tour["done"]:
                self.tour = None   # "Play again" after a tournament: back to single games
            else:
                self.tour["next_at"] = None
        self.state = "playing"
        self.round_started = now
        self.round_ends = now + MODES[self.mode]["seconds"]
        self.coins.clear()
        self.golden.clear()
        self.frenzy = False
        self.drops.clear()
        self.bomb, self.hill, self.hill_next = None, None, None
        self.king, self.on_hill_count = None, 0
        self.wave_gap = None
        self._survive_clock = 0.0
        self._reset_extras()
        spawns = list(self.level["spawns"])
        self.rng.shuffle(spawns)
        for i, p in enumerate(self.players.values()):
            p.score, p.out, p.lives = 0, False, ROPE_LIVES if self.mode == "rope" else LIVES
            p.falling, p.hit_by = False, None
            p.progress, p.bonus, p.done, p.prev_feet = 0, 0, None, None
            if self.mode == "micro":
                p.lives = MICRO_LIVES
            p.safe_until, p.hill_time = 0.0, 0.0
            if p.id in self.bots:
                x, y = spawns[i % len(spawns)]
                self.bots[p.id].set_level(self.level)
                self.bots[p.id].place(x, y)
                p.x, p.y = x, y
        self.started_with = len(self.players)
        if self.mode == "buttons":
            self.fill_coins()
        elif self.mode == "potato":
            self._new_bomb(now)
        elif self.mode == "crown":
            self._move_hill(now)
        elif self.mode == "rain":
            self.next_drop = now + 1.5
            self.next_wave = now + WAVE_FIRST
            self.shelter_hp = {i: SHELTER_HP for i, pl in enumerate(self.plats) if pl[3] < 30}
        elif self.mode == "color":
            self.panels = [self.rng.randrange(COLOR_COUNT) for _ in self.plats]
            self.call_next = now + COLOR_FIRST
        elif self.mode == "micro":
            self.micro_next = now + MICRO_FIRST
        elif self.mode == "paint":
            self.paint = {i: [None] * max(1, round(pl[2] / CELL)) for i, pl in enumerate(self.plats)}
        elif self.mode == "blocks":
            while len(self.blocks) < BLOCKS_ON:
                self._new_block()
        elif self.mode == "star":
            self._drop_star()
        elif self.mode == "rope":
            self.rope_next = now + ROPE_FIRST
        elif self.mode == "race":  # one tile of every Tip Toe pair is fake this round
            self.fakes = {pair[self.rng.randrange(2)] for pair in self.level["tiptoe"]}
        if self.mode in GAMES:
            self.game = GAMES[self.mode](self, now)

    def _reset_extras(self) -> None:
        self.panels, self.call_color, self.calls = [], None, 0
        self.blocks.clear()
        self.last_bump.clear()
        self.star, self.star_holder, self.star_rush = None, None, False
        self._star_clock = 0.0
        self.rope, self.ropes, self.sudden = None, 0, False
        self.last_shove.clear()
        self.cracks.clear()
        self.crack_level.clear()
        self.gone.clear()
        self.shelter_hp.clear()
        self.micro, self.micros = None, 0
        self.balls.clear()
        self.last_throw.clear()
        self.paint = {}
        self._paint_clock = 0.0
        self.fakes = set()
        self.finishers = []
        self.game = None

    def _end_round(self, now: float | None = None) -> None:
        self.state = "results"
        self.coins.clear()
        self.golden.clear()
        self.drops.clear()
        self.bomb, self.hill, self.hill_next = None, None, None
        self.king, self.wave_gap = None, None
        self._reset_extras()
        self._award_party_points()
        if self.tour_running():
            if now is None:
                now = self._last_update if self._last_update is not None else time.monotonic()
            self._tour_round_over(now)

    def _award_party_points(self) -> None:
        """1st/2nd/3rd place in the round earn party points (ties share a place).

        Then hands the humans' results to `on_round_end` (the all-time
        scoreboard), unless they played alone.
        """
        ranked = sorted((p for p in self.players.values() if p.score > 0),
                        key=lambda p: -p.score)
        place = 0
        places: dict[str, tuple[int, int]] = {}
        for i, p in enumerate(ranked):
            if i and p.score < ranked[i - 1].score:
                place = i
            gain = PARTY_POINTS[place] if place < len(PARTY_POINTS) else 0
            p.party += gain
            places[p.id] = (place, gain)
        if self.on_round_end is None or self.started_with < 2:
            return
        results = [{"key": p.key, "name": p.name, "score": p.score,
                    "place": places.get(p.id, (None, 0))[0],
                    "party": places.get(p.id, (None, 0))[1]}
                   for p in self.humans() if p.key]
        if results:
            try:
                self.on_round_end(self.mode, results)
            except Exception:  # never let bookkeeping break the game
                import logging
                logging.getLogger("papercut").exception("recording the round failed")

    def tick(self, now: float | None = None) -> bool:
        """Advance the round clock. Returns True when the round just ended."""
        now = time.monotonic() if now is None else now
        if self.state == "playing" and now >= self.round_ends:
            self._end_round(now)
            return True
        return False

    def time_left(self, now: float | None = None) -> float:
        now = time.monotonic() if now is None else now
        if self.state != "playing":
            return 0.0
        return max(0.0, self.round_ends - now)

    def fill_coins(self) -> list[dict]:
        """Top the board up; returns the coins that were added."""
        added = []
        taken = set(self.coins.values())
        # Never drop a fresh button right next to someone; update() tops the
        # board up again once they've moved on.
        free = [s for s in self.level["spots"] if s not in taken and all(
            (p.x - s[0]) ** 2 + (p.y - s[1]) ** 2 >= 90 ** 2 for p in self.active())]
        self.rng.shuffle(free)
        limit = FRENZY_COINS if self.frenzy else MAX_COINS
        while len(self.coins) < limit and free:
            spot = free.pop()
            self._coin_seq += 1
            cid = f"c{self._coin_seq}"
            self.coins[cid] = spot
            gold = not self.golden and self.rng.random() < GOLD_CHANCE
            if gold:
                self.golden.add(cid)
            added.append({"id": cid, "x": spot[0], "y": spot[1], "gold": gold})
        return added

    def coin_list(self) -> list[dict]:
        return [{"id": k, "x": v[0], "y": v[1], "gold": k in self.golden}
                for k, v in self.coins.items()]

    # -- gameplay ---------------------------------------------------------
    def move(self, pid: str, x: float, y: float, f: object = None) -> None:
        p = self.players.get(pid)
        if p is None or p.bot:
            return
        x, y = float(x), float(y)
        if not (math.isfinite(x) and math.isfinite(y)):
            return
        p.x = min(max(x, -50.0), self.level["width"] + 50.0)
        p.y = min(max(y, self.level["top"] - 200.0), HEIGHT + 200.0)
        if f in (1, -1):
            p.f = f

    def grab(self, pid: str, cid: str) -> bool:
        p = self.players.get(pid)
        if self.state != "playing" or p is None or cid not in self.coins:
            return False
        cx, cy = self.coins[cid]
        if (p.x - cx) ** 2 + (p.y - cy) ** 2 > PICKUP_RADIUS ** 2:
            return False
        del self.coins[cid]
        p.score += GOLD_VALUE if cid in self.golden else 1
        self.golden.discard(cid)
        return True

    def stomp(self, pid: str, target: str, now: float | None = None) -> bool:
        """Player `pid` landed on `target`: stun the target (and steal a point
        in the modes where points can be stolen)."""
        now = time.monotonic() if now is None else now
        a, b = self.players.get(pid), self.players.get(target)
        if self.state != "playing" or a is None or b is None or a is b:
            return False
        if a.out or b.out:
            return False
        if now - b.last_bonked < BONK_COOLDOWN:
            return False
        if (a.x - b.x) ** 2 + (a.y - b.y) ** 2 > STOMP_RADIUS ** 2:
            return False
        if a.y > b.y:  # stomper must be above
            return False
        b.last_bonked = now
        b.stolen = False
        if self.mode == "star" and self.star_holder == b.id and now >= self.star_grace:
            self.star_holder, self.star_grace = a.id, now + STAR_GRACE
        if self.mode == "micro" and self.micro and now >= self.micro["starts"]:
            self.micro["done"].add(a.id)
        if self.mode == "paint" and self.paint:
            i = self.platform_under(b) if self.platform_under(b) is not None else self.standing_on(b)
            if i is not None:
                self._splash(a.id, i, b.x)
                self._paint_scores()
        if b.score > 0 and self.mode in ("buttons", "crown", "blocks"):
            b.score -= 1
            a.score += 1
            b.stolen = True
        # Shove the victim away from the stomper (humans do this on their own client).
        b.knock = (1 if b.x > a.x else -1) if abs(b.x - a.x) > 1 else self.rng.choice((-1, 1))
        b.hit_by, b.hit_at = a.id, now
        power = self.knock_power()
        body = self.bots.get(b.id)
        if body is not None:
            body.knock(b.knock * KNOCKBACK * power, -KNOCK_UP)
        return True

    def knock_power(self) -> float:
        return BUMPER_POWER if self.mode == "bumper" else 1.0

    def bonk_event(self, pid: str, target: str) -> dict:
        """The message to broadcast after a successful stomp."""
        b = self.players[target]
        msg = {"t": "bonk", "by": pid, "target": target, "dir": b.knock,
               "stole": b.stolen, "scores": self.scores()}
        if self.knock_power() != 1.0:
            msg["power"] = self.knock_power()
        if self.mode == "star":
            msg["star"] = self.star_holder
        if self.mode == "paint":
            msg["paint"] = self.paint_state()
        return msg

    def paint_state(self) -> dict:
        return {str(i): cells for i, cells in self.paint.items()}

    def scores(self) -> dict[str, int]:
        return {p.id: p.score for p in self.players.values()}

    # -- per-mode rules -----------------------------------------------------
    def _new_bomb(self, now: float) -> None:
        alive = self.active()
        self.bomb = self.rng.choice(alive).id if alive else None
        self.fuse_ends = now + self.rng.uniform(*FUSE_RANGE)
        self.last_pass = now
        self.sizzling = False

    def _update_potato(self, now: float, events: list) -> None:
        holder = self.players.get(self.bomb or "")
        if holder is None or holder.out:
            self._new_bomb(now)
            events.append({"t": "bomb", "holder": self.bomb, "from": None})
            return
        if not self.sizzling and now >= self.fuse_ends - SIZZLE_SECONDS:
            self.sizzling = True
            events.append({"t": "sizzle", "holder": holder.id})
        if now >= self.fuse_ends:
            holder.out = True
            for p in self.active():
                p.score += 1
            events.append({"t": "boom", "id": holder.id, "x": holder.x, "y": holder.y,
                           "scores": self.scores()})
            if len(self.active()) <= (1 if self.started_with > 1 else 0):
                self._end_round()
                events.append({"t": "state", "room": self.snapshot(now)})
                return
            self._new_bomb(now)
            events.append({"t": "bomb", "holder": self.bomb, "from": None})
            return
        if now - self.last_pass < PASS_COOLDOWN:
            return
        near = [(p.x - holder.x) ** 2 + (p.y - holder.y) ** 2 for p in self.active()]
        best = min(((d, p) for d, p in zip(near, self.active()) if p is not holder),
                   default=None, key=lambda dp: dp[0])
        if best and best[0] <= PASS_RADIUS ** 2:
            self.bomb, self.last_pass = best[1].id, now
            events.append({"t": "bomb", "holder": self.bomb, "from": holder.id})

    def _pick_hill(self) -> int:
        choices = [i for i, pl in enumerate(self.plats) if pl[3] < 30 and i != self.hill]
        return self.rng.choice(choices)

    def _move_hill(self, now: float) -> None:
        self.hill = self.hill_next if self.hill_next is not None else self._pick_hill()
        self.hill_next = None
        self.hill_ends = now + HILL_SECONDS

    def on_hill(self, p: Player) -> bool:
        if self.hill is None or p.out:
            return False
        px, py, pw, _ = self.plats[self.hill]
        return px - 6 <= p.x <= px + pw + 6 and abs(p.y + PH / 2 - py) <= 6

    def _update_crown(self, now: float, dt: float, events: list) -> None:
        if self.hill_next is None and now >= self.hill_ends - HILL_WARNING:
            self.hill_next = self._pick_hill()
            events.append({"t": "hill_soon", "index": self.hill_next,
                           "in": round(max(0.0, self.hill_ends - now), 1)})
        if now >= self.hill_ends:
            self._move_hill(now)
            events.append({"t": "hill", "index": self.hill})
        on = [p for p in self.players.values() if self.on_hill(p)]
        king = on[0].id if len(on) == 1 else None
        if king != self.king or len(on) != self.on_hill_count:
            self.king, self.on_hill_count = king, len(on)
            events.append({"t": "king", "id": king, "count": len(on)})
        changed = False
        for p in on:
            p.hill_time += dt * (KING_RATE if king else 1.0)
            while p.hill_time >= 1.0:
                p.hill_time -= 1.0
                p.score += 1
                changed = True
        if changed:
            events.append({"t": "scores", "scores": self.scores()})

    def _update_rain(self, now: float, dt: float, events: list) -> None:
        progress = min(1.0, (now - self.round_started) / MODES["rain"]["seconds"])
        if now >= self.next_drop:
            self.next_drop = now + 1.0 - 0.7 * progress
            for _ in range(1 + (self.rng.random() < progress * 0.6)):
                alive = self.active()
                if alive and self.rng.random() < 0.35:
                    x = self.rng.choice(alive).x + self.rng.uniform(-40, 40)
                else:
                    x = self.rng.uniform(20, WIDTH - 20)
                x = min(max(x, 12.0), WIDTH - 12.0)
                speed = self.rng.uniform(240, 330) + 160 * progress
                self._drop_seq += 1
                did = f"d{self._drop_seq}"
                self.drops[did] = [x, -20.0, speed, False]
                events.append({"t": "drop", "id": did, "x": round(x, 1), "y": -20,
                               "speed": round(speed, 1)})
        if now >= self.next_wave:
            self.next_wave = now + WAVE_EVERY
            self._pencil_wave(now, events)
        if self.wave_gap and now > self.wave_gap[1]:
            self.wave_gap = None
        for did, d in list(self.drops.items()):
            prev = d[1]
            d[1] += d[2] * dt
            if d[1] > HEIGHT + 80:
                del self.drops[did]
                continue
            shelter = self._shelter_hit(d[0], prev, d[1])
            if shelter is not None:
                self._damage_shelter(shelter, now, events)
                if not d[3]:  # a wave pencil smashes straight through
                    del self.drops[did]
                    events.append({"t": "thunk", "drop": did, "index": shelter})
                    continue
            for p in self.active():
                if now < p.safe_until:
                    continue
                if abs(d[0] - p.x) < PW / 2 + 6 and p.y - PH / 2 - 30 < d[1] < p.y + PH / 2:
                    del self.drops[did]
                    p.lives -= 1
                    p.safe_until = now + HIT_GRACE
                    p.out = p.lives <= 0
                    events.append({"t": "hit", "id": p.id, "drop": did,
                                   "lives": p.lives, "out": p.out})
                    break
        self._restore_gone(now, events)
        self._survive_clock += dt
        if self._survive_clock >= 1.0:
            self._survive_clock -= 1.0
            for p in self.active():
                p.score += 1
            events.append({"t": "scores", "scores": self.scores()})
        alive = self.active()
        if self.started_with > 1 and len(alive) <= 1:
            for p in alive:
                p.score += SURVIVOR_BONUS
            self._end_round()
            events.append({"t": "state", "room": self.snapshot(now)})

    def _shelter_hit(self, x: float, prev_tip: float, tip: float) -> int | None:
        """The shelter a pencil's tip crossed into this tick, if any."""
        for i in self.shelter_hp:
            px, py, pw, _ = self.plats[i]
            if i not in self.gone and px <= x <= px + pw and prev_tip < py <= tip:
                return i
        return None

    def sheltered(self, x: float, y: float) -> bool:
        """Is there an intact shelter over a body standing at (x, y)?"""
        return any(i not in self.gone and px + 8 <= x <= px + pw - 8 and py < y - PH / 2
                   for i in self.shelter_hp for px, py, pw, _ in [self.plats[i]])

    def _damage_shelter(self, i: int, now: float, events: list) -> None:
        self.shelter_hp[i] -= 1
        if self.shelter_hp[i] <= 0:
            self.gone[i] = now + SHELTER_BACK
            self.crack_level.pop(i, None)
            events.append({"t": "crumble", "index": i})
            return
        level = min(4, SHELTER_HP - self.shelter_hp[i])
        self.crack_level[i] = level
        events.append({"t": "crack", "index": i, "level": level})

    def _restore_gone(self, now: float, events: list) -> None:
        """Bring back platforms whose time away is up."""
        for i, t in list(self.gone.items()):
            if now >= t:
                del self.gone[i]
                if i in self.shelter_hp:
                    self.shelter_hp[i] = SHELTER_HP
                events.append({"t": "restore", "index": i})

    def _pencil_wave(self, now: float, events: list) -> None:
        """A wall of pencils with a single gap to run to."""
        gap = self.rng.uniform(WAVE_GAP, WIDTH - WAVE_GAP)
        self.wave_gap = (gap, now + (HEIGHT + 200) / WAVE_SPEED)
        events.append({"t": "wave", "gap": round(gap, 1), "width": WAVE_GAP})
        x = 16.0
        while x < WIDTH:
            if abs(x - gap) > WAVE_GAP / 2:
                self._drop_seq += 1
                did = f"d{self._drop_seq}"
                self.drops[did] = [x, -160.0, float(WAVE_SPEED), True]
                events.append({"t": "drop", "id": did, "x": round(x, 1), "y": -160,
                               "speed": WAVE_SPEED, "heavy": True})
            x += 38.0

    # Perfect Match ----------------------------------------------------------
    def standing_on(self, p: Player) -> int | None:
        """The platform under the player's feet (or the one they're about to land on)."""
        feet = p.y + PH / 2
        under = [(py, i) for i, (px, py, pw, _) in enumerate(self.plats)
                 if i not in self.gone and px - 8 <= p.x <= px + pw + 8 and py >= feet - 8]
        return min(under)[1] if under else None

    def call_seconds(self) -> float:
        """How long you get to find the called colour once the tiles go blank."""
        return max(2.2, 4.0 - 0.2 * self.calls)

    def show_seconds(self) -> float:
        """How long the colours are shown before they go blank."""
        return max(1.2, 3.0 - 0.15 * self.calls)

    def _new_call(self, now: float, events: list) -> None:
        color = self.rng.randrange(COLOR_COUNT)
        n = len(self.plats)
        safe = 4 if self.calls < 3 else 3 if self.calls < 6 else 2
        chosen = set(self.rng.sample(range(n), min(safe, n)))
        others = [c for c in range(COLOR_COUNT) if c != color]
        self.panels = [color if i in chosen else self.rng.choice(others) for i in range(n)]
        show = self.show_seconds()
        self.call_color = color
        self.reveal_ends = now + show
        self.call_ends = self.reveal_ends + self.call_seconds()
        self.calls += 1
        events.append({"t": "call", "color": color, "panels": self.panels,
                       "show": round(show, 2), "in": round(self.call_ends - now, 2)})

    def _update_color(self, now: float, events: list) -> None:
        self._restore_gone(now, events)
        self._check_falls(now, events)
        if self.state != "playing":
            return
        if self.call_color is None:
            if now >= self.call_next and not self.gone:
                self._new_call(now, events)
            return
        if now < self.call_ends:
            return
        color, self.call_color = self.call_color, None
        alive = self.active()
        safe = [p for p in alive if (i := self.standing_on(p)) is not None
                and self.panels[i] == color]
        # Everybody missed? Then nothing drops (it'd end the game on a shrug).
        dropped = [i for i, c in enumerate(self.panels) if c != color] if safe else []
        for i in dropped:
            self.gone[i] = now + DROP_SECONDS
        self.call_next = now + (DROP_SECONDS if dropped else 0) + COLOR_REST
        for p in safe:
            p.score += 1
        events.append({"t": "zap", "color": color, "dropped": dropped,
                       "safe": [p.id for p in safe], "scores": self.scores()})

    # Block Party --------------------------------------------------------------
    def _new_block(self) -> dict | None:
        taken = {(x, y) for x, y, _ in self.blocks.values()}
        free = [s for s in BLOCK_SPOTS if s not in taken]
        if not free:
            return None
        x, y = self.rng.choice(free)
        self._block_seq += 1
        bid = f"b{self._block_seq}"
        lucky = self.rng.random() < LUCKY_CHANCE
        self.blocks[bid] = (x, y, lucky)
        return {"id": bid, "x": x, "y": y, "lucky": lucky}

    def block_list(self) -> list[dict]:
        return [{"id": k, "x": x, "y": y, "lucky": lucky}
                for k, (x, y, lucky) in self.blocks.items()]

    def bump(self, pid: str, bid: str, now: float | None = None) -> dict | None:
        """Player `pid` headbutted block `bid`. Returns the event to broadcast."""
        now = time.monotonic() if now is None else now
        p = self.players.get(pid)
        if (self.state != "playing" or self.mode != "blocks" or p is None or p.out
                or bid not in self.blocks or now - self.last_bump.get(pid, -100.0) < BUMP_COOLDOWN):
            return None
        x, y, lucky = self.blocks[bid]
        # head just under the block (positions can be ~100 ms old, so be generous)
        if abs(p.x - x) > 50 or not -20 <= p.y - y <= 120:
            return None
        self.last_bump[pid] = now
        del self.blocks[bid]
        prizes = LUCKY_PRIZES if lucky else BLOCK_PRIZES
        gain = self.rng.choices([g for g, _ in prizes], [w for _, w in prizes])[0]
        before = p.score
        p.score = max(0, p.score + gain)
        if gain < 0:
            p.last_bonked = now  # the dud stuns you, like a stomp
        if len(self.blocks) < BLOCKS_ON:
            self.next_block = max(self.next_block, now + BLOCK_RESPAWN)
        return {"t": "block", "id": bid, "by": pid, "gain": gain, "lost": before - p.score,
                "lucky": lucky, "x": x, "y": y, "score": p.score}

    def _update_blocks(self, now: float, events: list) -> None:
        if len(self.blocks) < BLOCKS_ON and now >= self.next_block:
            added = self._new_block()
            self.next_block = now + 0.4
            if added:
                events.append({"t": "blocks", "added": [added]})

    # Star Chase -----------------------------------------------------------------
    def _drop_star(self) -> None:
        spots = [s for s in self.level["spots"] if all(
            (p.x - s[0]) ** 2 + (p.y - s[1]) ** 2 >= 150 ** 2 for p in self.active())]
        self.star = self.rng.choice(spots or self.level["spots"])
        self.star_holder = None

    def _update_star(self, now: float, dt: float, events: list) -> None:
        if not self.star_rush and self.round_ends - now <= STAR_RUSH:
            self.star_rush = True
            events.append({"t": "rush"})
        holder = self.players.get(self.star_holder or "")
        if self.star_holder and (holder is None or holder.out or holder.y > HEIGHT + 60):
            self._drop_star()  # fell in the pit (or left): the star flies back out
            events.append({"t": "star", "holder": None, "x": self.star[0], "y": self.star[1],
                           "dropped": holder.id if holder else None})
            return
        if holder is None and self.star:
            sx, sy = self.star
            near = [((p.x - sx) ** 2 + (p.y - sy) ** 2, p.id) for p in self.active()]
            near = [n for n in near if n[0] <= PICKUP_RADIUS ** 2]
            if near:
                self.star_holder, self.star = min(near)[1], None
                self.star_grace = now + STAR_GRACE
                events.append({"t": "star", "holder": self.star_holder})
            return
        if holder is not None:
            self._star_clock += dt * (2.0 if self.star_rush else 1.0)
            if self._star_clock >= 1.0:
                self._star_clock -= 1.0
                holder.score += 1
                events.append({"t": "scores", "scores": self.scores()})

    # Shared by the elimination games -------------------------------------------
    def _last_standing(self, now: float, events: list) -> bool:
        """End the round (with a bonus for the survivor) once one player is left."""
        left = self.active()
        if self.started_with > 1 and len(left) <= 1:
            for p in left:
                p.score += SURVIVOR_BONUS
            self._end_round()
            events.append({"t": "state", "room": self.snapshot(now)})
            return True
        return False

    def _survive_points(self, dt: float, events: list) -> None:
        self._survive_clock += dt
        if self._survive_clock >= 1.0:
            self._survive_clock -= 1.0
            for p in self.active():
                p.score += 1
            events.append({"t": "scores", "scores": self.scores()})

    # Jump Rope ----------------------------------------------------------------
    def _new_rope(self, now: float, events: list) -> None:
        self.ropes += 1
        n = self.ropes
        # floor first, then higher levels join in, so nowhere stays safe for long
        band = self.rng.randrange(min(len(self.level["bands"]), 1 + max(0, n - 1) // 2))
        d = self.rng.choice((-1, 1))
        speed = float(min(900, 360 + 40 * n))
        lead = speed * 0.9 + 40  # starts off-screen so the warning shows for ~0.9 s
        x = -lead if d > 0 else WIDTH + lead
        self.rope = {"band": band, "x": x, "dir": d, "speed": speed}
        top, bottom = self.level["bands"][band]
        events.append({"t": "rope", "band": band, "top": top, "bottom": bottom,
                       "x": round(x, 1), "dir": d, "speed": speed})

    def rope_hits(self, p: Player, prev_x: float, x: float) -> bool:
        top, bottom = self.level["bands"][self.rope["band"]]
        if not (p.y + PH / 2 > top + 4 and p.y - PH / 2 < bottom):
            return False
        lo, hi = min(prev_x, x), max(prev_x, x)
        return lo - PW / 2 + 6 <= p.x <= hi + PW / 2 - 6

    def _update_rope(self, now: float, dt: float, events: list) -> None:
        if self.rope is None:
            if now >= self.rope_next:
                self._new_rope(now, events)
            return
        r = self.rope
        prev = r["x"]
        r["x"] += r["dir"] * r["speed"] * dt
        if -20 <= r["x"] <= WIDTH + 20 or -20 <= prev <= WIDTH + 20:
            for p in self.active():
                if now < p.safe_until or not self.rope_hits(p, prev, r["x"]):
                    continue
                p.lives -= 1
                p.safe_until = now + HIT_GRACE
                p.out = p.lives <= 0
                p.hit_by, p.hit_at = None, now
                events.append({"t": "snag", "id": p.id, "lives": p.lives, "out": p.out,
                               "dir": r["dir"]})
                body = self.bots.get(p.id)
                if body is not None:
                    body.knock(r["dir"] * 300, -300)
        if (r["dir"] > 0 and r["x"] > WIDTH + 40) or (r["dir"] < 0 and r["x"] < -40):
            self.rope = None
            self.rope_next = now + max(0.4, 1.5 - 0.06 * self.ropes)
            for p in self.active():
                p.score += 1
            events.append({"t": "rope_done", "scores": self.scores()})
            self._last_standing(now, events)

    # Bumper Brawl / Hex-A-Gone / Perfect Match: falling in the pit ------------------------------------
    def _check_falls(self, now: float, events: list) -> None:
        for p in list(self.players.values()):
            if self.state != "playing":
                return
            if p.bot:
                continue  # bots are checked in _update_bots, where they respawn
            if p.falling and p.y < HEIGHT - 20:
                p.falling = False
            elif not p.falling and not p.out and p.y > FALL_Y:
                self._fell(p, now, events)

    def _fell(self, p: Player, now: float, events: list) -> None:
        p.falling = True
        by = None
        if self.mode == "bumper":
            q = self.players.get(p.hit_by or "")
            if q is not None and q is not p and now - p.hit_at <= KO_CREDIT:
                by = q.id
                q.score += KO_POINTS
            else:
                p.score = max(0, p.score - 1)  # jumped in by yourself
            p.out = self.sudden
        else:  # Hex-A-Gone, Perfect Match
            p.out = True
        p.hit_by = None
        events.append({"t": "ko", "id": p.id, "by": by, "out": p.out,
                       "scores": self.scores()})
        if p.out:
            self._last_standing(now, events)

    def _update_bumper(self, now: float, events: list) -> None:
        if not self.sudden and self.round_ends - now <= SUDDEN_DEATH:
            self.sudden = True
            events.append({"t": "sudden"})
        alive = [p for p in self.active() if not p.falling]
        for i, a in enumerate(alive):
            for b in alive[i + 1:]:
                if abs(a.x - b.x) >= SHOVE_RADIUS or abs(a.y - b.y) >= PH * 0.6:
                    continue
                pair = (min(a.id, b.id), max(a.id, b.id))
                if now - self.last_shove.get(pair, -100.0) < SHOVE_COOLDOWN:
                    continue
                self.last_shove[pair] = now
                d = (1 if b.x > a.x else -1) if abs(b.x - a.x) > 1 else self.rng.choice((-1, 1))
                a.hit_by, a.hit_at, b.hit_by, b.hit_at = b.id, now, a.id, now
                for q, qd in ((a, -d), (b, d)):
                    body = self.bots.get(q.id)
                    if body is not None:
                        body.knock(qd * SHOVE_SPEED, -260)
                events.append({"t": "shove", "a": a.id, "b": b.id, "dir": d,
                               "x": round((a.x + b.x) / 2), "y": round((a.y + b.y) / 2)})
        self._check_falls(now, events)

    # Crumble --------------------------------------------------------------------
    def platform_under(self, p: Player) -> int | None:
        """The platform the player is standing on right now (not mid-air)."""
        feet = p.y + PH / 2
        for i, (px, py, pw, _) in enumerate(self.plats):
            if i not in self.gone and px - 6 <= p.x <= px + pw + 6 and abs(feet - py) <= 6:
                return i
        return None

    def _update_crumble(self, now: float, dt: float, events: list) -> None:
        """Hex-A-Gone: a tile you touch lights up and falls TILE_FUSE seconds later."""
        if now - self.round_started >= CRUMBLE_START:
            for p in self.active():
                i = self.platform_under(p)
                if i is not None and i not in self.cracks:
                    self.cracks[i] = TILE_FUSE
        for i, left in list(self.cracks.items()):
            left -= dt
            if left <= 0:
                del self.cracks[i]
                self.crack_level.pop(i, None)
                self.gone[i] = math.inf  # gone for good
                events.append({"t": "crumble", "index": i})
                continue
            self.cracks[i] = left
            level = min(4, 1 + int((1 - left / TILE_FUSE) * 4))
            if level != self.crack_level.get(i):
                self.crack_level[i] = level
                events.append({"t": "crack", "index": i, "level": level})
                for q in self.players.values():   # bots standing there start moving now
                    if q.id in self.bots and self.bots[q.id].stand == i:
                        self.bots[q.id].next_think = 0.0
        self._check_falls(now, events)
        if self.state == "playing":
            self._survive_points(dt, events)
            self._last_standing(now, events)

    # Micro Mayhem -----------------------------------------------------------------
    def micro_window(self) -> float:
        """Seconds you get to do it: shrinks as the round goes on."""
        return max(2.0, 4.0 - 0.15 * self.micros)

    def _new_micro(self, now: float, events: list) -> None:
        alive = self.active()
        kinds = [k for k, m in MICROS.items() if len(alive) >= m.get("min", 1)]
        last = self.micro["kind"] if self.micro else None
        kind = self.rng.choice([k for k in kinds if k != last] or kinds)
        start = now + MICRO_INTRO
        m = {"kind": kind, "starts": start, "ends": start + self.micro_window(),
             "rev": self.micros >= 4 and self.rng.random() < 0.3,
             "target": None, "radius": 0, "done": set(), "failed": set(), "anchor": {},
             "check": start + 0.5}
        if kind == "touch":
            m["target"] = list(self.rng.choice(self.level["spots"]))
        elif kind == "dodge":  # a bomb lands where the crowd is
            p = self.rng.choice(alive) if alive else None
            m["target"] = [p.x if p else WIDTH / 2, 470]
            m["radius"] = 130
        self.micro = m
        self.micros += 1
        for body in self.bots.values():
            body.blunder = body.rng.random() < (1 - body.skill) * 0.5
        events.append({"t": "micro", "kind": kind, "intro": MICRO_INTRO,
                       "len": round(m["ends"] - start, 2), "rev": m["rev"],
                       "target": m["target"], "radius": m["radius"], "n": self.micros})

    def _micro_passes(self, p: Player) -> bool:
        m, kind = self.micro, self.micro["kind"]
        under = self.platform_under(p)
        others = [q for q in self.active() if q is not p]
        if kind in ("freeze", "move"):
            return p.id not in m["failed"]
        if kind in ("stomp", "touch"):
            return p.id in m["done"]
        if kind == "jump":
            return under is None
        if kind == "high":
            return p.y + PH / 2 <= MICRO_HIGH
        if kind == "floor":
            return under is not None and self.plats[under][3] > 30
        if kind == "lava":
            return under is None or self.plats[under][3] < 30
        if kind == "left":
            return p.x < WIDTH / 3
        if kind == "right":
            return p.x > WIDTH * 2 / 3
        if kind == "hug":
            return any((q.x - p.x) ** 2 + (q.y - p.y) ** 2 <= 80 ** 2 for q in others)
        if kind == "apart":
            return all((q.x - p.x) ** 2 + (q.y - p.y) ** 2 > 160 ** 2 for q in others)
        if kind == "dodge":
            tx, ty = m["target"]
            return (p.x - tx) ** 2 + (p.y - ty) ** 2 > m["radius"] ** 2
        return True

    def _update_micro(self, now: float, events: list) -> None:
        m = self.micro
        if m is None:
            if now >= self.micro_next:
                self._new_micro(now, events)
            return
        if now < m["starts"]:
            return
        alive = self.active()
        if m["kind"] == "freeze" and now >= m["starts"] + 0.3:
            for p in alive:
                ax, ay = m["anchor"].setdefault(p.id, (p.x, p.y))
                if abs(p.x - ax) > 12 or abs(p.y - ay) > 12:
                    m["failed"].add(p.id)
        elif m["kind"] == "move" and now >= m["check"]:
            m["check"] = now + 0.5
            for p in alive:
                ax, ay = m["anchor"].get(p.id, (math.inf, math.inf))
                if p.id in m["anchor"] and abs(p.x - ax) + abs(p.y - ay) < 25:
                    m["failed"].add(p.id)
                m["anchor"][p.id] = (p.x, p.y)
        elif m["kind"] == "touch":
            tx, ty = m["target"]
            for p in alive:
                if (p.x - tx) ** 2 + (p.y - ty) ** 2 <= (PICKUP_RADIUS + 8) ** 2 and p.id not in m["done"]:
                    m["done"].add(p.id)
                    events.append({"t": "micro_ok", "id": p.id})
        if now < m["ends"]:
            return
        passed = [p for p in alive if self._micro_passes(p)]
        failed = [p for p in alive if p not in passed] if passed else []
        for p in passed:
            p.score += 1
        for p in failed:
            p.lives -= 1
            p.out = p.lives <= 0
        self.micro = None
        self.micro_next = now + MICRO_REST
        events.append({"t": "verdict", "kind": m["kind"], "pass": [p.id for p in passed],
                       "fail": [p.id for p in failed], "target": m["target"],
                       "lives": {p.id: p.lives for p in self.players.values()},
                       "out": [p.id for p in failed if p.out], "scores": self.scores()})
        self._last_standing(now, events)

    # Snowball Fight ---------------------------------------------------------------
    def throw(self, pid: str, now: float | None = None, f: object = None) -> dict | None:
        """Player `pid` throws a snowball the way they face. Returns the event to send."""
        now = time.monotonic() if now is None else now
        p = self.players.get(pid)
        if (self.state != "playing" or self.mode != "snowball" or p is None or p.out
                or now - self.last_throw.get(pid, -100.0) < THROW_COOLDOWN
                or now - p.last_bonked < STUN_SECONDS):
            return None
        if f in (1, -1):
            p.f = f
        self.last_throw[pid] = now
        self._ball_seq += 1
        bid = f"s{self._ball_seq}"
        x, y = p.x + p.f * 24, p.y - 12
        self.balls[bid] = [x, y, p.f * BALL_SPEED, -BALL_LIFT, pid]
        return {"t": "ball", "id": bid, "by": pid, "x": round(x, 1), "y": round(y, 1),
                "vx": p.f * BALL_SPEED, "vy": -BALL_LIFT}

    def _update_snowball(self, now: float, dt: float, events: list) -> None:
        for bid, b in list(self.balls.items()):
            hit = None
            for _ in range(2):  # two small steps so a fast ball can't skip a body
                h = dt / 2
                b[3] += BALL_GRAVITY * h
                b[0] += b[2] * h
                b[1] += b[3] * h
                if not (-40 < b[0] < WIDTH + 40) or b[1] > HEIGHT + 40:
                    hit = "gone"
                    break
                if any(px <= b[0] <= px + pw and py - 4 <= b[1] <= py + ph
                       for px, py, pw, ph in self.plats):
                    hit = "wall"
                    break
                for p in self.active():
                    if (p.id != b[4] and now >= p.safe_until
                            and abs(p.x - b[0]) < PW / 2 + BALL_RADIUS
                            and abs(p.y - b[1]) < PH / 2 + BALL_RADIUS):
                        hit = p
                        break
                if hit:
                    break
            if not hit:
                continue
            del self.balls[bid]
            if hit == "gone":
                continue
            msg = {"t": "splat", "id": bid, "x": round(b[0]), "y": round(b[1])}
            if isinstance(hit, Player):
                thrower = self.players.get(b[4])
                if thrower is not None:
                    thrower.score += 1
                d = 1 if b[2] > 0 else -1
                hit.last_bonked, hit.safe_until = now, now + 1.0
                hit.knock = d
                body = self.bots.get(hit.id)
                if body is not None:
                    body.knock(d * BALL_KNOCK, -250)
                msg.update(hit=hit.id, by=b[4], dir=d, scores=self.scores())
            events.append(msg)

    # Paint Party --------------------------------------------------------------------
    def _paint_cell(self, i: int, x: float) -> int:
        px, _, pw, _ = self.plats[i]
        n = len(self.paint[i])
        return min(n - 1, max(0, int((x - px) / (pw / n))))

    def _paint_scores(self) -> None:
        counts: dict[str, int] = {}
        for cells in self.paint.values():
            for owner in cells:
                if owner:
                    counts[owner] = counts.get(owner, 0) + 1
        for p in self.players.values():
            p.score = counts.get(p.id, 0)

    def _splash(self, pid: str, i: int, x: float) -> list:
        """Paint the cells around x on platform i (a stomp's splash)."""
        c = self._paint_cell(i, x)
        changed = []
        for k in range(c - SPLASH, c + SPLASH + 1):
            if 0 <= k < len(self.paint[i]) and self.paint[i][k] != pid:
                self.paint[i][k] = pid
                changed.append([i, k, pid])
        return changed

    def _update_paint(self, now: float, events: list) -> None:
        changed = []
        for p in self.active():
            i = self.platform_under(p)
            if i is None:
                continue
            c = self._paint_cell(i, p.x)
            if self.paint[i][c] != p.id:
                self.paint[i][c] = p.id
                changed.append([i, c, p.id])
        if changed:
            self._paint_scores()
            events.append({"t": "paint", "cells": changed, "scores": self.scores()})

    # Obstacle Dash ------------------------------------------------------------------
    def _update_race(self, now: float, events: list) -> None:
        L = self.level
        changed = False
        for p in self.players.values():
            feet = p.y + PH / 2
            prev, p.prev_feet = p.prev_feet, feet
            if prev is not None:  # dropped through a fake Tip Toe tile: now everyone knows
                for i in sorted(self.fakes):
                    px, py, pw, _ = self.plats[i]
                    if px - 4 <= p.x <= px + pw + 4 and prev <= py + 2 < feet:
                        self.fakes.discard(i)
                        self.gone[i] = math.inf
                        events.append({"t": "reveal", "index": i, "by": p.id})
            if p.out or p.done is not None:
                continue
            n = sum(1 for cx, _, _ in L["checkpoints"] if p.x >= cx)
            if n > p.progress and feet <= HEIGHT:
                p.progress = p.score = n
                changed = True
                events.append({"t": "checkpoint", "id": p.id, "n": n})
            if p.x >= L["finish"] and feet <= 506:
                p.done = len(self.finishers)
                self.finishers.append(p.id)
                p.score = FINISH_POINTS[min(p.done, len(FINISH_POINTS) - 1)]
                changed = True
                events.append({"t": "finish", "id": p.id, "place": p.done, "pts": p.score})
                if p.done == 0 and self.round_ends - now > RACE_HURRY:
                    self.round_ends = now + RACE_HURRY
                    events.append({"t": "hurry", "left": RACE_HURRY})
        if changed:
            events.append({"t": "scores", "scores": self.scores()})
        racing = [p for p in self.active() if p.done is None]
        if self.players and not racing:
            self._end_round()
            events.append({"t": "state", "room": self.snapshot(now)})

    def race_hazard(self, x: float, y: float, t: float) -> int | None:
        """Is a body at (x, y) touching a hammer or boulder? Returns the shove direction."""
        for h in self.level.get("hammers", ()):
            hx, hy, swing = hammer_head(h, t)
            if body_hits_circle(x, y, hx, hy, HAMMER_R):
                return _sign(swing) or (1 if x > hx else -1)
        for b in self.level.get("boulders", ()):
            at = boulder_at(b, t)
            if at and body_hits_circle(x, y, at[0], at[1], b[3]):
                return _sign(b[1] - b[0])
        return None

    def _respawn_point(self, p: Player) -> tuple[float, float]:
        L = self.level
        if self.mode == "race" and self.state == "playing" and p.progress:
            _, x, y = L["checkpoints"][p.progress - 1]
            return x + self.rng.uniform(-25, 25), y
        return self.rng.choice(L["spawns"])

    # Lava Tower -----------------------------------------------------------------------
    def _summit_spot(self, offset: float = 0.0) -> tuple[float, float]:
        px, py, pw, _ = self.plats[self.level["summit"]]
        return px + pw / 2 + offset * (pw / 2 - 30), py - PH / 2 - 2

    def _update_tower(self, now: float, dt: float, events: list) -> None:
        L = self.level
        lava = lava_y(L["lava"], now - self.round_started)
        crumbly = set(L["crumbly"])
        for p in self.active():  # cracked ledges give way a moment after you land
            i = self.platform_under(p)
            if i in crumbly and i not in self.cracks:
                self.cracks[i] = CRUMBLY_FUSE
        for i, left in list(self.cracks.items()):
            left -= dt
            if left <= 0:
                del self.cracks[i]
                self.crack_level.pop(i, None)
                self.gone[i] = now + CRUMBLY_BACK
                events.append({"t": "crumble", "index": i})
                continue
            self.cracks[i] = left
            level = min(4, 1 + int((1 - left / CRUMBLY_FUSE) * 4))
            if level != self.crack_level.get(i):
                self.crack_level[i] = level
                events.append({"t": "crack", "index": i, "level": level})
        self._restore_gone(now, events)
        changed = False
        for p in self.active():
            if p.done is not None:
                continue
            if p.y + PH / 2 > lava + 6:  # in the lava: out (and a point for whoever pushed you)
                p.out = True
                q = self.players.get(p.hit_by or "")
                by = None
                if q is not None and q is not p and not q.out and now - p.hit_at <= KO_CREDIT:
                    by = q.id
                    q.bonus += LAVA_KO
                    q.score = q.progress + q.bonus
                body = self.bots.get(p.id)
                if body is not None:  # ghosts watch from the top
                    body.place(*self._summit_spot(body.offset))
                events.append({"t": "ko", "id": p.id, "by": by, "out": True,
                               "pts": LAVA_KO if by else 0, "scores": self.scores()})
                continue
            i = self.platform_under(p)
            if i is None:
                continue
            metres = int((500 - self.plats[i][1]) // METRE)
            if metres > p.progress:
                p.progress = metres
                changed = True
            if i == L["summit"]:
                p.done = len(self.finishers)
                self.finishers.append(p.id)
                gain = SUMMIT_BONUS[min(p.done, len(SUMMIT_BONUS) - 1)]
                p.bonus += gain
                changed = True
                events.append({"t": "summit", "id": p.id, "place": p.done, "pts": gain})
            p.score = p.progress + p.bonus
        if changed:
            events.append({"t": "scores", "scores": self.scores()})
        if self.players and not [p for p in self.active() if p.done is None]:
            self._end_round()
            events.append({"t": "state", "room": self.snapshot(now)})

    # -- bots -----------------------------------------------------------------
    def _bot_goal(self, p: Player, bot: Bot, now: float) -> None:
        if self.state == "playing" and self.mode == "rain" and not p.out:
            if self.wave_gap and bot.skill > 0.6:
                bot.goal = (self.wave_gap[0] + bot.offset * 30, bot.y)
                bot.next_think = now + 0.1
                return
            head = p.y - PH / 2
            threats = [(d[0], d[1], d[2]) for d in self.drops.values()
                       if d[3] or not any(i not in self.gone and px <= d[0] <= px + pw and d[1] < py < head
                                          for i in self.shelter_hp for px, py, pw, _ in [self.plats[i]])]
            safe_x = bot.dodge(threats)
            if safe_x is not None:
                bot.goal = (safe_x, bot.y)
                bot.next_think = now + 0.1
                return
            if not self.sheltered(p.x, p.y) and now >= bot.next_think:
                roofs = [i for i in self.shelter_hp if i not in self.gone and self.shelter_hp[i] > 1]
                if roofs and self.rng.random() < bot.skill:
                    px, py, pw, _ = self.plats[min(roofs, key=lambda i: abs(
                        self.plats[i][0] + self.plats[i][2] / 2 - p.x) + self.rng.uniform(0, 120))]
                    floor = self.plats[0]
                    bot.goal = (px + pw / 2 + bot.offset * (pw / 2 - 30), floor[1] - PH / 2)
                    bot.next_think = now + 0.6
                    return
        if now < bot.next_think and bot.goal is not None:
            return
        bot.next_think = now + 0.15 + (1 - bot.skill) * 0.5
        others = [q for q in self.active() if q is not p]

        def wander():
            if (bot.goal is None or abs(bot.goal[0] - bot.x) < 20
                    or self.rng.random() < 0.03):
                sx, sy = self.rng.choice(self.level["spawns"])
                bot.goal = (sx + self.rng.uniform(-40, 40), sy)

        def nearest(cands):
            return min(cands, key=lambda q: (q.x - p.x) ** 2 + (q.y - p.y) ** 2, default=None)

        if self.mode == "tower":  # always up (ghosts wait at the top)
            if self.state == "playing" and not p.out and self.rng.random() < (1 - bot.skill) * 0.3:
                bot.goal = (bot.x, bot.y)  # a nervous look down
                bot.next_think = now + 0.5
            else:
                bot.goal = self._summit_spot(bot.offset)
        elif self.mode == "race" and self.state == "playing" and not p.out:
            if p.done is None:
                bot.goal = (self.level["finish"] + 120, 500 - PH / 2)
            else:  # celebrate on the podium
                fx, fy, fw, _ = self.plats[-1]
                bot.goal = (fx + fw / 2 + bot.offset * (fw / 2 - 30), fy - PH / 2)
        elif self.state != "playing" or p.out:
            wander()
        elif self.mode == "buttons":
            rich = [q for q in others if q.score > 0
                    and abs(q.x - p.x) < 160 and q.y >= p.y - 20]
            if rich and (bot.target in {q.id for q in rich} or self.rng.random() < 0.2):
                q = next((q for q in rich if q.id == bot.target), rich[0])
                bot.target = q.id
                bot.goal = (q.x, q.y - 60)
            elif self.coins:
                if bot.target not in self.coins:
                    bot.target = min(self.coins, key=lambda c: (
                        ((self.coins[c][0] - p.x) ** 2 + 2 * (self.coins[c][1] - p.y) ** 2)
                        * (0.3 if c in self.golden else 1.0)
                        + self.rng.uniform(0, 20000)))
                bot.goal = self.coins[bot.target]
            else:
                wander()
        elif self.mode == "crown" and self.hill is not None:
            px, py, pw, _ = self.plats[self.hill]
            bot.goal = (px + pw / 2 + bot.offset * (pw / 2 - 25), py - PH / 2)
            target = nearest([q for q in others if self.on_hill(q)])
            if target and self.on_hill(p) and self.rng.random() < 0.3 * bot.skill:
                bot.goal = (target.x, target.y - 60)
        elif self.mode == "color":
            # Perfect Match: the colour is only "known" once the tiles go blank, and a
            # sloppier bot may remember the wrong tile.
            if self.call_color is not None and now >= self.reveal_ends + 0.2 + (1 - bot.skill) * 0.8:
                tag = f"{self.calls}:"
                if not str(bot.target or "").startswith(tag):
                    spots = [i for i, c in enumerate(self.panels) if c == self.call_color]
                    if self.rng.random() < (1 - bot.skill) * 0.4:
                        spots = list(range(len(self.plats)))
                    best = min(spots, key=lambda i: abs(self.plats[i][0] + self.plats[i][2] / 2 - p.x)
                               + 1.5 * abs(self.plats[i][1] - p.y) + self.rng.uniform(0, 60))
                    bot.target = f"{tag}{best}"
                px, py, pw, _ = self.plats[int(bot.target.split(":")[1])]
                bot.goal = (px + pw / 2 + bot.offset * (pw / 2 - 25), py - PH / 2)
            elif self.call_color is None and not self.gone:
                bot.target = None
                wander()
        elif self.mode == "micro":
            self._micro_goal(p, bot, now, others, wander, nearest)
        elif self.mode == "snowball":
            target = nearest(others)
            if target is None:
                wander()
            else:  # keep a throwing distance, on the same level
                side = 1 if p.x >= target.x else -1
                if not 120 < abs(p.x - target.x) < 420 or abs(p.y - target.y) > 40:
                    gx = min(max(target.x + side * 260, 30), WIDTH - 30)
                    bot.goal = (gx, target.y)
                else:
                    bot.goal = (p.x, p.y)
        elif self.mode == "paint" and self.paint:
            def cell_spot(i, c):
                px, py, pw, _ = self.plats[i]
                return px + (c + 0.5) * pw / len(self.paint[i]), py - PH / 2
            if True:  # re-pick every think: the nearest cell that isn't ours yet
                cells = [(i, c) for i, row in self.paint.items() for c, o in enumerate(row) if o != p.id]
                if cells:
                    i, c = min(cells, key=lambda ic: math.dist(cell_spot(*ic), (p.x, p.y))
                               * (0.7 if self.paint[ic[0]][ic[1]] else 1.0) + self.rng.uniform(0, 160))
                    bot.goal = cell_spot(i, c)
                    bot.target = f"{i}:{c}"
                else:
                    wander()
        elif self.mode == "blocks" and self.blocks:
            if bot.target not in self.blocks:
                bot.target = min(self.blocks, key=lambda b: (
                    ((self.blocks[b][0] - p.x) ** 2 + 2 * (self.blocks[b][1] - p.y) ** 2)
                    * (0.4 if self.blocks[b][2] else 1.0) + self.rng.uniform(0, 30000)))
            bx, by, _ = self.blocks[bot.target]
            bot.goal = (bx, by)
        elif self.mode == "star":
            holder = self.players.get(self.star_holder or "")
            if holder is p:
                chaser = nearest(others)
                if chaser and (chaser.x - p.x) ** 2 + (chaser.y - p.y) ** 2 < 300 ** 2:
                    bot.goal = max(self.level["spawns"], key=lambda s: (s[0] - chaser.x) ** 2
                                   + (s[1] - chaser.y) ** 2 + self.rng.uniform(0, 30000))
                else:
                    wander()
            elif holder is not None:
                bot.goal = (holder.x, holder.y - 60)
            elif self.star:
                bot.goal = self.star
            else:
                wander()
        elif self.mode == "crumble":
            def risky(i):
                return i in self.gone or i in self.cracks
            if bot.target is None or risky(int(bot.target)):
                ok = [i for i in range(len(self.plats)) if not risky(i) and i != bot.stand] or \
                     [i for i in range(len(self.plats)) if i not in self.gone and i != bot.stand]
                taken = {b.target for b in self.bots.values() if b is not bot}
                if ok:  # nearest healthy platform, preferably one no other bot is heading for
                    bot.target = str(min(ok, key=lambda i: abs(self.plats[i][0] + self.plats[i][2] / 2 - p.x)
                                         + abs(self.plats[i][1] - p.y) + 60 * self.crack_level.get(i, 0)
                                         + (250 if str(i) in taken else 0) + self.rng.uniform(0, 150)))
            if bot.target is not None:
                px, py, pw, _ = self.plats[int(bot.target)]
                bot.goal = (px + pw / 2 + bot.offset * (pw / 2 - 25), py - PH / 2)
        elif self.mode == "bumper":
            # go after whoever is nearest the edge of the ring, and bump them off
            target = min(others, key=lambda q: -abs(q.x - WIDTH / 2) + abs(q.x - p.x) * 0.5
                         + self.rng.uniform(0, 80), default=None)
            if target and self.rng.random() < 0.5 + 0.4 * bot.skill:
                side = 1 if target.x > WIDTH / 2 else -1   # push outwards: come from the inside
                bot.goal = (target.x - side * 30, target.y)
            else:
                wander()
        elif self.mode == "potato" and self.bomb:
            holder = self.players.get(self.bomb)
            if holder is p:
                target = nearest(others)
                if target:
                    bot.goal = (target.x, target.y)
            elif holder and (holder.x - p.x) ** 2 + (holder.y - p.y) ** 2 < 320 ** 2:
                bot.goal = max(self.level["spawns"], key=lambda s: (s[0] - holder.x) ** 2
                               + (s[1] - holder.y) ** 2 + self.rng.uniform(0, 30000))
            else:
                wander()
        else:
            wander()

    def _micro_goal(self, p, bot, now, others, wander, nearest) -> None:
        m = self.micro
        if m is None or getattr(bot, "blunder", False):
            wander()
            return
        kind, floor = m["kind"], next((pl for pl in self.plats if pl[3] > 30), self.plats[0])
        fy = floor[1] - PH / 2
        if kind == "freeze":
            bot.goal = (p.x, p.y) if now >= m["starts"] - 0.2 else bot.goal
        elif kind in ("move", "jump"):
            wander()
        elif kind == "high":
            tops = [pl for pl in self.plats if pl[1] <= MICRO_HIGH]
            px, py, pw, _ = min(tops, key=lambda pl: abs(pl[0] + pl[2] / 2 - p.x) + abs(pl[1] - p.y))
            bot.goal = (px + pw / 2 + bot.offset * (pw / 2 - 25), py - PH / 2)
        elif kind == "floor":
            bot.goal = (p.x, fy)
        elif kind == "lava":
            ledges = [pl for pl in self.plats if pl[3] < 30]
            px, py, pw, _ = min(ledges, key=lambda pl: abs(pl[0] + pl[2] / 2 - p.x) + abs(pl[1] - p.y))
            bot.goal = (px + pw / 2 + bot.offset * (pw / 2 - 25), py - PH / 2)
        elif kind in ("left", "right"):
            bot.goal = (150 + bot.offset * 60 if kind == "left" else WIDTH - 150 + bot.offset * 60, fy)
        elif kind in ("stomp", "hug"):
            q = nearest(others)
            bot.goal = (q.x, q.y - (60 if kind == "stomp" else 0)) if q else bot.goal
        elif kind == "apart":
            bot.goal = max(self.level["spawns"], key=lambda sp: min(
                [(sp[0] - q.x) ** 2 + (sp[1] - q.y) ** 2 for q in others] or [0]))
        elif kind == "touch" and m["target"]:
            bot.goal = tuple(m["target"])
        elif kind == "dodge" and m["target"]:
            tx = m["target"][0]
            bot.goal = (80 if tx > WIDTH / 2 else WIDTH - 80, fy)

    def _bot_race_dodge(self, p: Player, bot: Bot, now: float) -> None:
        """Jump the boulders; a careful bot waits for a hammer to swing past."""
        if not bot.ground:
            return
        t = now - self.round_started
        for b in self.level["boulders"]:
            at = boulder_at(b, t + 0.12 + (1 - bot.skill) * 0.15)
            if at and abs(at[0] - p.x) < b[3] + 40 and abs(at[1] - p.y) < 40:
                bot.want_jump = True
                return
        if bot.skill < 0.65:
            return  # barges straight on
        for h in self.level["hammers"]:
            for ahead in (0.15, 0.35):
                hx, hy, _ = hammer_head(h, t + ahead)
                if body_hits_circle(p.x + bot.dir * 45, p.y, hx, hy, HAMMER_R + 12):
                    bot.dir, bot.want_jump = 0, False
                    return

    def _bot_snowball(self, p: Player, bot: Bot, now: float, events: list) -> None:
        # duck an incoming snowball by jumping
        if bot.ground and bot.rng.random() < bot.skill * 0.25:
            for b in self.balls.values():
                if b[4] != p.id and abs(b[1] - p.y) < 40 and 0 < (p.x - b[0]) * _sign(b[2]) < 160:
                    bot.want_jump = True
                    break
        if now - self.last_throw.get(p.id, -100.0) < THROW_COOLDOWN + (1 - bot.skill) * 0.8:
            return
        for q in self.active():
            if q is p or abs(q.y - p.y) > 45 or not 60 < abs(q.x - p.x) < 560:
                continue
            if bot.rng.random() < 0.15 + 0.25 * bot.skill:
                bot.f = 1 if q.x > p.x else -1
                p.f = bot.f
                msg = self.throw(p.id, now)
                if msg:
                    events.append(msg)
            break

    def _update_bots(self, now: float, dt: float, events: list) -> None:
        playing = self.state == "playing"
        if self.mode in GAMES:  # not a platformer: the game moves its own bots
            if playing and self.game is not None:
                self.game.update_bots(now, dt, events)
            return
        for pid, bot in list(self.bots.items()):
            p = self.players[pid]
            stunned = now - p.last_bonked < STUN_SECONDS
            self._bot_goal(p, bot, now)
            bot.blocked = set(self.gone)
            bot.navigate(now)
            if playing and self.mode == "rope" and self.rope and not p.out and bot.ground:
                r = self.rope
                if self.rope_hits(p, r["x"], r["x"]):
                    pass  # already on top of us
                elif (p.x - r["x"]) * r["dir"] > 0:
                    top, bottom = self.level["bands"][r["band"]]
                    level = p.y + PH / 2 > top + 4 and p.y - PH / 2 < bottom
                    eta = (p.x - r["x"]) * r["dir"] / r["speed"]
                    if level and eta < 0.22 + (1 - bot.skill) * bot.offset * 0.35:
                        bot.want_jump = True
            if playing and self.mode == "micro" and self.micro and not p.out and bot.ground:
                left = self.micro["ends"] - now
                if self.micro["kind"] == "jump" and not bot.blunder and 0.2 < left < 0.45:
                    bot.want_jump = True
                elif self.micro["kind"] == "freeze" and now >= self.micro["starts"] - 0.2:
                    bot.dir, bot.want_jump = 0, False
            if playing and self.mode == "snowball" and not p.out:
                self._bot_snowball(p, bot, now, events)
            if playing and self.mode == "race" and not p.out:
                self._bot_race_dodge(p, bot, now)
            run = RUN * (1.15 if self.bomb == pid else STAR_SLOW if self.star_holder == pid else 1.0)
            solid_not = set(self.gone) | self.fakes if self.fakes else self.gone
            if bot.physics(dt, run, stunned, solid_not):
                if (self.state == "playing" and self.mode in PIT_MODES
                        and not p.out and not p.falling):
                    self._fell(p, now, events)
                if self.state == "playing" and self.star_holder == pid:
                    self._drop_star()
                    events.append({"t": "star", "holder": None, "x": self.star[0],
                                   "y": self.star[1], "dropped": pid})
                p.falling = False
                bot.place(*self._respawn_point(p))
            p.x, p.y = bot.x, bot.y
            if playing and self.mode == "race" and not p.out and now >= p.safe_until:
                d = self.race_hazard(p.x, p.y, now - self.round_started)
                if d is not None:  # whacked by a hammer or flattened by a boulder
                    p.safe_until = now + 0.8
                    p.last_bonked = now - (STUN_SECONDS - HAZARD_STUN)
                    bot.knock(d * 650, -450)
                    events.append({"t": "whack", "id": pid, "x": round(p.x), "y": round(p.y)})
            if playing and self.mode == "buttons":
                for cid, (cx, cy) in list(self.coins.items()):
                    if abs(cx - p.x) < PW / 2 + 14 and abs(cy - p.y) < PH / 2 + 14:
                        if self.grab(pid, cid):
                            # A little victory pause, so people can keep up.
                            bot.goal = (bot.x, bot.y)
                            bot.next_think = now + 0.9 - 0.5 * bot.skill
                            events.append({"t": "coin", "taken": cid, "by": pid,
                                           "score": p.score, "added": self.fill_coins()})
                            break
            if playing and self.mode == "blocks" and bot.vy < 0 and not p.out:
                head = p.y - PH / 2
                for bid, (bx, by, _) in list(self.blocks.items()):
                    if abs(bx - p.x) < 17 + PW / 2 - 6 and by - 17 <= head <= by + 17:
                        bot.vy = 60.0
                        hit = self.bump(pid, bid, now)
                        if hit:
                            events.append(hit)
                            bot.next_think = now + 0.5 - 0.3 * bot.skill
                        break
            if bot.vy > 0 and not p.out:
                feet = p.y + PH / 2
                for q in self.active():
                    head = q.y - PH / 2
                    if q is p or abs(q.x - p.x) >= PW * 0.8 or not head - 4 < feet < head + 18:
                        continue
                    bot.vy = -JUMP_V * bot.phys["jump"] * 0.7
                    if playing and self.stomp(pid, q.id, now):
                        events.append(self.bonk_event(pid, q.id))
                    break
            events.append({"t": "pos", "id": pid, "x": round(p.x), "y": round(p.y),
                           "vx": round(bot.vx), "vy": round(bot.vy), "f": bot.f,
                           "s": bot.pose(stunned)})

    def update(self, now: float | None = None) -> list[dict]:
        """Run one server tick: mode rules, bots and the round clock.

        Returns the messages to broadcast to everyone in the room.
        """
        now = time.monotonic() if now is None else now
        dt = 0.05 if self._last_update is None else min(0.1, max(0.0, now - self._last_update))
        self._last_update = now
        events: list[dict] = []
        if self.state == "playing":
            if self.mode == "buttons":
                if not self.frenzy and self.round_ends - now <= FRENZY_SECONDS:
                    self.frenzy = True
                    events.append({"t": "frenzy", "added": self.fill_coins()})
                elif len(self.coins) < (FRENZY_COINS if self.frenzy else MAX_COINS):
                    added = self.fill_coins()
                    if added:
                        events.append({"t": "coin", "taken": None, "by": None,
                                       "added": added})
            elif self.mode == "potato":
                self._update_potato(now, events)
            elif self.mode == "crown":
                self._update_crown(now, dt, events)
            elif self.mode == "rain":
                self._update_rain(now, dt, events)
            elif self.mode == "color":
                self._update_color(now, events)
            elif self.mode == "blocks":
                self._update_blocks(now, events)
            elif self.mode == "star":
                self._update_star(now, dt, events)
            elif self.mode == "rope":
                self._update_rope(now, dt, events)
            elif self.mode == "bumper":
                self._update_bumper(now, events)
            elif self.mode == "crumble":
                self._update_crumble(now, dt, events)
            elif self.mode == "micro":
                self._update_micro(now, events)
            elif self.mode == "snowball":
                self._update_snowball(now, dt, events)
            elif self.mode == "paint":
                self._update_paint(now, events)
            elif self.mode == "race":
                self._update_race(now, events)
            elif self.mode == "tower":
                self._update_tower(now, dt, events)
            elif self.game is not None:
                self.game.update(now, dt, events)
        self._update_bots(now, dt, events)
        if self.tick(now):
            events.append({"t": "state", "room": self.snapshot(now)})
        elif (self.state != "playing" and self.tour_running() and self.tour["next_at"] is not None
              and now >= self.tour["next_at"]):  # the tournament's next game starts by itself
            self.start_round(now)
            events.append({"t": "state", "room": self.snapshot(now)})
        return events

    def snapshot(self, now: float | None = None) -> dict:
        t = time.monotonic() if now is None else now
        return {
            "code": self.code,
            "state": self.state,
            "mode": self.mode,
            "theme": self.theme,
            "host": self.host,
            "timeLeft": round(self.time_left(now), 1),
            "players": [p.public() for p in self.players.values()],
            "coins": self.coin_list(),
            "frenzy": self.frenzy,
            "bomb": self.bomb,
            "sizzling": self.sizzling,
            "hill": self.hill,
            "hillNext": self.hill_next,
            "king": self.king,
            "drops": [{"id": k, "x": round(d[0], 1), "y": round(d[1], 1),
                       "speed": round(d[2], 1), "heavy": d[3]} for k, d in self.drops.items()],
            "panels": self.panels,
            "callColor": self.call_color,
            "callLeft": round(max(0.0, self.call_ends - (time.monotonic() if now is None else now)), 2)
                        if self.call_color is not None else None,
            "blocks": self.block_list(),
            "star": list(self.star) if self.star else None,
            "starHolder": self.star_holder,
            "starRush": self.star_rush,
            "rope": ({"band": self.rope["band"], "top": self.level["bands"][self.rope["band"]][0],
                      "bottom": self.level["bands"][self.rope["band"]][1], "x": round(self.rope["x"], 1),
                      "dir": self.rope["dir"], "speed": self.rope["speed"]} if self.rope else None),
            "sudden": self.sudden,
            "cracks": {str(i): level for i, level in self.crack_level.items()},
            "gone": sorted(self.gone),
            "revealLeft": round(max(0.0, self.reveal_ends - t), 2) if self.call_color is not None else None,
            "micro": ({"kind": self.micro["kind"], "rev": self.micro["rev"],
                       "target": self.micro["target"], "radius": self.micro["radius"],
                       "startsIn": round(self.micro["starts"] - t, 2),
                       "len": round(self.micro["ends"] - self.micro["starts"], 2)}
                      if self.micro else None),
            "balls": [{"id": k, "x": round(b[0], 1), "y": round(b[1], 1), "vx": round(b[2]),
                       "vy": round(b[3]), "by": b[4]} for k, b in self.balls.items()],
            "paint": self.paint_state(),
            "elapsed": round(t - self.round_started, 2) if self.state == "playing" else None,
            "fakes": sorted(self.fakes),
            "finishers": list(self.finishers),
            "game": self.game.snapshot(t) if self.game is not None else None,
            "tour": self.tour_snapshot(t),
            "roulette": self.roulette,
        }

    def game_msg(self, pid: str, msg: dict, now: float | None = None) -> list[dict]:
        """A message for the non-platform game being played ({"t": "g", "k": ...})."""
        now = time.monotonic() if now is None else now
        if self.state != "playing" or self.game is None or pid not in self.players:
            return []
        return self.game.on_msg(pid, msg, now)
